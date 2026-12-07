const operators = ["any_of", "not_any_of", "is_empty", "is_not_empty", "greater_than", "greater_than_or_equals", "lower_than", "lower_than_or_equal", "between", "contains_text", "not_contains_text", "starts_with", "ends_with"];
export const mondayQueryProperties = {
  boardId: { type: "string" }, includeItems: { type: "boolean" }, cursor: { type: "string" },
  limit: { type: "integer", minimum: 1, maximum: 100 },
  fieldIds: { type: "array", items: { type: "string" }, maxItems: 20 },
  filters: { type: "array", minItems: 1, maxItems: 10, items: { type: "object", properties: {
    columnId: { type: "string" }, values: { type: "array", minItems: 1, maxItems: 25, items: { type: ["string", "null"] } },
  }, required: ["columnId", "values"], additionalProperties: false } },
  rules: { type: "array", minItems: 1, maxItems: 10, items: { type: "object", properties: {
    columnId: { type: "string" }, operator: { type: "string", enum: operators },
    values: { type: "array", maxItems: 25, items: { type: ["string", "number"] }, description: "Provider comparison values: status numeric label indexes from settings_str.labels, date strings, numbers, or text. Empty array for is_empty/is_not_empty." },
  }, required: ["columnId", "operator", "values"], additionalProperties: false } },
  filtersOperator: { type: "string", enum: ["and", "or"] },
  orderBy: { type: "array", minItems: 1, maxItems: 5, items: { type: "object", properties: {
    columnId: { type: "string" }, direction: { type: "string", enum: ["asc", "desc"] },
  }, required: ["columnId", "direction"], additionalProperties: false } },
};

// Pure query builder shared by the registered tool and the live regression harness.
// All user/model values are GraphQL variables, never query fragments.
export function buildMondayReadQuery(args) {
  const boardId = String(args.boardId || "").trim();
  if (!/^\d{1,30}$/.test(boardId)) throw new Error("Use a Monday board ID returned by board discovery.");
  const cursor = String(args.cursor || "").trim();
  if (cursor.length > 2000) throw new Error("Monday cursor is too long.");
  if (cursor && (args.filters || args.rules || args.orderBy || args.filtersOperator)) throw new Error("Pass the cursor without filters, rules or sorting to continue the same Monday query.");
  if (args.filters && (args.rules || args.orderBy || args.filtersOperator)) throw new Error("Use rules instead of exact filters when combining conditions or sorting.");
  const includeItems = args.includeItems !== false;
  if (!includeItems && (cursor || args.filters || args.rules || args.orderBy)) throw new Error("Item queries require includeItems=true.");
  const limit = Math.max(1, Math.min(100, Math.floor(Number(args.limit) || 25)));
  const fieldIds = args.fieldIds?.length ? args.fieldIds : undefined;
  const fieldDefinition = fieldIds ? ", $fieldIds: [String!]" : "";
  const fields = `id name state url created_at updated_at group { id title } column_values${fieldIds ? "(ids: $fieldIds)" : ""} { id text type value }`;
  const variables = { limit, ...(fieldIds ? { fieldIds } : {}) };
  if (cursor) return { includeItems, pageOnly: true, variables: { ...variables, cursor }, query: `query AssistantMondayNextPage($cursor: String!, $limit: Int!${fieldDefinition}) {
    next_items_page(cursor: $cursor, limit: $limit) { cursor items { ${fields} } }
  }` };
  if (args.filters) return { includeItems, pageOnly: true, variables: { ...variables, boardId, columns: args.filters.map(({ columnId, values }) => ({ column_id: columnId, column_values: values })) }, query: `query AssistantMondayFilteredItems($boardId: ID!, $limit: Int!, $columns: [ItemsPageByColumnValuesQuery!]${fieldDefinition}) {
    items_page_by_column_values(board_id: $boardId, limit: $limit, columns: $columns) { cursor items { ${fields} } }
  }` };
  if (args.rules || args.orderBy) {
    const rules = args.rules?.map(({ columnId, operator, values }) => {
      if (!operators.includes(operator) || !Array.isArray(values)) throw new Error("Use a supported Monday operator and comparison array.");
      return { column_id: columnId, operator, compare_value: values };
    });
    return { includeItems, pageOnly: true, variables: { ...variables, boardIds: [boardId], queryParams: {
      ...(rules ? { rules, operator: args.filtersOperator || "and" } : {}),
      ...(args.orderBy ? { order_by: args.orderBy.map(({ columnId, direction }) => ({ column_id: columnId, direction })) } : {}),
    } }, query: `query AssistantMondayQuery($boardIds: [ID!], $limit: Int!, $queryParams: ItemsQuery${fieldDefinition}) {
      boards(ids: $boardIds) { items_page(limit: $limit, query_params: $queryParams) { cursor items { ${fields} } } }
    }` };
  }
  return { includeItems, pageOnly: false, variables: { boardIds: [boardId], ...(includeItems ? variables : {}) }, query: `query AssistantMondayBoard($boardIds: [ID!]${includeItems ? `, $limit: Int!${fieldDefinition}` : ""}) {
    boards(ids: $boardIds) { id name url description columns { id title type settings_str }
      ${includeItems ? `items_page(limit: $limit) { cursor items { ${fields} } }` : ""}
    }
  }` };
}

// A completed filtered read can go directly to the existing evidence reviewer.
// The reviewer may continue discovery; this is not a claim that the task is done.
export function canReviewMondayRead({ name, args, result, pendingCalls = [] }) {
  return name === "read_monday_board" && pendingCalls.length === 0
    && result?.source === "monday_live" && result.complete === true
    && Array.isArray(result.items) && Boolean(args.filters || args.rules || args.cursor);
}
