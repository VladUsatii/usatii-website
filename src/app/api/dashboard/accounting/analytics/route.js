import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getAccountingChartData } from "@/lib/qbo/store";
import { DIMENSIONS, PERIODS } from "@/lib/qbo/dashboard-catalog";
import { QBO_TRANSACTION_ENTITY_TYPES } from "@/lib/qbo/constants";

async function get(request) {
  const params = new URL(request.url).searchParams;
  const dimension = params.get("dimension") || "month";
  const period = params.get("period") || "90";
  const entity = params.get("entity") || "";
  const currency = params.get("currency") || "USD";
  const bucket = params.get("bucket");
  const cursor = params.get("cursor");
  if ((bucket !== null && bucket.length > 500) || (cursor && !/^\d{1,18}$/.test(cursor)))
    return Response.json({ error: "Invalid drill-down." }, { status: 400 });
  if (
    !Object.hasOwn(DIMENSIONS, dimension) ||
    !Object.hasOwn(PERIODS, period) ||
    (entity && !QBO_TRANSACTION_ENTITY_TYPES.includes(entity)) ||
    !/^[A-Z]{3}$/.test(currency)
  ) {
    return Response.json({ error: "Unsupported chart filter." }, { status: 400 });
  }
  return Response.json(
    await getAccountingChartData({
      dimension,
      period,
      entity,
      currency,
      bucket,
      cursor,
      distribution: params.get("distribution") === "1",
    }),
  );
}
export const GET = withPageAcl("/api/dashboard/accounting/analytics", "GET", get);
