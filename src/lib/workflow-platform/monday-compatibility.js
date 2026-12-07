import { getWorkFlowDomainAdapter, listWorkFlowDomainAdapterContracts } from "@/lib/workflow-platform/domain-adapters";
import { getWorkFlowFieldDefinition } from "@/lib/workflow-platform/field-registry";

const mapping = {
  name: ["name", "item_name"], text: ["text", "text"], long_text: ["long_text", "long_text"],
  status: ["status", "status"], color: ["status", "status"], dropdown: ["multi_select", "dropdown"],
  people: ["assignee_refs", "people"], person: ["person_refs", "people"], team: ["team_refs", "team"],
  date: ["date", "date"], timeline: ["timeline", "timeline"], time_tracking: ["time_tracking", "time_tracking"],
  hour: ["time_of_day", "hour"], week: ["week", "week"], world_clock: ["timezone", "world_clock"],
  numbers: ["decimal", "numbers"], numeric: ["decimal", "numbers"], rating: ["rating", "rating"],
  checkbox: ["boolean", "checkbox"], email: ["email", "email"], phone: ["phone", "phone"], link: ["url", "link"],
  location: ["location", "location"], country: ["country", "country"], color_picker: ["color", "color_picker"],
  tags: ["tag_refs", "tags"], dependency: ["dependency_refs", "dependency"], board_relation: ["board_item_refs", "connect_boards"],
  connect_boards: ["board_item_refs", "connect_boards"], file: ["asset_refs", "files"], files: ["asset_refs", "files"],
  doc: ["document_ref", "monday_doc"], monday_doc: ["document_ref", "monday_doc"], direct_doc: ["document_ref", "monday_doc"],
  formula: ["formula_result", "formula"], mirror: ["json_readonly", "mirror"], progress: ["percent", "progress_tracking"],
  progress_tracking: ["percent", "progress_tracking"], vote: ["vote", "vote"], button: ["button", "button"],
  item_id: ["auto_number", "item_id"], creation_log: ["created_at", "creation_log"], last_updated: ["updated_at", "last_updated"],
  auto_number: ["auto_number", "auto_number"], subitems: ["board_item_refs", "subitems"], subtasks: ["board_item_refs", "subitems"],
};

const CONNECTION_TYPES = new Set(["board_relation", "connect_boards"]);

function normalizeConnectionTarget(target) {
  if (!target || typeof target !== "object" || Array.isArray(target)) return null;
  if (target.kind === "preserve") return { kind: "preserve", label: "Preserved Monday references" };
  if (target.kind === "work_flow_board") return { kind: "work_flow_board", boardId: String(target.boardId || "select-during-import"), label: "Work Flow boards" };
  if (target.kind !== "domain") return null;
  const domainType = String(target.domainType || "").trim();
  const adapter = getWorkFlowDomainAdapter(domainType);
  if (!adapter) return null;
  const displayField = String(target.displayField || adapter.identityField || "id").trim();
  return { kind: "domain", domainType, displayField, label: adapter.label, ...(target.itemMappings ? { itemMappings: target.itemMappings } : {}) };
}

function parsed(value) {
  if (!value) return {};
  if (typeof value === "object") return value;
  try { return JSON.parse(value); } catch { return {}; }
}

function mondayIdentityKind(entry, columnType) {
  const raw = String(entry?.kind || entry?.type || columnType || "person").toLowerCase();
  return raw.includes("team") ? "team" : "person";
}

export function discoverMondayIdentityCandidates(board = {}) {
  const identityColumns = new Map((board.columns || []).filter((column) => ["people", "person", "team"].includes(String(column.type || "").toLowerCase())).map((column) => [String(column.id), String(column.type).toLowerCase()]));
  const candidates = new Map();
  const addBoardIdentity = (entry, kind) => {
    const sourceId = String(entry?.id || "").trim();
    if (!sourceId) return;
    const key = `${kind}:${sourceId}`;
    if (!candidates.has(key)) candidates.set(key, { key, sourceId, kind, label: String(entry?.name || entry?.label || sourceId), email: entry?.email || null, sourceColumnIds: [] });
  };
  for (const entry of board.owners || []) addBoardIdentity(entry, "person");
  for (const entry of board.subscribers || []) addBoardIdentity(entry, "person");
  for (const entry of board.teamOwners || board.team_owners || []) addBoardIdentity(entry, "team");
  for (const entry of board.teamSubscribers || board.team_subscribers || []) addBoardIdentity(entry, "team");
  const visit = (item) => {
    for (const value of item?.column_values || []) {
      const columnType = identityColumns.get(String(value.id));
      if (!columnType) continue;
      const raw = parsed(value.value);
      for (const entry of raw.personsAndTeams || raw.persons_and_teams || []) {
        const sourceId = String(entry?.id || "").trim();
        if (!sourceId) continue;
        const kind = mondayIdentityKind(entry, columnType);
        const key = `${kind}:${sourceId}`;
        if (!candidates.has(key)) candidates.set(key, { key, sourceId, kind, label: String(entry?.name || entry?.label || sourceId), sourceColumnIds: [] });
        const candidate = candidates.get(key);
        if (!candidate.sourceColumnIds.includes(String(value.id))) candidate.sourceColumnIds.push(String(value.id));
      }
    }
    for (const subitem of item?.subitems || []) visit(subitem);
  };
  for (const item of board.items || []) visit(item);
  return [...candidates.values()];
}

