import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import { neon } from "@/lib/database";
import { QBO_ORG_ID } from "@/lib/qbo/constants";
import { DEFAULT_ACCOUNTING_PINS, validAccountingPins } from "@/lib/qbo/workspace-layout";

const path = "/api/dashboard/accounting/workspace";

function database() {
  return neon(process.env.DATABASE_URL || process.env.POSTGRES_URL);
}

async function getLayout() {
  const canPublish = currentDashboardAcl().pages["accounting-layout"]?.write === true;
  let row;
  try {
    [row] = await database()`
      SELECT pins, revision FROM qbo_workspace_layouts WHERE org_id = ${QBO_ORG_ID}
    `;
  } catch (error) {
    if (error?.code !== "42P01") {
      return Response.json({ error: "Unable to load the shared layout." }, { status: 503 });
    }
  }
  return Response.json({
    pins: validAccountingPins(row?.pins) ? row.pins : DEFAULT_ACCOUNTING_PINS,
    revision: row?.revision ?? 0,
    canPublish,
  });
}

async function publishLayout(request) {
  const acl = currentDashboardAcl();
  if (acl.pages["accounting-layout"]?.write !== true) {
    return Response.json({ error: "You do not have permission to publish the Accounting layout." }, { status: 403 });
  }

  const { pins, revision } = (await request.json().catch(() => null)) || {};
  if (!validAccountingPins(pins) || !Number.isInteger(revision) || revision < 0 || revision >= 2147483647) {
    return Response.json({ error: "Choose distinct modules from the Accounting catalog." }, { status: 400 });
  }

  try {
    const sql = database();
    const rows = revision === 0
      ? (await sql.transaction((txn) => [
        txn`SELECT pg_advisory_xact_lock(hashtext('qbo_workspace_layouts'))`,
        txn`
          CREATE TABLE IF NOT EXISTS qbo_workspace_layouts (
            org_id TEXT PRIMARY KEY,
            pins JSONB NOT NULL,
            revision INTEGER NOT NULL,
            updated_by_user_id TEXT NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `,
        txn`
          INSERT INTO qbo_workspace_layouts (org_id, pins, revision, updated_by_user_id)
          VALUES (${QBO_ORG_ID}, ${JSON.stringify(pins)}::jsonb, 1, ${String(acl.user.id)})
          ON CONFLICT (org_id) DO NOTHING
          RETURNING pins, revision
        `,
      ]))[2]
      : await sql`
        UPDATE qbo_workspace_layouts
        SET pins = ${JSON.stringify(pins)}::jsonb, revision = revision + 1,
            updated_by_user_id = ${String(acl.user.id)}, updated_at = NOW()
        WHERE org_id = ${QBO_ORG_ID} AND revision = ${revision}
        RETURNING pins, revision
      `;
    if (!rows.length) {
      return Response.json({ error: "Someone published a newer layout. Reload it before making changes." }, { status: 409 });
    }
    return Response.json({ ...rows[0], canPublish: true });
  } catch {
    return Response.json({ error: "Unable to publish the shared layout." }, { status: 503 });
  }
}

export const GET = withPageAcl(path, "GET", getLayout);
export const PUT = withPageAcl(path, "PUT", publishLayout);
