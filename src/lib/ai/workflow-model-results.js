const boardReads = new Set(["read_workflow_v1_board", "read_workflow_installs"]);
const queryRead = "query_workflow_v1_items";
const maxResultLength = 60000;

function compactColumn({ id, label, type, stableKey, settings, access }) {
  return {
    id, label, type, stableKey, access,
    settings: Array.isArray(settings?.options)
      ? { options: settings.options.map(({ id, label, active }) => ({ id, label, active })) }
      : undefined,
  };
}

function compactItem({ id, name, state, groupId, parentItemId, revision, createdAt, updatedAt, values, source }, columns, valueLimit) {
  return {
    id, name, state, groupId, parentItemId, revision, createdAt, updatedAt, source,
    values: Object.fromEntries(columns.map(({ id }) => {
      const value = values?.[id] ?? null;
      return [id, JSON.stringify(value).length <= valueLimit ? value : { omitted: "Value exceeds the response limit. Request this field on the exact record or open the source link." }];
    })),
  };
}

export function formatWorkflowModelResult(call, result) {
  const name = call.function.name;
  if ((!boardReads.has(name) && name !== queryRead) || !Array.isArray(result?.columns)) return result;
  const args = JSON.parse(call.function.arguments || "{}");
  const { columns, items, board, groups, ...metadata } = result;
  const readable = columns.filter(column => !["deny", "redact"].includes(column.access?.readEffect));
  const selected = args.fieldIds ? readable.filter(column => args.fieldIds.includes(column.id)) : readable;
  const projected = {
    ...metadata,
    board: { id: board.id, name: board.name, workspaceId: board.workspaceId, revision: board.revision },
    groups: (groups || []).map(({ id, title, name }) => ({ id, title, name })),
    columns: (name === queryRead ? selected : readable).map(compactColumn),
    items: (items || []).map(item => compactItem(item, selected, args.itemId && selected.length === 1 ? 30000 : 1600)),
  };
  if (JSON.stringify(projected).length <= maxResultLength) return projected;
  return {
    board: projected.board,
    columns: projected.columns,
    source: projected.source,
    complete: false,
    items: [],
    retrievalInstruction: args.itemId ? "Record omitted due to size. Read this item again with only one field ID." : "Record page omitted due to size. To recover all matches, call query_workflow_v1_items with fieldIds for the needed fields and a smaller limit. Start from the same cursor used for this page, never skip it.",
  };
}

export function recoverLargeWorkflowResults(messages) {
  const calls = new Map();
  return messages.map(message => {
    for (const call of message.tool_calls || []) calls.set(call.id, call);
    if (message.role !== "tool" || message.content.length <= maxResultLength) return message;
    const call = calls.get(message.tool_call_id);
    if (!call || (!boardReads.has(call.function.name) && call.function.name !== queryRead)) return message;
    return { ...message, content: JSON.stringify(formatWorkflowModelResult(call, JSON.parse(message.content))) };
  });
}
