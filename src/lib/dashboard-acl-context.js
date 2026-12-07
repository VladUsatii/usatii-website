import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';
const context = new AsyncLocalStorage();
export const currentDashboardAcl = () => context.getStore() || null;
export const runWithDashboardAcl = (acl, callback) => context.run(acl, callback);
