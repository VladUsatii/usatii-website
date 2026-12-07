import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

const importScope = new AsyncLocalStorage();
export const mirrorReadPermissions = new Set(["board.read", "view.read", "item.read"]);

export function withMondayImportAuthority(organizationId, sourceBoardId, run) {
  return importScope.run({ organizationId, sourceBoardId: String(sourceBoardId) }, run);
}

export function mondayImportSource(organizationId) {
  const scope = importScope.getStore();
  return scope?.organizationId === organizationId ? scope.sourceBoardId : null;
}
