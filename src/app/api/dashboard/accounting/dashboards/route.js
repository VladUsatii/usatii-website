import { z } from "zod";
import { neon } from "@/lib/database";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import { QBO_ORG_ID, QBO_TRANSACTION_ENTITY_TYPES } from "@/lib/qbo/constants";
import { ACCOUNTING_PIN_OPTIONS } from "@/lib/qbo/workspace-layout";
import { CHARTS, DIMENSIONS, MEASURES, OPERATIONS, PERIODS, SNAPSHOTS } from "@/lib/qbo/dashboard-catalog";

const path = "/api/dashboard/accounting/dashboards";
const key = z.string().regex(/^[\w-]{1,80}$/);
const widget = z
  .object({
    id: key,
    title: z.string().trim().min(1).max(90),
    source: z.enum(["analytics", ...Object.keys(SNAPSHOTS), ...ACCOUNTING_PIN_OPTIONS]),
    width: z.number().int().min(1).max(4),
    height: z.number().int().min(1).max(5),
    chart: z.enum(Object.keys(CHARTS)).optional(),
    dimension: z.enum(Object.keys(DIMENSIONS)).optional(),
    first: z.enum(Object.keys(MEASURES)).optional(),
    second: z.enum(["", ...Object.keys(MEASURES)]).optional(),
    period: z.enum(["global", ...Object.keys(PERIODS)]).optional(),
    entity: z.enum(["global", "", ...QBO_TRANSACTION_ENTITY_TYPES]).optional(),
    currency: z.union([z.literal("global"), z.string().regex(/^[A-Z]{3}$/)]).optional(),
    operation: z.enum(Object.keys(OPERATIONS)).optional(),
    target: z.number().finite().optional(),
  })
  .strict()
  .refine(
    (w) =>
      w.source !== "analytics" ||
      (w.chart && w.dimension && w.first && w.currency && w.period && w.operation),
  );
const layout = z.object({
  id: key,
  name: z.string().trim().min(1).max(70),
  period: z.enum(Object.keys(PERIODS)),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  entity: z.enum(["", ...QBO_TRANSACTION_ENTITY_TYPES]).optional(),
  widgets: z
    .array(widget)
    .max(40)
    .refine((list) => new Set(list.map((w) => w.id)).size === list.length),
});
const schema = z
  .object({
    scope: z.enum(["personal", "shared"]),
    revision: z.number().int().min(0).max(2147483646),
    active: key,
    layouts: z.array(layout).min(1).max(12),
  })
  .refine(
    (data) =>
      data.layouts.some((l) => l.id === data.active) &&
      new Set(data.layouts.map((l) => l.id)).size === data.layouts.length,
  );
const database = () => neon(process.env.DATABASE_URL || process.env.POSTGRES_URL);
async function get() {
  const acl = currentDashboardAcl();
  let rows = [];
  try {
    rows = await database()`SELECT owner, config, revision FROM qbo_custom_dashboards
      WHERE org_id=${QBO_ORG_ID} AND owner IN ('shared',${String(acl.user.id)})`;
  } catch (error) {
    if (error.code !== "42P01") throw error;
  }
  const personal = rows.find((r) => r.owner !== "shared"),
    shared = rows.find((r) => r.owner === "shared");
  return Response.json({
    personal: personal?.config,
    shared: shared?.config,
    revision: personal?.revision || 0,
    sharedRevision: shared?.revision || 0,
    canPublish: acl.pages["accounting-layout"]?.write === true,
  });
}
async function put(request) {
  const acl = currentDashboardAcl();
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return Response.json({ error: "Check dashboard names, filters and widget settings." }, { status: 400 });
  const { scope, revision, active, layouts } = parsed.data;
  if (scope === "shared" && !acl.pages["accounting-layout"]?.write)
    return Response.json({ error: "Publishing access required." }, { status: 403 });
  const owner = scope === "shared" ? "shared" : String(acl.user.id);
  const sql = database();
  const [, , rows] = await sql.transaction((tx) => [
    tx`SELECT pg_advisory_xact_lock(hashtext('qbo_custom_dashboards'))`,
    tx`CREATE TABLE IF NOT EXISTS qbo_custom_dashboards (org_id TEXT NOT NULL,owner TEXT NOT NULL,config JSONB NOT NULL,
      revision INT NOT NULL,PRIMARY KEY(org_id,owner))`,
    revision === 0
      ? tx`INSERT INTO qbo_custom_dashboards VALUES (${QBO_ORG_ID},${owner},${JSON.stringify({ active, layouts })}::jsonb,1)
      ON CONFLICT DO NOTHING RETURNING revision`
      : tx`UPDATE qbo_custom_dashboards SET config=${JSON.stringify({ active, layouts })}::jsonb,
      revision=revision+1 WHERE org_id=${QBO_ORG_ID} AND owner=${owner} AND revision=${revision} RETURNING revision`,
  ]);
  if (!rows.length)
    return Response.json(
      { error: "A newer layout was saved. Reload it before saving changes." },
      { status: 409 },
    );
  return Response.json(rows[0]);
}
export const GET = withPageAcl(path, "GET", get);
export const PUT = withPageAcl(path, "PUT", put);
