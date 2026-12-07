import "server-only";
import { historyWindows } from "./history";
import { calculateTimePay } from "@/lib/time/pay";
import { getDashboardAcl } from "@/lib/dashboard-acl-store";
import { getEmployeeTimeDetail } from "@/lib/employee-time/store";
import { adpConfiguration, callAdp, pollingPath, readTimecards } from "./client";
import { adpError, confirmationState, exportEntries, exportPayload, exportReviewFingerprint, importEntries, localDay, nextScheduledAt } from "./model";
import { acquireWorker, adpSql, audit, enqueueJobs, listMappings, mapMapping, releaseWorker, updateJob } from "./store";

export function canManageAdp(acl, kind = null) {
  return acl?.user?.status === "active" && ["admin", "employee"].includes(acl.user.role) && acl.pages?.payroll?.write === true && acl.pages?.time?.view === true && (kind !== "installer" || acl.pages?.installers?.view === true);
}
export async function nativeDetail(mapping, range) {
  if (mapping.kind !== "employee") throw adpError("Choose an employee timecard.", 400);
  return getEmployeeTimeDetail(mapping.personId, range);
}
export async function previewExport(mapping, parameters) {
  const detail = await nativeDetail(mapping, parameters);
  const hours = calculateTimePay(detail.shifts || [], [], { timeZone: mapping.timeZone, from: parameters.from, to: parameters.to });
  return { entries: exportEntries({ ...detail, pay: hours }, mapping, parameters), openShiftsExcluded: (detail.shifts || []).filter(shift => shift.open || !shift.endedAt).length };
}
async function readRemote(mapping, parameters) {
  const periods = parameters.periodStart ? [parameters.periodStart] : ["previous", "current"];
  const cards = [];
  for (const period of periods) cards.push(...(await readTimecards(period)).teamTimeCards);
  const payload = { teamTimeCards: cards };
  const rows = importEntries(payload, mapping, parameters);
  const unique = new Map();
  for (const row of rows) {
    if (unique.has(row.entryId) && unique.get(row.entryId).fingerprint !== row.fingerprint) throw adpError("ADP returned different versions of the same entry. Review the source timecard.", 409);
    unique.set(row.entryId, row);
  }
  const coverage = cards.flatMap(team => (team.timeCards || []).filter(card => String(card.associateOID || team.associateOID) === mapping.associateOID && String(card.positionID) === mapping.positionID).map(card => card.timePeriod));
  return { entries: [...unique.values()], coverage };
}
function overlapsNative(entry, detail, timeZone) {
  return (detail.shifts || []).some(shift => {
    if (entry.startedAt && entry.endedAt) return Date.parse(entry.startedAt) < Date.parse(shift.endedAt || new Date()) && Date.parse(entry.endedAt) > Date.parse(shift.startedAt);
    return entry.day >= localDay(shift.startedAt, timeZone) && entry.day <= localDay(shift.endedAt || new Date(), timeZone);
  });
}
async function importRemote(mapping, job) {
  const remote = await readRemote(mapping, job.parameters), detail = await nativeDetail(mapping, job.parameters), sql = adpSql();
  const exported = await sql`SELECT * FROM adp_time_exports WHERE mapping_id=${mapping.id}`;
  const byId = new Map(exported.map(row => [row.entry_id, row]));
  const entries = remote.entries.map(entry => {
    const echo = byId.get(entry.entryId);
    return { ...entry, status: echo ? echo.fingerprint === entry.fingerprint ? "linked" : "conflict" : overlapsNative(entry, detail, mapping.timeZone) ? "conflict" : entry.open ? "open" : "imported" };
  });
  if (entries.length) await sql.transaction(tx => entries.flatMap(entry => [
    tx`INSERT INTO adp_time_audit(actor_id,mapping_id,action,details) SELECT ${job.requested_by},${mapping.id},'import.revised',jsonb_build_object('entryId',entry_id,'previous',payload,'replacement',${JSON.stringify(entry.payload)}::jsonb) FROM adp_time_records WHERE mapping_id=${mapping.id} AND entry_id=${entry.entryId} AND fingerprint<>${entry.fingerprint}`,
    tx`INSERT INTO adp_time_records(mapping_id,entry_id,work_day,started_at,ended_at,hours,time_type,entry_code,fingerprint,payload,status)
      VALUES(${mapping.id},${entry.entryId},${entry.day},${entry.startedAt},${entry.endedAt},${entry.hours},${entry.timeType},${entry.entryCode},${entry.fingerprint},${JSON.stringify(entry.payload)}::jsonb,${entry.status})
      ON CONFLICT(mapping_id,entry_id) DO UPDATE SET work_day=EXCLUDED.work_day,started_at=EXCLUDED.started_at,ended_at=EXCLUDED.ended_at,hours=EXCLUDED.hours,time_type=EXCLUDED.time_type,entry_code=EXCLUDED.entry_code,fingerprint=EXCLUDED.fingerprint,payload=EXCLUDED.payload,status=EXCLUDED.status,imported_at=NOW()`,
  ]));
  const conflicts = entries.filter(entry => entry.status === "conflict").map(entry => entry.entryId);
  await updateJob(job.id, conflicts.length ? "review" : "succeeded", { imported: entries.filter(entry => entry.status === "imported").length, linked: entries.filter(entry => entry.status === "linked").length, conflicts, message: conflicts.length ? "Overlapping or edited entries need review. Native clock data was preserved." : "ADP timecards imported." });
}
async function exportNative(mapping, job) {
  const preview = await previewExport(mapping, job.parameters), sql = adpSql();
  if (job.parameters.reviewedExportFingerprints &&
      job.parameters.reviewedExportFingerprints[mapping.id] !== exportReviewFingerprint(preview.entries, mapping.revision)) {
    throw adpError("Completed time changed after approval. Preview and approve a new transfer.", 409);
  }
  const remote = await readRemote(mapping, job.parameters), remoteById = new Map(remote.entries.map(entry => [entry.entryId, entry]));
  const prior = await sql`SELECT * FROM adp_time_exports WHERE mapping_id=${mapping.id}`;
  const priorById = new Map(prior.map(entry => [entry.entry_id, entry]));
  const conflicts = [], changed = [];
  for (const entry of preview.entries) {
    if (!remote.coverage.some(period => period?.startDate <= entry.day && period?.endDate >= entry.day)) throw adpError("The ADP response does not cover every export date. Enter the ADP pay-period start date for historical exports.", 409);
    const previous = priorById.get(entry.entryID), onAdp = remoteById.get(entry.entryID);
    const other = remote.entries.some(row => row.entryId !== entry.entryID && !priorById.has(row.entryId) && row.day === entry.day && (row.hours == null || row.hours > 0));
    if (other || (previous && previous.status !== "succeeded") || (!previous && onAdp) || (previous && (!onAdp || onAdp.fingerprint !== previous.fingerprint))) { conflicts.push(entry.entryID); continue; }
    if (!previous || previous.fingerprint !== entry.fingerprint) changed.push(entry);
  }
  // A removed local segment needs reconciliation; never silently leave or delete old ADP time.
  const ids = new Set(preview.entries.map(entry => entry.entryID));
  for (const previous of prior) if (previous.snapshot.day >= localDay(job.parameters.from, mapping.timeZone) && previous.snapshot.day <= localDay(Date.parse(job.parameters.to)-1, mapping.timeZone) && !ids.has(previous.entry_id) && (!job.parameters.customerId || String(previous.snapshot.customerId) === job.parameters.customerId)) conflicts.push(previous.entry_id);
  if (conflicts.length) { await updateJob(job.id, "review", { conflicts: [...new Set(conflicts)], message: "ADP and Rebuild It have overlapping, changed, missing, or unconfirmed entries. Reconcile them before another export. No time was sent." }); return; }
  if (!changed.length) { await updateJob(job.id, "succeeded", { exported: 0, unchanged: preview.entries.length, message: "These completed shifts are already in sync." }); return; }
  // Reserve before the network write. A crash or timeout leaves these IDs blocked for review.
  await audit(job.requested_by, mapping.id, "export.submitting", { jobId: job.id, entries: changed });
  await sql.transaction(tx => changed.map(entry => tx`INSERT INTO adp_time_exports(mapping_id,entry_id,fingerprint,job_id,status,snapshot)
    VALUES(${mapping.id},${entry.entryID},${entry.fingerprint},${job.id},'pending',${JSON.stringify(entry)}::jsonb)
    ON CONFLICT(mapping_id,entry_id) DO UPDATE SET fingerprint=EXCLUDED.fingerprint,job_id=EXCLUDED.job_id,status='pending',snapshot=EXCLUDED.snapshot,updated_at=NOW()`));
  await sql`UPDATE adp_time_worker SET next_export_at=NOW()+INTERVAL '1 minute' WHERE id=1`;
  const response = await callAdp("/events/time/v2/time-entries.modify?roleCode=practitioner", { payload: exportPayload(mapping, changed) });
  const status = confirmationState(response), path = pollingPath(response);
  const state = status === "pending" && !path ? "review" : status;
  const result = { submitted: changed.length, entryIds: changed.map(entry => entry.entryID), openShiftsExcluded: preview.openShiftsExcluded, message: state === "pending" ? "ADP accepted this transfer; posting confirmation is pending." : state === "succeeded" ? "ADP confirmed this transfer." : "ADP returned a partial or unconfirmed result. Review before retrying." };
  await sql`UPDATE adp_time_exports SET status=${state},updated_at=NOW() WHERE job_id=${job.id}`;
  await updateJob(job.id, state, result, { statusPath: path, nextAttemptAt: response.retryAfter });
}
async function pollExport(job) {
  const response = await callAdp(job.status_path), state = confirmationState(response);
  const sql = adpSql();
  await sql`UPDATE adp_time_exports SET status=${state},updated_at=NOW() WHERE job_id=${job.id}`;
  await updateJob(job.id, state, { ...job.result, message: state === "succeeded" ? "ADP confirmed this transfer." : state === "pending" ? "ADP is still processing this transfer." : "ADP reported a partial or unconfirmed result. Review before retrying." }, { statusPath: job.status_path, nextAttemptAt: response.retryAfter });
}
async function scheduleDue() {
  const sql = adpSql(), mappings = await listMappings();
  for (const mapping of mappings.filter(row => row.importEnabled)) {
    const windows = historyWindows(mapping.timeZone);
    await sql`INSERT INTO adp_time_jobs(id,mapping_id,mapping_revision,direction,requested_by,request_key,parameters)
      SELECT gen_random_uuid(),${mapping.id},${mapping.revision},'import',${mapping.updatedBy},
        concat('history-2026:',${mapping.revision}::text,':',w->>'periodStart',':',w->>'version'),w-'version'
      FROM jsonb_array_elements(${JSON.stringify(windows)}::jsonb) AS w
      WHERE NOT EXISTS (SELECT 1 FROM adp_time_jobs j WHERE j.mapping_id=${mapping.id}
        AND j.requested_by=${mapping.updatedBy} AND j.direction='import'
        AND j.request_key=concat('history-2026:',${mapping.revision}::text,':',w->>'periodStart',':',w->>'version'))
      ON CONFLICT(requested_by,request_key,mapping_id,direction) DO NOTHING`;
  }
  for (const mapping of mappings.filter(row => row.schedule.enabled && row.nextRunAt && Date.parse(row.nextRunAt) <= Date.now())) {
    const acl = await getDashboardAcl(mapping.updatedBy);
    if (!canManageAdp(acl, mapping.kind)) { await sql`UPDATE adp_time_mappings SET next_run_at=NULL WHERE id=${mapping.id}`; await audit(mapping.updatedBy, mapping.id, "schedule.suspended", { reason: "Permission was revoked. Save the schedule with an authorized account to resume." }); continue; }
    const now = new Date(), from = new Date(+now - mapping.schedule.lookbackDays * 86400000);
    await enqueueJobs({ mappings: [mapping], direction: mapping.schedule.direction, actorId: mapping.updatedBy, requestId: `schedule:${new Date(mapping.nextRunAt).toISOString()}`, parameters: { from: from.toISOString(), to: now.toISOString(), scheduled: true } });
    await sql`UPDATE adp_time_mappings SET next_run_at=${nextScheduledAt(mapping.schedule, now, mapping.nextRunAt)} WHERE id=${mapping.id}`;
  }
}
export async function runAdpWorker() {
  if (!adpConfiguration().ready) return { configured: false, processed: 0 };
  const token = await acquireWorker();
  if (!token) return { busy: true, processed: 0 };
  try {
    const sql = adpSql();
    // Stale running jobs may have made a remote write. Never automatically replay them.
    await sql`UPDATE adp_time_jobs SET status='review',result=jsonb_build_object('message','Transfer was interrupted. Check ADP before retrying.'),updated_at=NOW() WHERE status='running' AND updated_at<NOW()-INTERVAL '15 minutes'`;
    await scheduleDue();
    const [job] = await sql`UPDATE adp_time_jobs SET status='running',updated_at=NOW() WHERE id=(SELECT id FROM adp_time_jobs WHERE status IN ('queued','pending') AND next_attempt_at<=NOW() AND (direction='import' OR status='pending' OR (SELECT next_export_at<=NOW() FROM adp_time_worker WHERE id=1)) ORDER BY CASE WHEN status='pending' THEN 0 ELSE 1 END,created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`;
    if (!job) return { processed: 0 };
    try {
      const [row] = await sql`SELECT * FROM adp_time_mappings WHERE id=${job.mapping_id}`;
      const mapping = mapMapping(row), acl = await getDashboardAcl(job.requested_by);
      if (!canManageAdp(acl, mapping.kind)) throw adpError("The requesting person's ADP permissions were revoked.", 403);
      if (mapping.revision !== job.mapping_revision || !mapping[`${job.direction}Enabled`]) throw adpError("This mapping changed or the transfer direction was disabled. Queue a new transfer.", 409);
      if (job.status_path) await pollExport(job);
      else if (job.direction === "import") await importRemote(mapping, job);
      else await exportNative(mapping, job);
      await audit(job.requested_by, mapping.id, "job.processed", { jobId: job.id });
    } catch (error) {
      const [reserved] = await sql`SELECT entry_id FROM adp_time_exports WHERE job_id=${job.id} LIMIT 1`;
      const message = error.status ? error.message : "The transfer could not complete. Review it before retrying.";
      await updateJob(job.id, reserved ? "review" : "failed", { ...job.result, message }, { statusPath: job.status_path, nextAttemptAt: error.retryAfter || new Date(Date.now() + 300000).toISOString() });
    }
    return { processed: 1, jobId: job.id };
  } finally { await releaseWorker(token); }
}

