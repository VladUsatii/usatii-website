import "server-only";
import { after } from "next/server";
import { z } from "zod";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import { listActiveStaffUsers, findStaffUserById } from "@/lib/staff-users";
import { adpConfiguration, readTimecards } from "./client";
import { adpError, csvText, exportReviewFingerprint, fingerprint, mappingSchema, rangeSchema, timeReadRangeSchema } from "./model";
import { adpSql, audit, enqueueJobs, listImported, listJobs, listMappings, saveMapping } from "./store";
import { canManageAdp, previewExport, reconcileExportJob, runAdpWorker } from "./sync";

const mappingIds = z.array(z.string().regex(/^[1-9]\d*$/)).min(1).max(200).transform(values => [...new Set(values)]);
const parametersSchema = rangeSchema.safeExtend({ customerId: z.string().regex(/^[1-9]\d*$/).nullable().default(null), periodStart: z.iso.date().optional() });
export const adpManagementSchema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("save_mapping"), mapping: mappingSchema }),
  z.object({ operation: z.literal("read_imported"), mappingIds, parameters: parametersSchema }),
  z.object({ operation: z.literal("preview"), mappingIds, parameters: parametersSchema, csv: z.boolean().default(false) }),
  z.object({ operation: z.literal("queue"), mappingIds, parameters: parametersSchema, direction: z.enum(["import", "export", "both"]), requestId: z.uuid() }),
  z.object({ operation: z.literal("test_connection") }),
  z.object({ operation: z.literal("import_2026") }),
  z.object({ operation: z.literal("cancel"), jobId: z.uuid() }),
  z.object({ operation: z.literal("check_status"), jobId: z.uuid() }),
  z.object({ operation: z.literal("reconcile"), jobId: z.uuid() }),
]);
const respond = (data, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
function failure(error) {
  const status = error instanceof z.ZodError || error instanceof SyntaxError ? 400 : error.status || 503;
  return respond({ error: status === 400 ? "Check the ADP mapping, selection, and date range (up to 90 days)." : status === 503 ? "ADP integration is temporarily unavailable." : error.message }, status);
}
function requireManager(kind) {
  const acl = currentDashboardAcl();
  if (!canManageAdp(acl, kind)) throw adpError("Payroll write and Timecard access are required. Installer transfers also require Installers access.", 403);
  return acl;
}
export async function readAdpManagement() {
  const acl = requireManager();
  const [mappings, jobs, employees] = await Promise.all([listMappings(), listJobs(), listActiveStaffUsers()]);
  return { configuration: adpConfiguration(), mappings: mappings.filter(mapping => canManageAdp(acl, mapping.kind)), jobs: jobs.filter(job => canManageAdp(acl, job.kind)).map(({id,kind,personId,direction,status,createdAt,updatedAt,nextAttemptAt,canCheckStatus,canReconcile}) => ({id,kind,personId,direction,status,createdAt,updatedAt,nextAttemptAt,canCheckStatus,canReconcile})), people: employees.map(person => ({ id: String(person.id), name: person.name, kind: "employee" })) };
}

export async function readAdpTransfer(jobId) {
  requireManager();
  const [job] = await listJobs({ jobId });
  if (!job) throw adpError("Transfer not found.", 404);
  requireManager(job.kind);
  const { parameters, ...status } = job;
  return { job: { ...status, range: { from: parameters?.from, to: parameters?.to } } };
}

export async function runAdpManagementOperation(input, { reviewedExportFingerprints } = {}) {
  const acl = requireManager(), body = adpManagementSchema.parse(input);
  if (body.operation === "import_2026") {
    const {connectImportWorkers} = await import("./roster-import");
    const result = await connectImportWorkers(acl.user.id, canManageAdp(acl, "installer"));
    after(() => runAdpWorker().catch(() => console.error("ADP history worker failed")));
    return result;
  }
  if (body.operation === "save_mapping") {
    requireManager(body.mapping.kind);
    const person = body.mapping.kind === "employee" ? await findStaffUserById(body.mapping.personId) : null;
    if (!person || person.status !== "active") throw adpError("Choose an active employee or installer.", 404);
    return { mapping: await saveMapping(body.mapping, acl.user.id) };
  }
  if (body.operation === "test_connection") {
    // Verify authentication and the configured time API without returning employee data.
    await readTimecards("current");
    return { message: "ADP authenticated and granted read access to timecards. Export access is confirmed when ADP accepts a transfer." };
  }
  if (["cancel", "check_status", "reconcile"].includes(body.operation)) {
    const sql = adpSql();
    const [job] = await sql`SELECT j.*,m.kind FROM adp_time_jobs j JOIN adp_time_mappings m ON m.id=j.mapping_id WHERE j.id=${body.jobId}`;
    if (!job) throw adpError("Transfer not found.", 404);
    requireManager(job.kind);
    if (body.operation === "reconcile") {
      if (job.direction !== "export" || !["pending","review"].includes(job.status)) throw adpError("Only an unconfirmed export can be verified.", 409);
      if (Date.parse(job.next_attempt_at) > Date.now()) throw adpError("Wait until ADP’s retry deadline before verifying this transfer.", 409);
      const mapping = (await listMappings()).find(item => item.id === String(job.mapping_id));
      return reconcileExportJob(job, mapping, acl.user.id);
    }
    if (body.operation === "cancel") {
      const [cancelled] = await sql`UPDATE adp_time_jobs SET status='cancelled',updated_at=NOW() WHERE id=${body.jobId} AND status='queued' RETURNING id`;
      if (!cancelled) throw adpError("Only a queued transfer can be cancelled.", 409);
    } else {
      if (!job.status_path || !["pending", "review"].includes(job.status)) throw adpError("This transfer has no ADP status endpoint. Reconcile it in ADP before retrying.", 409);
      // Keep ADP's original Retry-After deadline even when a user requests a check.
      await sql`UPDATE adp_time_jobs SET status='pending',updated_at=NOW() WHERE id=${body.jobId} AND status IN ('pending','review')`;
      after(() => runAdpWorker().catch(() => console.error("ADP status worker failed")));
    }
    await audit(acl.user.id, job.mapping_id, `job.${body.operation}`, { jobId: job.id });
    return { ok: true };
  }
  const all = await listMappings(), selected = body.mappingIds.map(id => all.find(mapping => mapping.id === id));
  if (selected.some(mapping => !mapping)) throw adpError("A selected ADP mapping no longer exists.", 404);
  for (const mapping of selected) requireManager(mapping.kind);
  if (body.operation === "read_imported") {
    const records = [];
    for (const mapping of selected) records.push(...(await listImported({ kind: mapping.kind, personId: mapping.personId, ...body.parameters })).map(record => ({ ...record, kind: mapping.kind, personId: mapping.personId })));
    return { records };
  }
  if (body.parameters.customerId && selected.some(mapping => mapping.kind === "employee")) throw adpError("Customer/job exports use installer shifts. Employee shifts do not contain customer assignments.");
  if (body.operation === "preview") {
    const previews = [];
    for (const mapping of selected) previews.push({ mappingId: mapping.id, mappingRevision: mapping.revision, kind: mapping.kind, personId: mapping.personId, ...await previewExport(mapping, body.parameters) });
    if (body.csv) {
      await audit(acl.user.id, null, "export.csv", { mappingIds: body.mappingIds, parameters: body.parameters });
      return new Response(csvText([["Source", "Kind", "Person ID", "Customer ID", "Shift ID", "Work date", "Time type", "ADP pay code", "Hours", "ADP entry ID"], ...previews.flatMap(preview => preview.entries.map(entry => ["Rebuild It", preview.kind, preview.personId, entry.customerId, entry.shiftId, entry.day, entry.timeType, entry.entryCode, entry.hours, entry.entryID]))]), { headers: { "Content-Type": "text/csv;charset=utf-8", "Content-Disposition": 'attachment; filename="rebuildit-adp-time.csv"', "Cache-Control": "private, no-store" } });
    }
    return { previews };
  }
  if (!adpConfiguration().ready) throw adpError("ADP connection setup is incomplete. Preview and CSV export are available; live transfers require the signed client certificate and confirmed ADP product.", 409);
  if (body.parameters.customerId && body.direction !== "export") throw adpError("ADP imports are scoped by mapped person and ADP pay period; customer assignment is not inferred from ADP pay codes.");
  const jobs = await enqueueJobs({ mappings: selected, direction: body.direction, actorId: acl.user.id, requestId: body.requestId, parameters: { ...body.parameters, ...(reviewedExportFingerprints && { reviewedExportFingerprints }) } });
  after(() => runAdpWorker().catch(() => console.error("ADP transfer worker failed")));
  return { jobs };
}

export async function adpManagementGet() {
  try { return respond(await readAdpManagement()); } catch (error) { return failure(error); }
}
export async function adpManagementPost(request) {
  try {
    const input = await request.json();
    const result = await runAdpManagementOperation(input);
    return result instanceof Response ? result : respond(result, input.operation === "queue" ? 202 : 200);
  } catch (error) { return failure(error); }
}
export async function adpOwnTimeGet(request) {
  try {
    const acl = currentDashboardAcl(), url = new URL(request.url);
    if (!acl?.user || acl.user.status !== "active") throw adpError("Employee access required.", 403);
    const personId = url.searchParams.get("personId") || String(acl.user.id);
    if(personId === "0" && acl.user.localOwnerBypass && process.env.NODE_ENV !== "production")return respond({records:[]});
    z.string().regex(/^[1-9]\d*$/).parse(personId);
    if (personId !== String(acl.user.id) && !(acl.user.role === "admin" || canManageAdp(acl))) throw adpError("You can only read your own ADP time.", 403);
    const range = timeReadRangeSchema.parse({ from: url.searchParams.get("from") || new Date(Date.now() - 30 * 86400000).toISOString(), to: url.searchParams.get("to") || new Date().toISOString() });
    return respond({ records: await listImported({ kind: "employee", personId, ...range }) });
  } catch (error) { return failure(error); }
}

export async function adpManagedTimeGet(request) {
  try {
    const url = new URL(request.url), kind = z.enum(["employee","installer"]).parse(url.searchParams.get("kind"));
    requireManager(kind);
    const personId = z.string().regex(/^[1-9]\d*$/).parse(url.searchParams.get("personId"));
    const range = timeReadRangeSchema.parse({ from:url.searchParams.get("from") || new Date(Date.now()-30*86400000).toISOString(), to:url.searchParams.get("to") || new Date().toISOString() });
    return respond({ records:await listImported({kind,personId,...range}) });
  } catch (error) { return failure(error); }
}

export async function prepareAdpExportReview(input) {
  const parsed = adpManagementSchema.parse({ ...input, operation: "preview", csv: false });
  const { previews } = await runAdpManagementOperation(parsed);
  const summary = previews.map(({ mappingId, kind, personId, entries }) => ({
    mappingId, kind, personId, entryCount: entries.length, hours: entries.reduce((sum, entry) => sum + entry.hours, 0),
  }));
  if (!summary.some(item => item.entryCount)) throw adpError("There are no completed mapped time entries to export.");
  const reviewedExportFingerprints = Object.fromEntries(previews.map(({ mappingId, mappingRevision, entries }) => [mappingId, exportReviewFingerprint(entries, mappingRevision)]));
  return { mappingIds: parsed.mappingIds, parameters: parsed.parameters, summary, previewFingerprint: fingerprint(reviewedExportFingerprints), reviewedExportFingerprints };
}
