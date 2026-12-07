import "server-only";
import { z } from "zod";

const uuid = z.string().uuid();
const revision = z.string().regex(/^\d+$/);
const limit = z.number().int().min(1).max(100).default(50);
const idempotencyKey = z.string().trim().min(1).max(160);
const groupFields = {
  title: z.string().trim().min(1).max(200),
  description: z.string().max(2000).optional(),
  color: z.string().max(20).optional(),
};
const viewFields = {
  name: z.string().trim().min(1).max(200),
  scope: z.enum(["shared", "personal"]).optional(),
  query: z.record(z.string(), z.unknown()).optional(),
  presentation: z.record(z.string(), z.unknown()).optional(),
};

function workflowOperation(description, args, run, write = false) {
  return {
    page: "workflow", write, description, args,
    async run({ user, capabilities }, input) {
      const { ensureWorkFlowTenant } = await import("@/lib/workflow-platform/store");
      return run(await ensureWorkFlowTenant({ user }), input, { user, capabilities });
    },
  };
}

export const workflowOperations = {
  list_my_workflow_items: workflowOperation(
    "List Work Flow items assigned to you, optionally including completed work.",
    z.strictObject({ state: z.enum(["open", "completed", "all"]).default("open"), limit }),
    async (context, args) => (await import("@/lib/workflow-platform/my-work-store")).listWorkFlowMyWork({ context, ...args }),
  ),
  create_workflow_workspace: workflowOperation(
    "Create a Work Flow workspace.",
    z.strictObject({
      name: z.string().trim().min(1).max(300),
      description: z.string().max(5000).optional(),
      visibility: z.enum(["organization", "private"]).optional(),
    }),
    async (context, input) => (await import("@/lib/workflow-platform/workspace-store")).createWorkFlowWorkspace({ context, input }),
    true,
  ),
  create_workflow_workspace_folder: workflowOperation(
    "Create a folder in a Work Flow workspace.",
    z.strictObject({
      workspaceId: uuid,
      name: z.string().trim().min(1).max(300),
      parentFolderId: uuid.nullable().optional(),
    }),
    async (context, { workspaceId, ...input }) => (await import("@/lib/workflow-platform/workspace-store")).createWorkFlowFolder({ context, workspaceId, input }),
    true,
  ),
  move_workflow_board: workflowOperation(
    "Move a Work Flow board to a workspace or folder using its current revision.",
    z.strictObject({ boardId: uuid, workspaceId: uuid, folderId: uuid.nullable().optional(), expectedRevision: revision }),
    async (context, args) => (await import("@/lib/workflow-platform/workspace-store")).moveWorkFlowBoardToFolder({ context, ...args }),
    true,
  ),
  list_workflow_board_activity: workflowOperation(
    "Read recent activity on a Work Flow board you can access.",
    z.strictObject({ boardId: uuid, limit }),
    async (context, args) => (await import("@/lib/workflow-platform/board-lifecycle-store")).listWorkFlowBoardActivity({ context, ...args }),
  ),
  list_workflow_recovery: workflowOperation(
    "List archived or trashed Work Flow records visible in Recovery.",
    z.strictObject({ boardId: uuid.optional(), limit }),
    async (context, args) => (await import("@/lib/workflow-platform/board-lifecycle-store")).listWorkFlowRecovery({ context, ...args }),
  ),
  create_workflow_group: workflowOperation(
    "Create a group on a Work Flow board. Reuse the idempotency key when retrying.",
    z.strictObject({ boardId: uuid, idempotencyKey, ...groupFields }),
    async (context, { boardId, idempotencyKey, ...input }) => (await import("@/lib/workflow-platform/group-store")).createWorkFlowGroup({ context, boardId, input, idempotencyKey }),
    true,
  ),
  update_workflow_group: workflowOperation(
    "Rename, reorder, archive, or restore a group using its current revision.",
    z.strictObject({
      boardId: uuid, groupId: uuid, expectedRevision: revision,
      ...groupFields, title: groupFields.title.optional(),
      state: z.enum(["active", "archived"]).optional(), moveBeforeGroupId: uuid.optional(),
      moveAfterGroupId: uuid.optional(), expectedBoardRevision: revision.optional(),
    }),
    async (context, { boardId, groupId, expectedRevision, ...input }) => (await import("@/lib/workflow-platform/group-store")).updateWorkFlowGroup({ context, boardId, groupId, expectedRevision, input }),
    true,
  ),
  create_workflow_board_view: workflowOperation(
    "Create a saved Work Flow view. Reuse the idempotency key when retrying.",
    z.strictObject({
      boardId: uuid, idempotencyKey, ...viewFields,
      type: z.enum(["table", "kanban", "calendar", "timeline", "gantt", "chart", "workload", "files", "map", "form", "cards"]),
    }),
    async (context, { boardId, idempotencyKey, ...input }) => (await import("@/lib/workflow-platform/store")).createWorkFlowView({ context, boardId, input, idempotencyKey }),
    true,
  ),
  update_workflow_board_view: workflowOperation(
    "Update or archive a saved Work Flow view using its current revision.",
    z.strictObject({
      boardId: uuid, viewId: uuid, expectedRevision: revision,
      ...viewFields, name: viewFields.name.optional(), state: z.enum(["active", "archived"]).optional(),
    }),
    async (context, { boardId, viewId, expectedRevision, ...input }) => (await import("@/lib/workflow-platform/store")).updateWorkFlowView({ context, boardId, viewId, input, expectedRevision }),
    true,
  ),
  list_workflow_item_dependencies: workflowOperation(
    "Read predecessor and successor dependencies for a Work Flow item.",
    z.strictObject({ itemId: uuid }),
    async (context, args) => (await import("@/lib/workflow-platform/relation-store")).listWorkFlowDependencies({ context, ...args }),
  ),
  list_workflow_item_relations: workflowOperation(
    "Read relationships visible for a Work Flow item.",
    z.strictObject({ itemId: uuid }),
    async (context, args) => (await import("@/lib/workflow-platform/relation-store")).listWorkFlowRelations({ context, ...args }),
  ),
  list_workflow_item_subscribers: workflowOperation(
    "List the subscribers to a Work Flow item you can access.",
    z.strictObject({ itemId: uuid }),
    async (context, args) => (await import("@/lib/workflow-platform/subscription-store")).listWorkFlowSubscribers({ context, ...args }),
  ),
  duplicate_workflow_board: workflowOperation(
    "Duplicate a Work Flow board. Choose which content to include and reuse the idempotency key on retries.",
    z.strictObject({
      boardId: uuid, idempotencyKey, name: z.string().trim().min(1).max(300).optional(),
      workspaceId: uuid.optional(), folderId: uuid.nullable().optional(),
      includeItems: z.boolean().optional(), includeViews: z.boolean().optional(),
      includeUpdates: z.boolean().optional(), includeFiles: z.boolean().optional(),
      includeForms: z.boolean().optional(), includeAutomations: z.boolean().optional(),
      includeSubscribers: z.boolean().optional(),
      visibility: z.enum(["private", "workspace", "organization"]).optional(),
    }),
    async (context, { boardId, idempotencyKey, ...input }, domainActor) =>
      (await import("@/lib/workflow-platform/board-lifecycle-store")).duplicateWorkFlowBoard({ context, boardId, input, idempotencyKey, domainActor }),
    true,
  ),
  transition_workflow_board: workflowOperation(
    "Archive or restore a Work Flow board using its current revision.",
    z.strictObject({ boardId: uuid, expectedRevision: revision, action: z.enum(["archive", "restore"]) }),
    async (context, args) => (await import("@/lib/workflow-platform/board-lifecycle-store")).transitionWorkFlowBoard({ context, ...args }),
    true,
  ),
  list_workflow_board_files: workflowOperation(
    "List file metadata for an accessible Work Flow board.",
    z.strictObject({ boardId: uuid }),
    async (context, args) => (await import("@/lib/workflow-platform/asset-store")).listWorkFlowAssetsForBoard({ context, ...args }),
  ),
  list_workflow_templates: workflowOperation(
    "List accessible Work Flow board templates.",
    z.strictObject({}),
    async context => (await import("@/lib/workflow-platform/template-store")).listWorkFlowTemplates({ context }),
  ),
  list_workflow_board_automations: workflowOperation(
    "List automations configured on an accessible Work Flow board.",
    z.strictObject({ boardId: uuid }),
    async (context, args) => (await import("@/lib/workflow-platform/definition-store")).listWorkFlowAutomations({ context, ...args }),
  ),
  submit_workflow_form: workflowOperation(
    "Submit answers to a Work Flow form on behalf of the connected user. Reuse the idempotency key on retries.",
    z.strictObject({ formId: uuid, idempotencyKey, answers: z.record(z.string(), z.unknown()) }),
    async (context, args) => (await import("@/lib/workflow-platform/definition-store")).submitWorkFlowForm({ context, ...args }),
    true,
  ),
  set_my_workflow_subscription: workflowOperation(
    "Update your own notifications for a Work Flow board or item.",
    z.strictObject({
      targetKind: z.enum(["board", "item"]), targetId: uuid,
      level: z.enum(["none", "mentions", "participating", "all"]),
      channels: z.strictObject({ inApp: z.boolean().optional(), email: z.boolean().optional(), push: z.boolean().optional() }).optional(),
    }),
    async (context, args) => (await import("@/lib/workflow-platform/subscription-store")).putWorkFlowSubscription({ context, ...args }),
    true,
  ),
};