function mondayOptionSettings(mondayType, settings) {
  if (mondayType === "status" || mondayType === "color") {
    const labels = settings.labels && typeof settings.labels === "object" ? settings.labels : {};
    const colors = settings.labels_colors && typeof settings.labels_colors === "object" ? settings.labels_colors : {};
    const options = Object.entries(labels).map(([id, label]) => ({ id: String(id), label: String(label || id), color: colors[id]?.color || "#579bfc", completion: /done|complete|finished/i.test(String(label || "")) }));
    return options.length ? { options } : {};
  }
  if (mondayType === "dropdown") {
    const labels = Array.isArray(settings.labels) ? settings.labels : [];
    const options = labels.map((entry, index) => ({ id: String(entry?.id ?? index), label: String(entry?.name || entry?.label || entry?.id || index) }));
    return options.length ? { options } : {};
  }
  return {};
}

export const MONDAY_COLUMN_TYPE_MAP = Object.freeze(Object.fromEntries(Object.entries(mapping).map(([key, [workFlowType, semantic]]) => [key, Object.freeze({ workFlowType, semantic })])));

export function mapMondayColumnDefinition(column = {}, { connectionMappings = {}, automationMappings = {} } = {}) {
  const mondayType = String(column.type || "").trim().toLowerCase(); const mapped = MONDAY_COLUMN_TYPE_MAP[mondayType] || { workFlowType: "json_readonly", semantic: "preserved_monday_value" };
  const settings = typeof column.settings === "object" && column.settings ? column.settings : {};
  const preservedFallback = !MONDAY_COLUMN_TYPE_MAP[mondayType];
  const columnId = String(column.id || "");
  const connectionTarget = normalizeConnectionTarget(connectionMappings[columnId]);
  const requiresConnectionMapping = CONNECTION_TYPES.has(mondayType) && (!connectionTarget || (connectionTarget.kind === "work_flow_board" && connectionTarget.boardId === "select-during-import"));
  const mappedAutomationId = mondayType === "button" ? String(automationMappings[columnId] || "").trim() : "";
  const workFlowType = CONNECTION_TYPES.has(mondayType) ? (["work_flow_board", "preserve"].includes(connectionTarget?.kind) ? "board_item_refs" : "domain_refs") : mapped.workFlowType;
  return {
    supported: true,
    columnId,
    title: String(column.title || column.id || "Untitled"),
    mondayType,
    semantic: mapped.semantic,
    migrationStatus: requiresConnectionMapping ? "requires_connection_mapping" : "ready",
    ...(preservedFallback ? { preservationFallback: true, reason: "UNKNOWN_MONDAY_COLUMN_PRESERVED_READ_ONLY" } : {}),
    connectionTarget,
    workFlow: {
      label: String(column.title || column.id || "Untitled"),
      type: workFlowType,
      readOnly: connectionTarget?.kind === "preserve" || getWorkFlowFieldDefinition(workFlowType)?.editable === false,
      settings: { ...settings, ...mondayOptionSettings(mondayType, settings), sourceSystem: "monday", sourceColumnId: columnId, sourceColumnType: mondayType, sourceSemantic: mapped.semantic, sourceLevel: column.sourceLevel || "item", ...(column.sourceBoardId ? { sourceBoardId: String(column.sourceBoardId) } : {}), ...(connectionTarget ? { connectionTarget, ...(connectionTarget.kind === "work_flow_board" ? { targetBoardId: connectionTarget.boardId } : {}) } : {}), ...(mappedAutomationId ? { automationId: mappedAutomationId, buttonLabel: String(settings.label || column.title || "Run") } : {}) },
    },
  };
}

