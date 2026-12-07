import { booksWorkspaces } from "./qbo/books-workspaces.js";
import { accountingPages } from "./qbo/accounting-pages.js";
const destinations = {
  inventory: [
    ["inventoryView","projects","Projects → Choose project"],
    ["inventoryView","overview","Overview"],
    ["inventoryView","activity","Activity history"],
  ],
  bidops: [
    ["bidView","attention","Inbox → Needs decision"],
    ["bidView","opportunities","Inbox → Active opportunities"],
    ["bidView","all","Inbox → All messages"],
  ],
  library: [["libraryView","signatures","Saved signatures"]],
  "catalog": [
    ["catalogView","supplier-upload","Integrations → Upload price list","supplier spreadsheet CSV Excel import"],
    ["catalogView","supplier-api","Integrations → Connect by API","supplier key sync product catalog"],
    ["settingsSection", "Estimator behavior", "Estimate settings \u2192 Estimator behavior", ""],
    ["settingsSection", "Pricing visibility", "Estimate settings \u2192 Pricing visibility", ""],
    ["settingsSection", "Markup and discounts", "Estimate settings \u2192 Markup and discounts", "multiplier percentage pricing"],
    ["settingsSection", "Sales tax", "Estimate settings \u2192 Sales tax", ""],
    ["settingsSection", "Measurements", "Estimate settings \u2192 Measurements", ""],
    ["settingsSection", "Product documents", "Estimate settings \u2192 Product documents", ""],
    ["settingsSection", "Financing and payment schedules", "Estimate settings \u2192 Financing and payment schedules", ""],
    ["settingsSection", "Price presentation", "Estimate settings \u2192 Price presentation", ""],
    ["settingsSection", "Commission", "Estimate settings \u2192 Commission", ""],
    ["settingsSection", "Monthly activity", "Estimate settings \u2192 Monthly activity", ""],

    ["catalogView", "products", "Products", "estimates product SKU pricing materials"],
    ["catalogView", "presets", "Products → Estimate presets", "reusable scopes templates"],
    ["catalogView", "integrations", "Integrations", "estimates estimator supplier retailer connections price lists uploads API ABC Supply BCI Home Depot Lowes Marble Palace"],
    ["catalogView", "add-supplier", "Integrations → Add supplier", "estimates add integration connect vendor supplier catalog"],
  ],
  "accounting": [
    ...booksWorkspaces.flatMap(group => group.pages.map(([id,label]) => ["accountingView",id,group.name+" → "+label])),
    ...accountingPages.map(page => ["accountingView", page.id, "QuickBooks Accounting → " + page.label]),
    ["accountingView", "overview", "Review and reporting → Overview", "overview"],
    ["accountingView", "connection", "Accounting setup → Connection", "connection"],
    ["accountingView", "transactions", "Review and reporting → Transactions", "transactions"],
    ["accountingView", "exceptions", "Review and reporting → Exceptions", "exceptions"],
    ["accountingView", "suspicious", "Review and reporting → Suspicious", "suspicious"],
    ["accountingView", "missingData", "Review and reporting → Missing Data", "missingData"],
    ["accountingView", "reports", "Review and reporting → Reports", "reports"],
    ["accountingView", "assistant", "Accounting setup → Assistant", "assistant"],
    ["accountingView", "approvals", "Review and reporting → Approvals", "approvals"],
    ["accountingView", "reviewQueue", "Review and reporting → Review queue", "reviewQueue"],
    ["accountingView", "customers", "Receivables → Customers", "customers"],
    ["accountingView", "classes", "Accounting setup → Classes", "classes"],
    ["accountingView", "items", "Accounting setup → Items", "items"],
    ["accountingView", "employees", "Accounting setup → Employees", "employees"],
    ["accountingView", "tax", "Accounting setup → Tax", "tax"],
    ["accountingView", "references", "Accounting setup → References", "references"],
    ["accountingView", "vendors", "Payables and banking → Vendors", "vendors"],
    ["accountingView", "bills", "Payables and banking → Bills", "bills"],
    ["accountingView", "invoices", "Receivables → Invoices", "invoices"],
    ["accountingView", "expenses", "Payables and banking → Expenses", "expenses"],
    ["accountingView", "estimates", "Receivables → Estimates", "estimates"],
    ["accountingView", "purchaseOrders", "Payables and banking → POs", "purchaseOrders"],
    ["accountingView", "payments", "Receivables → Payments", "payments"],
    ["accountingView", "creditsRefunds", "Receivables → Credits", "creditsRefunds"],
    ["accountingView", "journalEntries", "Accounting setup → Journals", "journalEntries"],
    ["accountingView", "timeLabor", "Review and reporting → Time", "timeLabor"],
    ["accountingView", "budgets", "Review and reporting → Budgets", "budgets"],
    ["accountingView", "projects", "Review and reporting → Projects", "projects"],
    ["accountingView", "monthClose", "Review and reporting → Month Close", "monthClose"],
    ["accountingView", "handoff", "Review and reporting → Handoff", "handoff"],
    ["accountingView", "settings", "Accounting setup → Settings", "settings"],
  ],
  "sales": [
    ["salesView", "recordings", "Recordings"],
    ["salesView", "leaderboard", "Recordings → Leaderboard"],
    ["salesView", "playlists", "Recordings → Playlists"],
    ["salesView", "scripts", "Scripts"],
    ["salesView", "scorecards", "Scorecards"],
    ["salesView", "analytics", "Analytics"],
    ["salesView", "comments", "Comments"],
    ["salesView", "follow-ups", "Follow-ups"],
    ["salesAnalytics", "rep-activity", "Analytics → Rep Activity"],
    ["salesAnalytics", "rep-deep-dive", "Analytics → Rep Deep Dive"],
    ["salesAnalytics", "coach-activity", "Analytics → Coach Activity"],
    ["salesAnalytics", "coach-deep-dive", "Analytics → Coach Deep Dive"],
    ["salesAnalytics", "crm-insights", "Analytics → CRM Insights"],
  ],
  "automations": [
    ["automationView", "Workflows", "Workflows"],
    ["automationView", "Connections", "Connections"],
    ["automationView", "Connectors", "Connectors"],
    ["automationView", "Runs", "Runs"],
    ["automationView", "Imports", "Imports"],
  ],
  "installers": [
    ["installerView", "schedule", "Schedule"],
    ["installerView", "people", "People"],
    ["installerView", "time", "Time & GPS"],
    ["installerView", "settings", "Settings"],
  ],
  "time": [
    ["timeView","team","Employees"],
    ["employeeView","shifts","Employees → Timecard"],
    ["employeeView","analytics","Employees → Analytics"],
    ["employeeView","payout","Employees → Pay Out"],
    ["employeeView","pay","Employees → Pay settings"],
    ["employeeView","audit","Employees → Audit history"],
    ["timeView", "calendar", "Calendar"],
    ["timeView", "payroll", "Payroll"],
    ["timeView", "reimbursements", "Reimbursements", "receipts expenses"],
    ["timeView", "approvals", "Approvals"],
    ["timeView", "mine", "My timecard"],
    ["timeView", "requests", "My edit requests", "missing shift correction"],
  ],
  "measure": [
    ["measureView", "plan", "Measurement studio → 2D plan"],
    ["measureView", "overlay", "Measurement studio → Source overlay"],
    ["measureView", "elevation", "Measurement studio → Elevations"],
    ["measureView", "roof", "Measurement studio → Roof plan"],
    ["measureView", "model", "Measurement studio → 3D model"],
    ["measureView", "design", "Measurement studio → Materials & design"],
    ["measureView", "photos", "Measurement studio → Photos & renders"],
    ["measureView", "data", "Measurement studio → Measurements"],
    ["measureView", "review", "Measurement studio → Quality review"],
    ["measureView", "takeoff", "Measurement studio → Production takeoff"],
    ["measureView", "notes", "Measurement studio → Review markup"],
    ["measureView", "compare", "Measurement studio → Compare versions"],
    ["measureView", "history", "Measurement studio → Version history"],
    ["measureView", "activity", "Measurement studio → Activity"],
  ],
  "customers": [
    ["customerSection", "Appointments", "Appointments"],
    ["customerSection", "Installers", "Installers"],
    ["customerSection", "Tools", "Tools"],
    ["customerSection", "Photos", "Photos"],
    ["customerSection", "Documents", "Documents"],
    ["customerSection", "Measurements", "Measurements"],
    ["customerSection", "Notes", "Notes"],
    ["customerSection", "History", "History"],
    ["customerSection", "Presentations", "Company information → Presentations"],
    ["customerSection", "Estimates", "Company information → Estimates"],
    ["customerSection", "Invoices", "Company information → Invoices"],
    ["customerSection", "Proposal", "Proposals and agreements → Proposal"],
    ["customerSection", "Agreement", "Proposals and agreements → Agreement"],
    ["customerSection", "Inspection", "Proposals and agreements → Inspection"],
    ["customerSection", "Signatures", "Proposals and agreements → Signatures"],
    ["customerSection", "COC", "Proposals and agreements → COC"],
    ["customerSection", "Information", "Information"],
  ],
  "changelog": [
    ["docsView", "guides", "Guides"],
    ["docsView", "progress", "Progress"],
    ["docsView", "leaderboard", "Leaderboard"],
    ["docsView", "changelog", "Changelog"],
  ],
  "communications": [
    ["communicationsView", "threads", "Threads"],
    ["communicationsView", "contacts", "Contacts"],
    ["communicationsView", "activity", "Activity"],
    ["communicationsView", "analytics", "Analytics"],
    ["communicationsView", "settings", "Settings"],
  ],
  "ai": [
    ["aiMode","assistant","Chats → Assistant"],
    ["aiMode","bid","Chats → Bidding Assistance","procurement submissions"],
    ["aiMode", "sales_expert", "Sales Expert", "photo analysis estimate"],
  ],
};

