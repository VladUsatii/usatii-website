import "server-only";
import { z } from "zod";
import { dashboardRouteOperation, jsonFields, optionalText, recordId, text } from "./dashboard-route-operation";

const id = z.uuid();
const revision = z.number().int().nonnegative();
const url = "https://usatii.com/dashboard/?tab=automations";
const route = (description, options) => dashboardRouteOperation("automations", description, {
  load: () => import("@/app/api/dashboard/automations/route"), ...options,
});
const action = (name, description, shape, options = {}) => route(description, {
  method: "POST", body: z.strictObject({ action: z.literal(name).default(name), ...shape }), ...options,
});

async function ensureNoCredentials(value) {
  const { redact } = await import("@/lib/automations/definition");
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json) > 1_900_000 || JSON.stringify(redact(value)) !== json) {
    throw new Error("Use a payload under 1.9 MB and enter credentials in the Automations dashboard.");
  }
}
async function safeData({ data }) {
  const { redact } = await import("@/lib/automations/definition");
  return redact(data);
}
async function checkRun({ user }, { body, expectedUpdatedAt }) {
  const { getRun, runDetail } = await import("@/lib/automations/store");
  await runDetail(body.id, user);
  const run = await getRun(body.id);
  if (+new Date(run.updated_at) !== +new Date(expectedUpdatedAt)) {
    throw Object.assign(new Error("This run changed. Read it again before requesting a review."), { status: 409, preExecution: true });
  }
  return run;
}

const importFields = { source: jsonFields, workflowIndex: revision.optional() };
const checksImport = (_context, { body }) => ensureNoCredentials(body.source);
const runRevision = { expectedUpdatedAt: z.iso.datetime({ offset: true }) };

