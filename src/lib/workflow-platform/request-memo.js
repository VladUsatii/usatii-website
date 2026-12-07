import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';
import { currentDashboardAcl } from '@/lib/dashboard-acl-context';

const requests = new WeakMap();
const workerScopes = new AsyncLocalStorage();

export function withWorkFlowRequestMemo(read) {
  return workerScopes.run({}, read);
}

// HTTP ACL objects and explicit worker scopes live for one request or job.
// Never share permission results between jobs, users, organizations, or boards.
export function memoWorkFlowRequest(key, read) {
  const request = currentDashboardAcl() || workerScopes.getStore();
  if (!request) return read();
  let cache = requests.get(request);
  if (!cache) { cache = new Map(); requests.set(request, cache); }
  if (!cache.has(key)) cache.set(key, Promise.resolve().then(read));
  return cache.get(key);
}
