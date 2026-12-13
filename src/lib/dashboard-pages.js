// Shared, versioned page catalog. New pages must be registered before access is granted.
export const DASHBOARD_PAGES = [
  ['automations', 'Automations'], ['overview', 'Overview'], ['workflow', 'Work'], ['customers', 'Customers'],
  ['catalog', 'Catalog'], ['appointments-calendar', 'Calendar'], ['library', 'Library'],
  ['scheduling', 'Leads'],
  ['learning', 'Academy'], ['employee-profiles', 'People'], ['time', 'Timecard'], ['payroll', 'Payroll'], ['communications', 'Calls'],
  ['live-chat', 'Live Chat'], ['sales', 'Sales'], ['sales-scripts', 'Sales · Scripts'], ['changelog', 'Docs'], ['inventory', 'Inventory'],
  ['accounting', 'Accounting'], ['accounting-layout', 'Accounting · Publish shared layout'], ['invoices', 'Invoicing'], ['ai', 'USATII AI'], ['course-builder', 'Course Builder'],
  ['employees', 'Admin · Employees'], ['recruiting', 'Admin · Recruiting'],
  ['content', 'Admin · Content'], ['media', 'Admin · Media'], ['settings', 'Admin · Settings'],
].map(([id, label]) => ({ id, label }));