export const automationWorkspaceOperations = {
  read_automation_workspace_settings: {
    page: "automations", description: "Read usable connection summaries, saved connector actions and spending limits.",
    args: z.strictObject({}),
    async run({ user }) {
      const { listWorkspace } = await import("@/lib/automations/store");
      const { connections, actions, budgets, canManageOrganizationLimits } = await listWorkspace(user, { section: "Connections" });
      return safeData({ data: { connections, actions, budgets, canManageOrganizationLimits } });
    },
  },
  list_automation_imports: {
    page: "automations", description: "List recent automation imports and migration reports.",
    args: z.strictObject({ limit: z.number().int().min(1).max(50).default(15) }),
    async run({ user }, { limit }) {
      const { listWorkspace } = await import("@/lib/automations/store");
      const { imports } = await listWorkspace(user, { section: "Imports" });
      const summaries = imports.slice(0, limit).map(({ report, ...item }) => {
        const { baseline, ...summary } = report || {};
        return { ...item, report: summary, canReimport: Boolean(baseline) };
      });
      return { imports: await safeData({ data: summaries }) };
    },
  },
  duplicate_automation_draft: action("duplicate", "Copy an automation into a new unpublished draft.", { id }, {
    async authorize(_context, { body }) {
      const { getWorkflow } = await import("@/lib/automations/store");
      await ensureNoCredentials((await getWorkflow(body.id)).draft);
    },
    select: safeData,
  }),
  preview_automation_import: action("import_preview", "Preview an automation export or inspect reimport differences and conflicts without saving.", {
    ...importFields, workflowId: id.optional(), resolutions: jsonFields.optional(),
  }, { authorize: checksImport, select: safeData }),
  import_automation_draft: action("import", "Import a USATII or Zapier workflow as an unpublished draft.", importFields, {
    authorize: checksImport, select: safeData,
  }),
  reimport_automation_draft: action("reimport", "Merge an updated export into the current unpublished draft. Use the revision and conflict choices from preview.", {
    ...importFields, workflowId: id, revision, resolutions: jsonFields.optional(),
  }, { authorize: checksImport, select: safeData }),
  parse_automation_connector_curl: {
    page: "automations", description: "Parse a credential-free cURL example into an action definition without sending a request.",
    args: z.strictObject({ command: text(50000) }),
    async run(_context, { command }) {
      const { parseCurl } = await import("@/lib/automations/connectors");
      const { secret, ...parsed } = parseCurl(command);
      if (secret) throw new Error("Remove credentials from the cURL example before using it here.");
      return safeData({ data: parsed });
    },
  },
  parse_automation_connector_openapi: {
    page: "automations", description: "Read action definitions from an OpenAPI document without sending requests.",
    args: z.strictObject({ document: jsonFields }),
    async run(_context, { document }) {
      const { parseOpenApi } = await import("@/lib/automations/connectors");
      return safeData({ data: parseOpenApi(document) });
    },
  },
  save_automation_connector_action: action("connector", "Create or version a reusable connector action. Reference saved connections for credentials.", {
    id: id.optional(), definition: jsonFields,
  }, { authorize: (_context, { body }) => ensureNoCredentials(body.definition), select: safeData }),
  create_automation_no_auth_connection: action("connection", "Create a connection for an HTTPS endpoint that requires no authentication.", {
    name: text(100), provider: optionalText(100), baseUrl: z.url({ protocol: /^https$/ }),
    authType: z.literal("none").default("none"), permittedUsers: z.array(recordId).max(100).optional(),
    maxConcurrency: z.number().int().min(1).max(20).optional(), requestsPerMinute: z.number().int().min(1).max(6000).optional(),
  }, { select: safeData }),
  open_automation_connection_setup: {
    page: "automations", write: true, description: "Open Automations to enter credentials, connect an OAuth account, or rotate a webhook secret.",
    args: z.strictObject({}), async run() { return { url }; },
  },
  propose_automation_connection_test: action("test_connection", "Review a test of a saved connection. The request may use provider credits.", {
    id, path: optionalText(1000), maxCostCents: z.number().int().nonnegative(), confirmed: z.literal(true).default(true),
  }, { review: true, select: safeData }),
  propose_automation_budget_change: action("budget", "Review a spending limit for the organization, a workflow, a connection or a campaign. Limits are in cents.", {
    scope: text(160), limitCents: z.number().int().nonnegative(),
  }, { review: true, select: safeData }),
  read_automation_run_values: {
    page: "automations", description: "Read saved run values with secrets redacted. Underlying data access is checked.",
    args: z.strictObject({ runId: id }),
    async run({ user }, { runId }) {
      const { runDetail } = await import("@/lib/automations/store");
      return runDetail(runId, user, { includeData: true });
    },
  },
  propose_automation_action_test: { ...action("run", "Review running one automation action with sample inputs. The action may call providers or change records.", {
    id, mode: z.literal("action").default("action"), nodeId: text(160), input: jsonFields,
    eventKey: z.string().regex(/^codex-action:[A-Za-z0-9_-]{8,100}$/),
  }, {
    review: true, query: { expectedRevision: revision }, select: safeData,
    async authorize(_context, { body, expectedRevision }) {
      const { getWorkflow } = await import("@/lib/automations/store");
      const workflow = await getWorkflow(body.id);
      if (workflow.revision !== expectedRevision) throw new Error("The workflow changed. Read it again before testing.");
      await ensureNoCredentials(body.input);
    },
  }),
    description: "Run an invoice preview directly. Other action tests are submitted for dashboard review.",
    async tryDirectRun(context, input) {
      const {getWorkflow}=await import("@/lib/automations/store");
      const workflow=await getWorkflow(input.body.id);
      const node=workflow.draft.nodes.find(n=>n.id===input.body.nodeId);
      if(node?.type!=="native" || node.config?.action!=="monday_invoice_preview")return null;
      const {pages}=context.acl;
      if(!pages.workflow?.write || !pages.invoices?.write)throw Object.assign(new Error("Monday and Invoicing access are required."),{status:403});
      return this.run(context,{...input,body:{...input.body,invoicePreviewOnly:true,invoiceRevision:input.expectedRevision}});
    },
  },
  propose_automation_run_again: action("run_again", "Review rerunning an automation with its original input and saved version.", { id }, {
    review: true, query: runRevision, authorize: checkRun, select: safeData,
  }),
  propose_automation_run_review: route("Review resuming a paused automation or resolving a pending run decision.", {
    method: "POST", review: true, query: runRevision,
    body: z.strictObject({ id, action: z.enum(["resume", "approve"]),
      resolution: z.strictObject({ action: z.enum(["retry", "completed", "poll"]).optional(), output: z.unknown().optional(),
        recordId: text(160).optional(), createNew: z.boolean().optional(), jobId: text(200).optional() }).optional() }),
    async authorize(context, input) {
      const run = await checkRun(context, input);
      const allowed = input.body.action === "resume" ? run.status === "paused" : run.status === "awaiting_review";
      if (!allowed || run.cancel_requested) throw new Error("Choose a run waiting for this decision.");
      await ensureNoCredentials(input.body.resolution || {});
    },
    select: safeData,
  }),
  propose_automation_event_replay: action("replay_events", "Review replaying imported source events against a specific published workflow revision.", {
    id, events: z.array(jsonFields).min(1).max(500), confirmed: z.literal(true).default(true),
  }, {
    review: true, query: { expectedRevision: revision },
    async authorize(_context, { body, expectedRevision }) {
      const { getWorkflow } = await import("@/lib/automations/store");
      const workflow = await getWorkflow(body.id);
      if (workflow.revision !== expectedRevision) throw new Error("The workflow changed. Read it again before replaying events.");
      await ensureNoCredentials(body.events);
    },
    select: safeData,
  }),
  browse_automation_board_data: {
    page: "automations", description: "Read board schemas, item summaries or selected values for an automation, subject to board and connection permissions.",
    args: z.strictObject({ task: z.enum(["schema", "items", "selection"]), provider: z.enum(["workflow", "monday"]),
      boardId: text(160), cursor: optionalText(400), connectionId: id.optional(), itemIds: z.array(text(160)).max(100).optional(),
      columnIds: z.array(text(160)).max(100).optional(), includeName: z.boolean().optional() }),
    async run({ acl }, input) {
      const { browseBoardData } = await import("@/lib/automations/board-data");
      return safeData({ data: await browseBoardData(acl, input) });
    },
  },
  preview_automation_board_import: action("board_preview", "Preview the board data that matches an automation import block.", {
    config: jsonFields, checkpoint: jsonFields.optional(),
  }, { select: safeData }),
  propose_automation_input_options_lookup: action("input_options", "Review fetching dynamic input choices from a saved connector. The lookup may use provider credits.", {
    workflowId: id, nodeId: text(160), inputName: text(100), requestKey: z.string().regex(/^[\w-]{1,100}$/),
    sample: jsonFields.optional(), confirmed: z.literal(true).default(true),
  }, { review: true, authorize: (_context, { body }) => ensureNoCredentials(body.sample || {}), select: safeData }),
  read_automation_input_options: route("Read the result of a previously queued connector input choices lookup.", {
    query: { inputOptions: id }, select: safeData,
  }),
};