// Resolve an uncertain write by reading ADP, never by resending time.
export async function reconcileExportJob(job, mapping, actorId) {
  const lock = await acquireWorker();
  if (!lock) throw adpError("Another transfer is running. Try verification again shortly.", 409);
  try {
    const sql = adpSql();
    const entries = await sql`SELECT * FROM adp_time_exports WHERE job_id=${job.id} AND mapping_id=${mapping.id}`;
    if (!entries.length) throw adpError("No submitted time belongs to this transfer. Resolve its conflicts in the source platform, then queue a new transfer.", 409);
    const remote = await readRemote(mapping, job.parameters), byId = new Map(remote.entries.map(entry => [entry.entryId, entry]));
    if (entries.some(entry => byId.get(entry.entry_id)?.fingerprint !== entry.fingerprint)) throw adpError("ADP does not yet match every submitted entry. The transfer remains blocked; no time was resent.", 409);
    await sql`UPDATE adp_time_exports SET status='succeeded',updated_at=NOW() WHERE job_id=${job.id}`;
    await updateJob(job.id, "succeeded", { ...job.result, verified: entries.length, message: "Verified the submitted time directly in ADP. No time was resent." });
    await audit(actorId, mapping.id, "export.reconciled", { jobId: job.id, entryIds: entries.map(entry => entry.entry_id) });
    return { ok: true, message: "The submitted time matches ADP. This transfer is now confirmed." };
  } finally { await releaseWorker(lock); }
}
