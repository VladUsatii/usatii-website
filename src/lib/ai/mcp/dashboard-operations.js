import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { getInventoryPermissions } from "@/lib/inventory-permissions";
import { workflowOperations } from "@/lib/ai/mcp/workflow-operations";
import { calendarOperations } from "@/lib/ai/mcp/calendar-operations";
import { automationOperations } from "@/lib/ai/mcp/automation-operations";
import { appointmentStatusPatchSchema } from "@/lib/appointments-schema";
import { inventoryItemPatchSchema } from "@/lib/inventory-item-schema";
import { payrollOperations } from "@/lib/ai/mcp/payroll-operations";
import { communicationsOperations } from "@/lib/ai/mcp/communications-operations";
import { salesOperations } from "@/lib/ai/mcp/sales-operations";
import { accountingOperations } from "@/lib/ai/mcp/accounting-operations";
import { academyOperations } from "@/lib/ai/mcp/academy-operations";
import { catalogOperations } from "@/lib/ai/mcp/catalog-operations";
import { automationWorkspaceOperations } from "@/lib/ai/mcp/automation-workspace-operations";
import { INVENTORY_EVENT_OPTIONS } from "@/lib/inventory-shared";

const uuid = z.string().uuid();
const revision = z.string().regex(/^\d+$/);
const name = z.string().trim().min(1).max(120);
const id = z.string().trim().min(1).max(160);
const limit = z.number().int().min(1).max(100).default(50);
const queueStatus = z.enum(["pending", "approved", "rejected", "all"]).default("pending");
const admin = ({ user }) => user.role === "admin";
const owner = ({ user }) => admin({ user }) && user.isOwner;
const shortText = z.string().trim().max(500);
const staffId = z.string().regex(/^\d+$/);
const bookingStatus = appointmentStatusPatchSchema.shape.status;

async function workflowContext(user) {
  const { ensureWorkFlowTenant } = await import("@/lib/workflow-platform/store");
  return ensureWorkFlowTenant({ user });
}

