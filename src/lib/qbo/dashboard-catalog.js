// The catalog limits formulas and chart queries to supported Accounting measures.
export const MEASURES = {
  revenue: "Net posted revenue",
  costs: "Net actual costs",
  margin: "Indexed margin",
  collections: "Payments and sales receipts",
  disbursements: "Payments and purchases",
  receivables: "Open invoice balance",
  payables: "Open bill balance",
  count: "Document count",
  flagged: "Flagged documents",
  missing: "Missing receipts",
  amount: "Document face amount",
};
export const DIMENSIONS = {
  due: "Due date",
  month: "Month",
  week: "Week",
  day: "Day",
  entity: "Document type",
  vendor: "Vendor",
  customer: "Customer",
  project: "Linked project",
  aging: "Days past due",
  amountBand: "Document size",
};
export const CHARTS = {
  line: "Line",
  area: "Area",
  step: "Step",
  spark: "Sparkline",
  columns: "Grouped columns",
  stack: "Stacked columns",
  percent: "100% stacked columns",
  bars: "Horizontal bars",
  diverging: "Diverging bars",
  donut: "Donut",
  waterfall: "Waterfall",
  treemap: "Treemap",
  sankey: "Sankey",
  sunburst: "Sunburst",
  heatmap: "Heatmap",
  scatter: "Scatter",
  bubble: "Bubble",
  pareto: "Pareto",
  histogram: "Histogram",
  aging: "Aging",
  calendar: "Calendar heatmap",
  box: "Amount box plot",
  control: "Control chart",
  multiples: "Small multiples",
  variance: "Period variance bridge",
  network: "Document relationships",
  schedule: "Due-date timeline",
  gauge: "Completion gauge",
  bullet: "Target comparison",
  formula: "Calculated measure",
  table: "Data table",
};
export const OPERATIONS = {
  single: "First measure",
  difference: "First minus second",
  sum: "First plus second",
  ratio: "First as % of second",
};
export const SNAPSHOTS = {
  salesFunnel: "Sales & get paid funnel",
  bankAccounts: "Bank accounts",
  profitLoss: "Profit & loss",
  spending: "Expenses",
  position: "Cash position",
  movement: "Today’s movement",
  readiness: "Month-close progress",
  qualityMilestones: "Review milestones",
  performance: "Indexed margin",
  attention: "Requires attention",
  forecast: "Cash scenario",
};
export const PERIODS = {
  30: "Last 30 days",
  90: "Last 90 days",
  365: "Last 365 days",
  all: "All indexed dates",
};
export const chartDefaults = {
  source: "analytics",
  title: "Revenue and costs",
  chart: "columns",
  dimension: "month",
  first: "revenue",
  second: "costs",
  period: "global",
  entity: "global",
  currency: "global",
  operation: "single",
  target: 0,
  width: 2,
  height: 2,
};
const example = (title, chart, dimension, first, second = "", extra = {}) => ({
  ...chartDefaults,
  title,
  chart,
  dimension,
  first,
  second,
  ...extra,
});
export const CHART_RECIPES = {
  trends: example("Revenue and costs", "columns", "month", "revenue", "costs"),
  vendorConcentration: example("Vendor spend concentration", "treemap", "vendor", "costs"),
  aging: example("Receivables aging", "aging", "aging", "receivables", "", {
    period: "all",
    entity: "Invoice",
  }),
  payableAging: example("Payables aging", "aging", "aging", "payables", "", {
    period: "all",
    entity: "Bill",
  }),
  bridge: example("Net collections by month", "waterfall", "month", "collections", "disbursements", {
    operation: "difference",
  }),
  margin: example("Project margins", "diverging", "project", "margin"),
  quality: example("Receipt completeness", "heatmap", "month", "missing", "count"),
  distribution: example("Document size distribution", "histogram", "amountBand", "count"),
  risk: example("Vendor spend and review flags", "bubble", "vendor", "costs", "flagged"),
  activity: example("Document volume", "area", "week", "count"),
  mix: example("Revenue by customer", "pareto", "customer", "revenue"),
  calendar: example("Daily transaction activity", "calendar", "day", "count"),
  spread: example("Invoice amount distribution", "box", "month", "amount", "", { entity: "Invoice" }),
  volumeControl: example("Weekly posting variation", "control", "week", "count"),
  ratio: example("Indexed margin rate", "formula", "month", "margin", "revenue", { operation: "ratio" }),
};
export function snapshotWidget(source, title) {
  return { id: source, source, title, width: 1, height: 2 };
}
export function templateWidgets(template, pins, tabs) {
  const recipe = (key) => ({ ...CHART_RECIPES[key], id: key });
  const snap = (key) => snapshotWidget(key, SNAPSHOTS[key]);
  const pin = (id) => snapshotWidget(id, tabs.find((t) => t.id === id)?.label || id);
  if (template === "Receivables") return [recipe("aging"), recipe("mix"), pin("invoices"), pin("payments")];
  if (template === "Payables")
    return [recipe("payableAging"), recipe("vendorConcentration"), recipe("risk"), pin("expenses")];
  if (template === "Controller")
    return [snap("readiness"), snap("attention"), snap("qualityMilestones"), recipe("quality"), pin("reports"), pin("approvals")];
  if (template === "Project manager")
    return [recipe("margin"), recipe("trends"), recipe("vendorConcentration")];
  if (template === "Blank") return [];
  return [
    snap("bankAccounts"),
    snap("salesFunnel"),
    snap("profitLoss"),
    snap("spending"),
    snap("readiness"),
    recipe("bridge"),
    snap("attention"),
    snap("qualityMilestones"),
    ...pins.filter((id) => id !== "overview").map(pin),
  ];
}