export function analyzeMondayBoardSchema(board = {}) {
  const connectionMappings = board.connectionMappings && typeof board.connectionMappings === "object" ? board.connectionMappings : {};
  const automationMappings = board.automationMappings && typeof board.automationMappings === "object" ? board.automationMappings : {};
  const columns = Array.isArray(board.columns) ? board.columns.map((column) => mapMondayColumnDefinition(column, { connectionMappings, automationMappings })) : [];
  const unsupported = columns.filter((column) => !column.supported);
  const requiresMapping = columns.filter((column) => column.supported && column.migrationStatus !== "ready");
  const duplicateIds = [...new Set(columns.map((column) => column.columnId).filter((id, index, ids) => id && ids.indexOf(id) !== index))];
  const identityMappings = board.identityMappings && typeof board.identityMappings === "object" ? board.identityMappings : {};
  const identityCandidates = discoverMondayIdentityCandidates(board).map((candidate) => ({ ...candidate, mapping: identityMappings[candidate.key] || null }));
  const unresolvedIdentities = identityCandidates.filter((candidate) => !candidate.mapping?.destinationId || candidate.mapping.kind !== candidate.kind);
  const archivedPolicy = String(board.archivedPolicy || "block");
  const archivedItemIds = Array.isArray(board.archivedItemIds) ? board.archivedItemIds.map(String).filter(Boolean) : [];
  const archivePolicyReady = !board.archiveDiscovery || archivedPolicy === "exclude" || (archivedPolicy === "provided_ids" && archivedItemIds.length > 0);
  const limitations = [
    { code: "MONDAY_AUTOMATIONS_API_UNAVAILABLE", severity: "warning", message: "Monday's public board API does not expose automation recipes. Unmapped button columns are preserved as inert controls for review; mapped buttons run their selected Work Flow automation." },
    ...(columns.some((column) => column.mondayType === "mirror") ? [{ code: "MIRROR_SNAPSHOT_PRESERVED", severity: "warning", message: "Mirror values are preserved as read-only snapshots unless their connected-board source can be reconstructed explicitly." }] : []),
    ...([...(board.teamOwners || board.team_owners || []), ...(board.teamSubscribers || board.team_subscribers || [])].length ? [{ code: "TEAM_GRANT_EXPANSION_REQUIRED", severity: "warning", message: "Monday team ownership/subscriptions require destination membership expansion before equivalent board grants can be created." }] : []),
  ];
  return {
    source: { system: "monday", boardId: String(board.id || ""), boardName: String(board.name || ""), workspaceId: String(board.workspace_id || board.workspaceId || "") },
    compatible: unsupported.length === 0 && duplicateIds.length === 0,
    migrationReady: unsupported.length === 0 && duplicateIds.length === 0 && requiresMapping.length === 0 && archivePolicyReady,
    columns,
    unsupported,
    requiresMapping,
    duplicateColumnIds: duplicateIds,
    identityCandidates,
    unresolvedIdentities,
    archive: { policy: archivedPolicy, ready: archivePolicyReady, suppliedItemIds: archivedItemIds.length, recoveredItemIds: board.archiveDiscovery?.recoveredItemIds || [], limitation: board.archiveDiscovery?.policyLimitation || null },
    limitations: [...limitations, ...(unresolvedIdentities.length ? [{ code: "MONDAY_IDENTITIES_PRESERVED_EXTERNAL", severity: "warning", message: `${unresolvedIdentities.length} Monday people or teams have no exact Rebuildit match. Their labels and Monday IDs will be preserved without assigning them to the wrong employee.` }] : [])],
    counts: { total: columns.length, supported: columns.length - unsupported.length, unsupported: unsupported.length, requiresMapping: requiresMapping.length, identities: identityCandidates.length, unresolvedIdentities: unresolvedIdentities.length, archivePolicyRequired: archivePolicyReady ? 0 : 1 },
  };
}

export function mondayCompatibilityManifest() {
  return { version: 2, sourceSystem: "monday", supportedTypes: Object.entries(MONDAY_COLUMN_TYPE_MAP).map(([mondayType, value]) => ({ mondayType, ...value })), connectionTargets: [{ domainType: "work_flow_board", label: "Work Flow boards", identityField: "sourceItemId", fields: [] }, ...listWorkFlowDomainAdapterContracts().map(({ domainType, label, pageId, identityField, fields }) => ({ domainType, label, pageId, identityField, fields }))] };
}
