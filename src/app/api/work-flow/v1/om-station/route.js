import { qualifyInquiry } from "@/lib/workflow-platform/om-qualification";
import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import {
  assertWorkFlowBoardPermission,
  ensureWorkFlowTenant,
  getWorkFlowBoard,
  updateWorkFlowItem,
} from "@/lib/workflow-platform/store";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { LEADS_BOARD_ID as boardId } from "@/lib/workflow-platform/work-flow-table";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";
import {
  claimLead,
  ensureOmStation,
  finishInterval,
  leadTimings,
} from "@/lib/workflow-platform/om-station-store";
import { confirmationPlan, dispositionSchedule } from "@/lib/workflow-platform/om-cadence";
import {
  outcomes,
  leadValue,
  leadClock,
  omDay,
  omFields,
  queueLeads,
  dispositionValues,
  callAttemptValues,
} from "@/lib/workflow-platform/om-queue";

const input = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("claim"),
    ids: z.array(z.string().uuid()).max(500),
  }),
  z.object({ action: z.literal("qualify"), id: z.string().uuid(), revision: z.string().regex(/^\d+$/) }),
  z.object({ action: z.literal("dialed"), id: z.string().uuid() }),
  z.object({ action: z.literal("call"), id: z.string().uuid() }),
  z.object({ action: z.literal("release"), id: z.string().uuid() }),
  z.object({
    action: z.literal("finish"),
    id: z.string().uuid(),
    revision: z.string().regex(/^\d+$/),
    outcome: z.enum(["scheduled", "callback", "missed", "rehash", "dnc", "declined"]),
    date: z.string().max(16),
    manualReview: z.boolean().optional(),
  }),
]);
function conflict() {
  return Object.assign(
    Error("This lead changed. Refresh the queue before continuing."),
    { code: "REVISION_CONFLICT", status: 409 },
  );
}
// Catch up elapsed cadence windows when a setter works the queue. Existing
// board edits win if the marketer has already scheduled a different action.
async function reconcileExpired(context, acl) {
  const sql = getWorkFlowSql();
  const expired =
    await sql`SELECT h.* FROM work_flow.om_interludes h JOIN work_flow.items i ON i.id=h.item_id
    WHERE i.board_id=${boardId} AND i.organization_id=${context.organizationId} AND i.state='active'
      AND h.outcome='missed' AND h.marketing='New Inquiry' AND h.miss_count>=7 AND h.cutoff_at<=now() AND h.cutoff_checked_at IS NULL
    ORDER BY h.cutoff_at LIMIT 8`;
  for (const clock of expired) {
    const checked = () =>
      sql`UPDATE work_flow.om_interludes SET cutoff_checked_at=now() WHERE id=${clock.id}`;
    const board = await getWorkFlowBoard({
      ...context,
      boardId,
      itemId: clock.item_id,
      limit: 1,
    });
    const item = board?.items[0],
      fields = omFields(board?.columns || []);
    const latest = (await leadTimings([clock.item_id])).get(clock.item_id);
    if (
      !item ||
      latest?.id !== clock.id ||
      leadValue(item, fields, "Marketing Status") !== "New Inquiry" ||
      leadValue(item, fields, "Status") !== "No Contact" ||
      item.values?.[fields["Follow-up Date"]?.id] !== clock.board_date
    ) {
      await checked();
      continue;
    }
    const rehash = fields["Marketing Status"].settings?.options?.find(
      (o) => o.label === "Rehash",
    );
    if (!rehash) continue;
    const next = dispositionSchedule("rehash");
    await updateWorkFlowItem({
      context,
      boardId,
      itemId: item.id,
      expectedRevision: item.revision,
      input: {
        values: {
          [fields["Marketing Status"].id]: rehash.id,
          ...(fields.Status?.settings?.omDisposition ? {[fields.Status.id]: fields.Status.settings.options.find(o => o.label === "Rehash").id} : {}),
          [fields["Follow-up Date"].id]: next.date,
        },
      },
      additionalQueries: [sql`UPDATE work_flow.om_interludes SET cutoff_checked_at=now(),marketing='Rehash',board_date=${next.date},next_due_at=${next.due},sop_details=coalesce(sop_details,'{}'::jsonb)||'{"reason":"Never Reached"}'::jsonb WHERE id=${clock.id}`],
      idempotencyKey: "om-expired:" + clock.id,
      domainActor: { user: acl.user, capabilities: acl.caps },
    });
  }
}
export const POST = withPageAcl(
  "/api/work-flow/v1/om-station",
  "POST",
  async (request) => {
    try {
      const acl = currentDashboardAcl(),
        context = await ensureWorkFlowTenant({ user: acl.user });
      await assertWorkFlowBoardPermission({
        ...context,
        boardId,
        permission: "item.update",
      });
      const cmd = input.parse(await request.json());
      await ensureOmStation();
      if (cmd.action === "claim") {
        await reconcileExpired(context, acl);
        return workFlowSuccess({
          station: await claimLead(context, cmd.ids, boardId),
        });
      }
      if (cmd.action === "release") {
        await finishInterval(context, cmd.id, "pause");
        return workFlowSuccess({});
      }
      const sql = getWorkFlowSql();
      if (cmd.action === "call") {
        const [lease] = await sql`SELECT item_id FROM work_flow.om_interludes WHERE principal_id=${context.principalId} AND id=${cmd.id} AND ended_at IS NULL`;
        if (!lease) throw conflict();
        const board = await getWorkFlowBoard({...context, boardId, itemId: lease.item_id, limit: 1});
        const lead = board.items.find(row => row.id === lease.item_id);
        if (!lead) throw conflict();
        lead.omTiming = (await leadTimings([lead.id])).get(lead.id);
        const [eligible] = queueLeads([lead], omFields(board.columns), omDay(Date.now()));
        if (!eligible) throw conflict();
        const deadline = leadClock(eligible).due;
        const [held] = await sql`UPDATE work_flow.om_interludes SET overdue_ms=CASE WHEN call_started_at IS NULL THEN ${deadline == null ? 0 : Math.max(0, Date.now() - deadline)} ELSE overdue_ms END, call_started_at=coalesce(call_started_at,now()),seen_at=now()
          WHERE principal_id=${context.principalId} AND id=${cmd.id} AND ended_at IS NULL RETURNING id,item_id,started_at,call_started_at`;
        if (!held) throw conflict();
        return workFlowSuccess({station: held});
      }
      const [session] =
        await sql`SELECT * FROM work_flow.om_interludes WHERE principal_id=${context.principalId} AND id=${cmd.id}`;
      if (!session || (session.ended_at && session.outcome !== cmd.outcome))
        throw conflict();
      const board = await getWorkFlowBoard({
        ...context,
        boardId,
        itemId: session.item_id,
        limit: 1,
      });
      const item = board?.items.find((i) => i.id === session.item_id);
      if (!item) throw conflict();
      if (session.ended_at) return workFlowSuccess({ item });
      const fields = omFields(board.columns),
        today = omDay(Date.now());
      if (cmd.action === "dialed") {
        if (!session.call_started_at) throw conflict();
        if (session.sop_details?.attemptRecorded) return workFlowSuccess({ item });
        const result = await updateWorkFlowItem({
          context, boardId, itemId: item.id, expectedRevision: String(item.revision),
          input: { values: callAttemptValues(item, fields, acl.user) },
          additionalQueries: [sql`WITH marked AS (
            UPDATE work_flow.om_interludes SET sop_details=coalesce(sop_details,'{}'::jsonb)||'{"attemptRecorded":true}'::jsonb
            WHERE id=${cmd.id} AND ended_at IS NULL AND NOT coalesce((sop_details->>'attemptRecorded')::boolean,false) RETURNING id)
            SELECT 1/count(*)::int FROM marked`],
          domainActor: { user: acl.user, capabilities: acl.caps },
        });
        return workFlowSuccess({ item: result.item });
      }
      const prior = (await leadTimings([item.id])).get(item.id);
      item.omTiming = prior;
      if (
        String(item.revision) !== cmd.revision ||
        !queueLeads([item], fields, today).length
      )
        throw conflict();
      const cached = session.sop_details?.assessment;
      const assessment = cached?.revision === cmd.revision ? cached : null;
      if (cmd.action === "qualify") {
        if (assessment) return workFlowSuccess(assessment);
        const result = {...await qualifyInquiry(item, fields), revision: cmd.revision};
        await sql`UPDATE work_flow.om_interludes SET sop_details=jsonb_set(coalesce(sop_details,'{}'::jsonb),'{assessment}',${JSON.stringify(result)}::jsonb)
          WHERE id=${session.id} AND ended_at IS NULL`;
        return workFlowSuccess(result);
      }
      if (cmd.outcome === "scheduled" && !assessment?.qualified && !cmd.manualReview)
        throw Object.assign(Error("Review the lead before booking."), {status:400, code:"VALIDATION_FAILED"});
      const bookedAt = Date.now();
      let values, schedule, marketing;
      try {
        const currentStatus = leadValue(item, fields, "Marketing Status");
        const initial = ["", "New Inquiry"].includes(currentStatus);
        const firstDay = initial
          ? item.values?.[fields["Inquiry Date"]?.id] || omDay(item.createdAt)
          : today;
        const attempts =
          initial && !prior
            ? [1, 2, 3, 4, 5].filter(
                (n) => item.values?.[fields["Call " + n]?.id] === true,
              ).length
            : 0;
        const [daily] = cmd.outcome === "missed" ? await sql`SELECT count(*)::int AS count FROM work_flow.om_interludes
          WHERE item_id=${item.id} AND outcome IN ('scheduled','callback','missed','dnc','declined','rehash')
          AND (ended_at AT TIME ZONE 'America/Los_Angeles')::date=${today}::date` : [{count: 0}];
        schedule = dispositionSchedule(cmd.outcome, {
          now: bookedAt,
          when: cmd.date,
          prior: currentStatus === "New Inquiry" && prior?.marketing === currentStatus ? prior : null,
          firstDay,
          attempts: Math.max(0, attempts - (session.sop_details?.attemptRecorded ? 1 : 0)),
          attemptsToday: daily.count + 1,
        });
        const exhausted = cmd.outcome === "missed" && schedule.count >= 7 && Date.parse(schedule.cutoff) <= Date.now();
        marketing = exhausted ? "Rehash" : outcomes[cmd.outcome];
        values = dispositionValues(
          item,
          fields,
          cmd.outcome,
          schedule.date,
          today,
          exhausted,
        );
        marketing = leadValue({values}, fields, "Marketing Status");
      } catch (e) {
        throw Object.assign(e, { code: "VALIDATION_FAILED", status: 400 });
      }
      const confirmation = cmd.outcome === "scheduled" ? confirmationPlan(schedule.due, bookedAt) : null;
      const result = await updateWorkFlowItem({
        context,
        boardId,
        itemId: item.id,
        input: { values },
        expectedRevision: cmd.revision,
        additionalQueries: [
          sql`WITH closed AS (
        UPDATE work_flow.om_interludes SET ended_at=now(),outcome=${cmd.outcome},next_due_at=${schedule.due},cutoff_at=${schedule.cutoff},
        sop_details=coalesce(sop_details,'{}'::jsonb)||${JSON.stringify({cadenceVersion: 1, confirmation, reason: marketing === "Rehash" ? (cmd.outcome === "missed" ? "Never Reached" : "Interested Later") : null, qualification: cmd.outcome === "scheduled" ? {assessment, method: assessment?.qualified ? "ai" : "manual"} : null})}::jsonb,
        miss_count=${schedule.count},board_date=${schedule.date},marketing=${marketing}
        WHERE id=${cmd.id} AND principal_id=${context.principalId} AND ended_at IS NULL RETURNING id)
        SELECT 1 / count(*)::int FROM closed`,
        ],
        idempotencyKey: "om-outcome:" + cmd.id,
        domainActor: { user: acl.user, capabilities: acl.caps },
      });
      return workFlowSuccess({
        item: {
          ...result.item,
          omTiming: {
            confirmation,
            outcome: cmd.outcome,
            next_due_at: schedule.due,
            cutoff_at: schedule.cutoff,
            board_date: schedule.date,
            marketing,
            miss_count: schedule.count,
          },
        },
      });
    } catch (e) {
      return workFlowError(
        e instanceof z.ZodError
          ? Object.assign(Error("Invalid OM station request."), {
              code: "VALIDATION_FAILED",
            })
          : e,
      );
    }
  },
);
