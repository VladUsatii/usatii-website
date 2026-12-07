import { adpError, mappingSchema, scheduleSchema } from "./model";
import { callAdp } from "./client";
import { adpSql, ensureAdpSchema } from "./store";

export async function connectImportWorkers(actorId, allowInstaller) {
  await ensureAdpSchema();
  const sql = adpSql();
  const people = await sql`SELECT id::text,email,'employee' AS kind FROM portal_users WHERE is_active AND role='admin'`;
  const workers = [];
  for (let skip = 0; skip < 10000; skip += 100) {
    const response = await callAdp("/hr/v2/workers?$top=100&$skip=" + skip);
    if (response.status === 204) break;
    const page = response.body?.workers;
    if (response.status !== 200 || !Array.isArray(page)) throw adpError("Cannot read the ADP worker directory.",502);
    workers.push(...page);
    if (page.length < 100) break;
    if (skip === 9900) throw adpError("Incomplete ADP worker directory.",502);
  }
  const candidates = workers.map(worker => {
    const emails = new Set([...(worker.businessCommunication?.emails || []), ...(worker.person?.communication?.emails || [])]
      .map(e => e.emailUri?.trim().toLowerCase()).filter(Boolean));
    const matches = people.filter(p => emails.has(p.email?.trim().toLowerCase()));
    const assignments = worker.workAssignments || [];
    return { worker, matches, assignment: assignments.length === 1 ? assignments[0] : null };
  });
  const key = p => p.kind + ":" + p.id;
  const counts = new Map();
  for (const candidate of candidates) for (const p of candidate.matches) counts.set(key(p),(counts.get(key(p)) || 0)+1);
  let linked = 0, needsReview = 0;
  for (const {worker,matches,assignment} of candidates) {
    const [person] = matches;
    if (matches.length !== 1 || counts.get(key(person)) !== 1 || !assignment || (person.kind === "installer" && !allowInstaller)) { needsReview++; continue; }
    const parsed = mappingSchema.safeParse({kind:person.kind,personId:person.id,associateOID:worker.associateOID,
      workAssignmentID:assignment.itemID,positionID:assignment.positionID,importEnabled:true,exportEnabled:false,
      regularCode:"",travelCode:"",timeZone:"America/Los_Angeles",schedule:scheduleSchema.parse({})});
    if (!parsed.success) { needsReview++; continue; }
    const m = parsed.data;
    const rows = await sql`INSERT INTO adp_time_mappings(kind,person_id,associate_oid,work_assignment_id,position_id,config,updated_by)
      VALUES(${m.kind},${m.personId},${m.associateOID},${m.workAssignmentID},${m.positionID},${JSON.stringify(m)}::jsonb,${actorId})
      ON CONFLICT DO NOTHING RETURNING id`;
    if (rows.length) linked++;
    else {
      const [existing] = await sql`SELECT id FROM adp_time_mappings WHERE kind=${m.kind} AND person_id=${m.personId} AND associate_oid=${m.associateOID} AND position_id=${m.positionID} AND (config->>'importEnabled')::boolean`;
      if (!existing) needsReview++;
    }
  }
  return {linked,needsReview};
}
