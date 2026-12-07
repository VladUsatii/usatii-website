const paginatedTools = new Set(["query_workflow_v1_items", "read_monday_board"]);

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}

function parse(value) {
  try { return JSON.parse(value); } catch { return null; }
}

export function runPaginationState(messages, archivedMessages = []) {
  const current = messages.slice(Math.max(0, messages.findLastIndex(message => message.role === "user")));
  const requests = new Map();
  const receipts = new Map();
  const chains = new Map();
  const continuations = new Map();
  const readPages = new Map();
  const pageKey = (name, args) => JSON.stringify([name, canonical(args)]);
  const cursorKey = (name, boardId, cursor, args) => JSON.stringify([
    name, boardId, cursor, name === "query_workflow_v1_items"
      ? canonical([args?.query || {}, args?.topLevelOnly === true]) : null,
  ]);

  for (const message of [...archivedMessages, ...current]) {
    for (const call of message.tool_calls || []) {
      const name = call.function?.name;
      if (paginatedTools.has(name)) requests.set(call.id, { name, args: parse(call.function.arguments || "{}") });
    }
    if (message.role !== "tool" || receipts.has(message.tool_call_id)) continue;
    const request = requests.get(message.tool_call_id);
    const result = parse(message.content);
    if (!result || result.error || result.matchCount != null) continue;
    const name = request?.name || (result.source === "work_flow" ? "query_workflow_v1_items" : null);
    if (!name || (name === "query_workflow_v1_items" && (!result.queryHash || result.pageInfo?.hasNextPage == null))
      || (name === "read_monday_board" && (result.source !== "monday_live" || !Array.isArray(result.items)))) continue;
    const boardId = result.board?.id || result.boardId;
    if (!boardId) continue;
    const args = request?.args;
    const inputCursor = args?.cursor;
    const nextCursor = name === "read_monday_board" ? result.cursor : result.pageInfo.endCursor;
    const hasNext = name === "read_monday_board" ? Boolean(nextCursor) : result.pageInfo.hasNextPage;
    const chainKey = name === "query_workflow_v1_items"
      ? JSON.stringify([name, boardId, result.queryHash, result.topLevelOnly === true])
      : continuations.get(cursorKey(name, boardId, inputCursor)) || message.tool_call_id;
    const blocked = Boolean(nextCursor && (nextCursor === inputCursor
      || readPages.has(cursorKey(name, boardId, nextCursor, args))));
    receipts.set(message.tool_call_id, result);
    if (args) {
      readPages.set(pageKey(name, args), { result, receiptId: message.tool_call_id });
      if (inputCursor) readPages.set(cursorKey(name, boardId, inputCursor, args), { result, receiptId: message.tool_call_id });
    }
    if (nextCursor) continuations.set(cursorKey(name, boardId, nextCursor), chainKey);

    // A late duplicate of an earlier page cannot reopen an exhausted chain.
    if (chains.get(chainKey)?.complete || chains.get(chainKey)?.blocked) continue;
    const complete = !hasNext;
    chains.set(chainKey, {
      complete, blocked, boardId, name, nextCursor, query: result.query, topLevelOnly: result.topLevelOnly,
      fieldIds: args?.fieldIds, receiptId: message.tool_call_id,
    });
  }

  return {
    pending: [...chains.values()].filter(chain => !chain.complete && !chain.blocked),
    blocked: [...chains.values()].filter(chain => chain.blocked),
    finished: [...chains.values()].filter(chain => chain.complete),
    readPage(name, args) {
      return readPages.get(pageKey(name, args)) || (args.cursor ? readPages.get(cursorKey(name, args.boardId, args.cursor, args)) : undefined);
    },
  };
}

export function paginationInstruction(state) {
  if (!state.pending.length && !state.finished.length && !state.blocked.length) return "";
  const finished = state.finished.map(({ name, boardId, receiptId }) => ({ name, boardId, receiptId }));
  const outstanding = state.pending.map(({ name, boardId, nextCursor, query, topLevelOnly, fieldIds }) => ({
    name, boardId, cursor: nextCursor, query, topLevelOnly, fieldIds,
  }));
  return `Verified pagination state for this request. Completed queries have no next page. Do not restart them or reuse a cursor to get more rows. Use the saved results to answer when they cover the request. Complete: ${JSON.stringify(finished)}. Pages remaining: ${JSON.stringify(outstanding)}. Repeated cursors from the service: ${JSON.stringify(state.blocked.map(({ name, boardId }) => ({ name, boardId })))}. For a service that repeated a cursor, report the retrieved records as partial.`;
}