export const dashboardOperations = {
  ...workflowOperations,
  ...calendarOperations,
  ...automationOperations,
  ...payrollOperations,
  ...communicationsOperations,
  ...salesOperations,
  ...accountingOperations,
  ...academyOperations,
  ...catalogOperations,
  ...automationWorkspaceOperations,
  list_workflow_navigation: {
    page: "workflow",
    description: "List accessible Work Flow workspaces, folders, and boards.",
    args: z.strictObject({}),
    async run({ user }) {
      const { listWorkFlowNavigation } = await import("@/lib/workflow-platform/workspace-store");
      return listWorkFlowNavigation({ context: await workflowContext(user) });
    },
  },
  list_workflow_item_history: {
    page: "workflow",
    description: "Read the history of an item on an accessible Work Flow board.",
    args: z.strictObject({ boardId: uuid, itemId: uuid, limit }),
    async run({ user }, args) {
      const { getWorkFlowItemHistory } = await import("@/lib/workflow-platform/store");
      return getWorkFlowItemHistory({ ...await workflowContext(user), ...args });
    },
  },
  list_workflow_board_views: {
    page: "workflow",
    description: "List the saved views on an accessible Work Flow board.",
    args: z.strictObject({ boardId: uuid }),
    async run({ user }, args) {
      const { listWorkFlowViews } = await import("@/lib/workflow-platform/store");
      return listWorkFlowViews({ ...await workflowContext(user), ...args });
    },
  },
  list_workflow_documents: {
    page: "workflow",
    description: "List documents visible in a Work Flow workspace.",
    args: z.strictObject({ workspaceId: uuid.optional() }),
    async run({ user }, args) {
      const { listWorkFlowDocuments } = await import("@/lib/workflow-platform/document-store");
      return { documents: await listWorkFlowDocuments({ context: await workflowContext(user), ...args }) };
    },
  },
  read_workflow_document: {
    page: "workflow",
    description: "Read an accessible Work Flow document and its current revision.",
    args: z.strictObject({ documentId: uuid }),
    async run({ user }, args) {
      const { getWorkFlowDocument } = await import("@/lib/workflow-platform/document-store");
      return getWorkFlowDocument({ context: await workflowContext(user), ...args });
    },
  },
  list_workflow_board_forms: {
    page: "workflow",
    description: "List forms on a Work Flow board.",
    args: z.strictObject({ boardId: uuid }),
    async run({ user }, args) {
      const { listWorkFlowForms } = await import("@/lib/workflow-platform/definition-store");
      return { forms: await listWorkFlowForms({ context: await workflowContext(user), ...args }) };
    },
  },
  move_workflow_item: {
    page: "workflow",
    write: true,
    description: "Move a Work Flow item within its board. Read its revision first. Supply a parent or group to set its destination.",
    args: z.strictObject({
      boardId: uuid, itemId: uuid, expectedRevision: revision,
      parentItemId: uuid.nullable().optional(), groupId: uuid.nullable().optional(),
    }),
    async run({ user }, args) {
      if (args.parentItemId === undefined && args.groupId === undefined) throw new Error("Supply a destination parent or group.");
      const { moveWorkFlowItem } = await import("@/lib/workflow-platform/store");
      return moveWorkFlowItem({ context: await workflowContext(user), ...args });
    },
  },
  transition_workflow_item: {
    page: "workflow",
    write: true,
    description: "Archive or restore a Work Flow item using its current revision. Set cascade to true to include descendants.",
    args: z.strictObject({
      boardId: uuid, itemId: uuid, expectedRevision: revision,
      action: z.enum(["archive", "restore"]), cascade: z.boolean().default(false),
    }),
    async run({ user }, args) {
      const { transitionWorkFlowItem } = await import("@/lib/workflow-platform/store");
      return transitionWorkFlowItem({ context: await workflowContext(user), ...args });
    },
  },
  list_library_folder: {
    page: "library",
    description: "List accessible Library folders and file metadata. Omit folderId for the root.",
    args: z.strictObject({ folderId: staffId.optional(), offset: z.number().int().min(0).default(0), limit }),
    async run({ user }, { folderId = null, offset, limit: pageSize }) {
      const { listLibrary } = await import("@/lib/library-store");
      const { folders, files } = await listLibrary({ actor: user });
      if (folderId && !folders.some(folder => folder.id === folderId)) throw new Error("Folder not found.");
      const matches = files.filter(file => file.folderId === folderId);
      return {
        folders: folders.filter(folder => folder.parentId === folderId),
        files: matches.slice(offset, offset + pageSize).map(({ id, name, mimeType, sizeBytes, isSigned, updatedAt }) => ({
          id, name, mimeType, sizeBytes, isSigned, updatedAt,
          openUrl: `https://usatii.com/api/dashboard/library/files/${encodeURIComponent(id)}/`,
        })),
        nextOffset: offset + pageSize < matches.length ? offset + pageSize : null,
      };
    },
  },
  create_library_folder: {
    page: "library",
    write: true,
    description: "Create a folder in the Library root or inside an accessible folder.",
    args: z.strictObject({ name, parentId: staffId.optional() }),
    async run({ user }, args) {
      const { createLibraryFolder } = await import("@/lib/library-store");
      return createLibraryFolder({ ...args, actorUserId: user.id, actor: user });
    },
  },
  rename_library_folder: {
    page: "library",
    write: true,
    description: "Rename a Library folder.",
    args: z.strictObject({ folderId: staffId, name }),
    async run({ user }, args) {
      const { renameLibraryFolder } = await import("@/lib/library-store");
      return renameLibraryFolder({ ...args, actor: user });
    },
  },
  rename_library_file: {
    page: "library",
    write: true,
    description: "Rename a Library file without changing its content.",
    args: z.strictObject({ fileId: staffId, name }),
    async run({ user }, args) {
      const { renameLibraryFile } = await import("@/lib/library-store");
      const file = await renameLibraryFile({ ...args, actor: user });
      return { id: file.id, name: file.name, folderId: file.folderId };
    },
  },
  move_library_file: {
    page: "library",
    write: true,
    description: "Move a Library file to another accessible folder. Supply null to move it to the root.",
    args: z.strictObject({ fileId: staffId, folderId: staffId.nullable() }),
    async run({ user }, args) {
      const { moveLibraryFile } = await import("@/lib/library-store");
      const file = await moveLibraryFile({ ...args, actor: user });
      return { id: file.id, name: file.name, folderId: file.folderId };
    },
  },
  read_inventory_monday_connection: {
    page: "inventory",
    description: "Check whether Monday inventory import and board sync are configured.",
    args: z.strictObject({}),
    async run() {
      const { getMondayInventoryIntegrationStatus } = await import("@/lib/monday-inventory");
      return getMondayInventoryIntegrationStatus();
    },
  },
  import_inventory_monday_project: {
    page: "inventory",
    write: true,
    eligible: ({ user, capabilities }) => getInventoryPermissions({ user, capabilities }).canManage,
    description: "Import or refresh one inventory project from its Monday item ID or URL.",
    args: z.strictObject({ itemIdOrUrl: z.string().trim().min(1).max(2000) }),
    async run({ user }, args) {
      const { importInventoryProjectFromMonday } = await import("@/lib/inventory-store");
      const { projectId, syncSummary } = await importInventoryProjectFromMonday({ ...args, actorUserId: user.id, includeDetail: false });
      return { projectId, syncSummary };
    },
  },
  list_inventory_project_items: {
    page: "inventory",
    description: "List a project's inventory items. Pass nextCursor to continue.",
    args: z.strictObject({ projectId: staffId, cursor: staffId.optional(), limit }),
    async run(_context, args) {
      const { listInventoryProjectItemsPage } = await import("@/lib/inventory-store");
      const { items, nextCursor, totalCount } = await listInventoryProjectItemsPage(args);
      return { items: items.map(({ source, ...item }) => ({ ...item, sourceSystem: source?.system || null })), nextCursor, totalCount };
    },
  },
  list_inventory_activity: {
    page: "inventory",
    description: "Read recent inventory activity, optionally filtered to one project.",
    args: z.strictObject({ projectId: staffId.optional(), limit }),
    async run(_context, args) {
      const { listInventoryRecentActivity } = await import("@/lib/inventory-store");
      return { activity: await listInventoryRecentActivity(args) };
    },
  },
  read_inventory_item: {
    page: "inventory",
    description: "Read one inventory item and the revision required to edit it.",
    args: z.strictObject({ itemId: staffId }),
    async run(_context, { itemId }) {
      const { readInventoryItemForEdit } = await import("@/lib/inventory-store");
      const { item: { source, ...item }, revision } = await readInventoryItemForEdit(itemId);
      return { item, revision, sourceSystem: source?.system || null };
    },
  },
  update_inventory_item_details: {
    page: "inventory",
    write: true,
    eligible: ({ user, capabilities }) => getInventoryPermissions({ user, capabilities }).canManage,
    description: "Edit an inventory item's details using the revision from read_inventory_item. Use record_inventory_item_event for stock movement or status changes.",
    args: z.strictObject({ itemId: staffId, expectedRevision: z.string().min(1).max(80), patch: inventoryItemPatchSchema }),
    async run({ user }, args) {
      const { updateInventoryItem } = await import("@/lib/inventory-store");
      const item = await updateInventoryItem({ ...args, actorUserId: user.id });
      return { itemId: item.id, itemName: item.itemName, quantity: item.quantity, updatedAt: item.updatedAt };
    },
  },
  record_inventory_barcode_event: {
    page: "inventory",
    write: true,
    eligible: ({ user, capabilities }) => getInventoryPermissions({ user, capabilities }).canProcess,
    description: "Record a physical inventory event from an exact scanned barcode. Use the unit-specific barcode for multi-unit stock. Check recent activity before retrying an uncertain result.",
    args: z.strictObject({
      barcodeValue: z.string().trim().min(1).max(200),
      eventType: z.enum(INVENTORY_EVENT_OPTIONS.map(({ value }) => value)),
      activityLabel: z.string().trim().max(200).optional(),
      notes: z.string().trim().max(5000).optional(),
    }),
    async run({ user }, args) {
      const { recordInventoryItemEvent } = await import("@/lib/inventory-store");
      const { item, eventId, event } = await recordInventoryItemEvent({ ...args, actorUserId: user.id });
      return { itemId: item?.id, barcodeValue: item?.barcodeValue, unitNumber: item?.unitNumber, currentStatus: item?.currentStatus, eventId, event };
    },
  },
  lookup_inventory_barcode: {
    page: "inventory",
    eligible: ({ user, capabilities }) => getInventoryPermissions({ user, capabilities }).canRead,
    description: "Find an Inventory item by the text printed on its QR code or barcode.",
    args: z.strictObject({ barcode: z.string().trim().min(1).max(1024) }),
    async run(_context, { barcode }) {
      const { getInventoryItemByBarcode } = await import("@/lib/inventory-store");
      return getInventoryItemByBarcode({ barcodeValue: barcode });
    },
  },
  read_automation_run: {
    page: "automations",
    description: "Read the status and step results of an automation run you can access.",
    args: z.strictObject({ runId: uuid }),
    async run({ user }, { runId }) {
      const { runDetail } = await import("@/lib/automations/store");
      return runDetail(runId, user);
    },
  },
  list_automation_workflows: {
    page: "automations",
    description: "List Automations workflows with their published versions and recent run status.",
    args: z.strictObject({}),
    async run({ user }) {
      const { listWorkspace } = await import("@/lib/automations/store");
      const { workflows } = await listWorkspace(user, { section: "Workflows" });
      return { workflows };
    },
  },
  list_automation_runs: {
    page: "automations",
    description: "List recent automation runs and their status. Use read_automation_run for an individual run.",
    args: z.strictObject({}),
    async run({ user }) {
      const { listWorkspace } = await import("@/lib/automations/store");
      const { runs } = await listWorkspace(user, { section: "Runs" });
      return { runs };
    },
  },
  list_academy_course_analytics: {
    page: "course-builder",
    eligible: admin,
    description: "Read course completion and progress metrics from the Academy admin report.",
    args: z.strictObject({ limit }),
    async run(_context, args) {
      const { getLmsCourseAnalyticsReport } = await import("@/lib/lms-store");
      return { items: await getLmsCourseAnalyticsReport(args) };
    },
  },
  list_academy_leaderboard: {
    page: "course-builder",
    eligible: admin,
    description: "Read the Academy admin leaderboard.",
    args: z.strictObject({ limit }),
    async run(_context, args) {
      const { getLmsLeaderboardReport } = await import("@/lib/lms-store");
      return { items: await getLmsLeaderboardReport(args) };
    },
  },
  restart_my_academy_assignment: {
    page: "learning",
    write: true,
    description: "Restart your own Academy assignment when explicitly requested. This resets your current progress.",
    args: z.strictObject({ assignmentId: id, confirmRestart: z.literal(true) }),
    async run({ user }, { assignmentId }) {
      const { restartLmsAssignment } = await import("@/lib/lms-store");
      return restartLmsAssignment({ assignmentId, employeeUserId: user.id });
    },
  },
  read_my_work_windows: {
    page: "time",
    description: "Read your organization chart and the absence requests visible in Timecard.",
    args: z.strictObject({}),
    async run({ user }) {
      const { getWorkWindows } = await import("@/lib/employee-time/absence");
      return getWorkWindows(user);
    },
  },
  request_my_time_correction: {
    page: "time",
    write: true,
    description: "Submit a correction request for your own shift. The existing Timecard review determines whether it is applied.",
    args: z.strictObject({
      shiftId: staffId.nullable().optional(),
      startedAt: z.iso.datetime({ offset: true }), endedAt: z.iso.datetime({ offset: true }),
      mealMinutes: z.number().int().min(0).max(360).default(0),
      reason: z.string().trim().min(5).max(2000),
    }),
    async run({ user }, args) {
      const { requestEmployeeTimeCorrection } = await import("@/lib/employee-time/store");
      const request = await requestEmployeeTimeCorrection({ ...args, staffUserId: user.id });
      return { request, reviewUrl: "https://usatii.com/dashboard/?tab=time" };
    },
  },
};

export function canUseDashboardOperation(operation, context) {
  const action = operation.write ? "write" : "view";
  return Boolean(context.pages?.ai?.[action] && context.pages?.[operation.page]?.[action] &&
    (!operation.eligible || operation.eligible(context)));
}

export function listDashboardOperations(context) {
  return Object.entries(dashboardOperations)
    .filter(([, operation]) => canUseDashboardOperation(operation, context))
    .map(([name, operation]) => ({
      name,
      description: operation.description,
      inputSchema: z.toJSONSchema(operation.args, { io: "input" }),
      annotations: { readOnlyHint: !operation.write },
    }));
}
