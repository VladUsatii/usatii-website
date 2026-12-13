import { ensureEmployeeProfiles } from "@/lib/portal/employee-profiles";
import { isPortalOwner } from "@/lib/portal/owner";
import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";
import {
  AVAILABILITY_BOARD_ID as boardId,
  SALES_ZONE,
} from "@/lib/workflow-platform/availability";
import {
  availabilitySubmission,
  assertWorkFlowBoardPermission,
  ensureWorkFlowTenant,
  createWorkFlowItem,
  updateWorkFlowItem,
  transitionWorkFlowItem,
} from "@/lib/workflow-platform/store";

const path = "/api/work-flow/v1/availability";
const wallTime = z.iso
  .datetime({ local: true, precision: -1 })
  .refine((v) => v.length === 16);
const fields = {
  employeeId: z.string().regex(/^\d+$/),
  from: wallTime,
  until: wallTime,
  notes: z.string().max(50000),
};
const existing = { id: z.uuid(), revision: z.string().regex(/^\d+$/) };
const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), key: z.uuid(), ...fields }),
  z.object({ action: z.literal("edit"), ...existing, ...fields }),
  z.object({ action: z.literal("delete"), ...existing }),
]);
function fail(message, status = 400) {
  throw Object.assign(new Error(message), {
    status,
    code: status === 403 ? "ACCESS_DENIED" : "VALIDATION_FAILED",
  });
}
async function directory(sql) {
  await ensureEmployeeProfiles();
  return sql`SELECT u.id::text, COALESCE(p.name,u.email) AS name,
    CASE WHEN p.position ~* 'sales.*(manager|director)|manager.*sales' OR p.department ~* 'sales manage'
      THEN 'Sales Managers' ELSE 'Sales Representatives' END AS section
    FROM portal_users u JOIN portal_employee_profiles p ON p.user_id=u.id
    WHERE u.is_active AND u.role IN ('admin','employee') AND (p.department ILIKE 'sales%' OR p.position ILIKE '%sales%')
    ORDER BY lower(COALESCE(p.name,u.email)),u.id`;
}
async function handler(request) {
  try {
    const { user } = currentDashboardAcl();
    const context = await ensureWorkFlowTenant({ user });
    await assertWorkFlowBoardPermission({
      ...context,
      boardId,
      permission: "item.read",
    });
    const sql = getWorkFlowSql();
    const people = await directory(sql);
    const self = String(user.id);
    const canRoute =
      isPortalOwner(user) ||
      /\bhr\b|human resources/i.test(user.department || "");
    let entry;
    if (request.method !== "GET") {
      const parsed = input.safeParse(await request.json());
      if (!parsed.success)
        fail("Choose an employee and a valid start and end time.");
      entry = parsed.data;
    }
    const rows =
      entry?.action === "create"
        ? []
        : await sql`SELECT i.id,i.revision::text,i.created_by_principal_id=${context.principalId} AS creator,
      data->'employee'->0->>'id' AS "employeeId",data->'employee'->0->>'label' AS name,
      to_char((data->>'from')::timestamptz AT TIME ZONE ${SALES_ZONE},'YYYY-MM-DD"T"HH24:MI') AS "from",
      to_char((data->>'until')::timestamptz AT TIME ZONE ${SALES_ZONE},'YYYY-MM-DD"T"HH24:MI') AS until,
      coalesce(data->>'notes','') AS notes FROM work_flow.items i
      JOIN LATERAL (SELECT jsonb_object_agg(c.stable_key,v.structured_value_json) AS data FROM work_flow.cell_values v
        JOIN work_flow.columns c ON c.id=v.column_id WHERE v.item_id=i.id) cells ON true
      WHERE i.board_id=${boardId} AND i.organization_id=${context.organizationId} AND i.state='active' AND (${entry?.id ?? null}::uuid IS NULL OR i.id=${entry?.id ?? null}::uuid) ORDER BY "from",i.id`;
    if (request.method === "GET")
      return workFlowSuccess({ people, rows, self, canRoute });
    const target = rows.find((r) => r.id === entry.id);
    if (
      entry.action !== "create" &&
      (!target || (!target.creator && target.employeeId !== self))
    )
      fail("You can only change your own submissions.", 403);
    const args = {
      context: { ...context, [availabilitySubmission]: true },
      boardId,
      itemId: entry.id,
      expectedRevision: entry.revision,
    };
    if (entry.action === "delete")
      await transitionWorkFlowItem({
        ...args,
        action: "trash",
        cascade: false,
      });
    else {
      const employee = people.find((p) => p.id === entry.employeeId);
      if (
        !employee ||
        (target
          ? target.employeeId !== employee.id
          : employee.id !== self && !canRoute)
      )
        fail("You cannot submit for this employee.", 403);
      const [times] =
        await sql`SELECT ${entry.from}::timestamp AT TIME ZONE ${SALES_ZONE} AS start,
        ${entry.until}::timestamp AT TIME ZONE ${SALES_ZONE} AS finish`;
      const start = new Date(times.start),
        finish = new Date(times.finish);
      const local = (date) =>
        date
          .toLocaleString("sv-SE", { timeZone: SALES_ZONE })
          .slice(0, 16)
          .replace(" ", "T");
      if (
        finish <= start ||
        local(start) !== entry.from ||
        local(finish) !== entry.until
      )
        fail("Choose a valid period ending after its start in Pacific time.");
      const values = {
        employee: [{ id: employee.id, label: employee.name }],
        from: start.toISOString(),
        until: finish.toISOString(),
        notes: entry.notes,
      };
      if (target) await updateWorkFlowItem({ ...args, input: { values } });
      else
        await createWorkFlowItem({
          ...args,
          input: { name: "Unavailable", values },
          idempotencyKey: entry.key,
        });
    }
    return workFlowSuccess({ saved: true });
  } catch (error) {
    return workFlowError(error);
  }
}
export const GET = withPageAcl(path, "GET", handler);
export const POST = withPageAcl(path, "POST", handler);
