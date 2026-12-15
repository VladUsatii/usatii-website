// Null means unregistered, never public. Shared staff utilities use the explicit @staff resource.
const dashboard = { guides:'changelog', records:'workflow', 'direct-hires': 'recruiting', files: '@staff',
  automations: 'automations', sales: 'sales', payroll: 'payroll', playground: '@staff',
  accounting: 'accounting', 'app-leads': 'scheduling', appointments: 'scheduling', bidops: 'bidops', permits: 'permits',
  calendar: 'appointments-calendar', catalog: 'catalog', communications: 'communications', customers: 'customers', installers: 'installers',
  'employee-profiles': 'employee-profiles', 'estimate-settings': 'catalog', inquiries: 'overview',
  inventory: 'inventory', learning: 'learning', library: 'library', 'live-chat': 'live-chat', time: 'time',
  measurements: 'measure', workflow: 'workflow', 'access-requests': '@staff',
  'profile-photo': '@staff', 'team-members': 'employee-profiles', collaboration: '@staff', relationships: '@staff', 'tab-notifications': '@staff',
};
const admin = { employees: 'employees', applications: 'recruiting', appointments: 'scheduling',
  lms: 'course-builder', media: 'media', 'quote-requests': 'overview', 'access-requests': 'settings', 'reentry-requests': 'settings', 'page-access': 'settings' };
export function pageForApiPath(path) {
  const parts = path.split('/').filter(Boolean);
  if (parts[1] === 'dashboard' && parts[2] === 'accounting' && parts[3] === 'invoices') return 'invoices';
  if (parts[1] === 'work-flow' && parts[2] === 'v1') return 'workflow';
  if (parts[1] === 'dashboard') return dashboard[parts[2]] || null;
  if (parts[1] === 'admin') return admin[parts[2]] || null;
  if (parts[1] === 'ai') return parts[2] === 'bids' ? 'bidops' : 'ai';
  if (parts[1] === 'qbo') return 'accounting';
  if (parts[1] === 'google-calendar') return 'appointments-calendar';
  if (parts[1] === 'mobile' && parts[2] === 'v1') {
    return ({ ...dashboard, jobs: 'inventory', tasks: 'workflow', softphone: 'communications', ai: 'ai', dashboard: 'overview', home: 'overview' })[parts[3]] || null;
  }
  return null;
}
export function pageForDocumentPath(path, search = new URLSearchParams()) {
  if (path === '/dashboard') return search.get('tab') || 'overview';
  if (path.startsWith('/dashboard/')) return ({ inventory: 'inventory', 'customer-pdf': 'customers', learning: 'learning' })[path.split('/')[2]] || null;
  if (path === '/admin') return 'employees';
  if (path.startsWith('/admin/')) return ({ access: 'settings', settings: 'settings', learning: 'course-builder', recruiting: 'recruiting', media: 'media', content: 'content' })[path.split('/')[2]] || null;
  return null;
}
export function actionForRequest(method, path) {
  // Agreement research reads evidence and returns a transient review.
  if (method === 'POST' && /^\/api\/dashboard\/library\/files\/[^/]+\/research\/?$/.test(path)) return 'view';
  if (/\/(provider\/softphone|softphone\/config)(\/|$)/.test(path)) return 'write';
  // OAuth start/callback and generated exports can persist data even though they use GET.
  if (/\/dashboard\/automations\/oauth\/callback(?:\/|$)/.test(path)) return 'write';
  if (/\/qbo\/connect\/(start|callback|refresh|revoke)(\/|$)/.test(path) || /\/measurements\/[^/]+\/exports(\/|$)/.test(path)) return 'write';
  return ['GET', 'HEAD', 'OPTIONS'].includes(method) ? 'view' : 'write';
}

export function additionalPageRequirements(path) {
  const requirements = [];
  if (/\/customers\/[^/]+\/entries\/[^/]+\/invoice$/.test(path)) requirements.push(["invoices", "write"]);
  if (/\/measurements\/[^/]+\/permit(?:\/|$)/.test(path)) requirements.push(["customers", "view"]);
  if (path.startsWith("/api/ai/installer-review")) requirements.push(["installers", "view"]);
  if (path === "/api/dashboard/live-chat/convert") requirements.push(["customers", "write"]);
  if (/\/customers\/[^/]+\/library(?:\/|$)/.test(path)) requirements.push(['library', 'view']);
  if (/\/customers\/[^/]+\/measurements(?:\/|$)/.test(path)) requirements.push(['measure', 'view']);
  if (/\/customers\/appointments\/calendar(?:\/|$)/.test(path)) requirements.push(['appointments-calendar', 'view']);
  return requirements;
}