export function requestedView(tab, key) {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  const value = params.get(key);
  return params.get("tab") === tab && destinations[tab]?.some(([param,id]) => param === key && id === value) ? value : null;
}

export function nestedFeatures(tabs, capabilities = {}) {
  return tabs.flatMap(tab => (destinations[tab.id] || []).flatMap(([key,value,path,keywords = ""]) => {
    if (tab.id === "customers" && value === "Invoices" && capabilities.pages &&
        !(capabilities.pages.invoices?.view ?? capabilities.pages.accounting?.view)) return [];
    if ((["add-supplier","supplier-upload","supplier-api"].includes(value) || key === "settingsSection") && capabilities.pages && !capabilities.canManageCatalog) return [];
    if (tab.id === "time" && capabilities.pages) {
      if ((value === "team" || key === "employeeView") && !(capabilities.isAdmin || capabilities.canPayOut)) return [];
      if (value === "payout" && !(capabilities.canPayOut || capabilities.pages.time?.write)) return [];
      if (value === "pay" && !capabilities.pages.payroll?.write) return [];
      if (value === "reimbursements" && !capabilities.pages.accounting?.view) return [];
      if (value === "payroll" && !capabilities.pages.payroll?.write) return [];
      if (value === "calendar" && !capabilities.pages.time?.write) return [];
      if (value === "approvals" && !(capabilities.isAdmin && capabilities.pages.time?.write)) return [];
    }
    const parts = path.split(" → ");
    const params = new URLSearchParams({tab:tab.id});
    if (key === "employeeView") params.set("timeView","team");
    if (key === "salesAnalytics") params.set("salesView","analytics");
    if (key === "settingsSection") params.set("estimateSettings","1");
    params.set(key,value);
    const label = tab.id === "customers" && ["Estimates","Measurements","Appointments"].includes(value)
      ? `Customer ${value}` : parts.at(-1);
    return [{id:`${tab.id}-${key}-${value}`,label,description:[tab.label,...parts].join(" → "),
      keywords:[keywords,value],type:"internal-link",href:`/dashboard?${params}`}];
  }));
}

const normalize = value => String(value || "").toLowerCase().normalize("NFKD")
  .replace(/[\u0300-\u036f’']/g,"").replace(/[^a-z0-9]+/g," ").trim();

export function searchFeatures(features, query) {
  const needle = normalize(query);
  if (!needle) return features;
  const terms = needle.split(" ");
  return features.map(feature => {
    const label = normalize(feature.label);
    const path = normalize(feature.description);
    const text = [label,path,normalize(feature.keywords?.join(" "))].join(" ");
    const score = terms.every(term => text.includes(term))
      ? 1 + (label === needle ? 100 : 0) + (path === needle ? 90 : 0) +
        (label.includes(needle) ? 40 : 0) + terms.filter(term=>label.includes(term)).length * 5 +
        terms.filter(term=>path.includes(term)).length : 0;
    return {feature,score};
  }).filter(hit=>hit.score).sort((a,b)=>b.score-a.score).map(hit=>hit.feature);
}
