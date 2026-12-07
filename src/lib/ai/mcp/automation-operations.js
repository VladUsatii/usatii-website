import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";

const workflowId = z.string().uuid();
const runId = z.string().uuid();
const version = z.number().int().positive();
const revision = z.number().int().nonnegative();
const name = z.string().trim().min(1).max(150);
const folder = z.string().trim().max(100);
const automationsUrl = "https://usatii.com/dashboard/?tab=automations";

export const automationOperations = {
  get_automation_authoring_context: {
    page: "automations",
    description: "Read the automation graph contract, block catalog, and saved connections you can use. Read this before writing an automation draft.",
    args: z.strictObject({}),
    async run({ user }) {
      const { automationAuthoringContext } = await import("@/lib/automations/ai-tools");
      const { redact } = await import("@/lib/automations/definition");
      const { contract, ...context } = await automationAuthoringContext(user);
      return {
        ...redact(context),
        contract: {
          ...contract,
          authoring: "Use save_automation_draft to save the graph. Use simulate_automation to test it. If publication is requested, use propose_automation_publish to send the exact revision for employee approval.",
        },
      };
    },
  },
  read_automation_workflow: {
    page: "automations",
    description: "Read an automation draft and its revision with credentials redacted.",
    args: z.strictObject({ workflowId }),
    async run(_context, args) {
      const { getWorkflow } = await import("@/lib/automations/store");
      const { redact } = await import("@/lib/automations/definition");
      const workflow = await getWorkflow(args.workflowId);
      return redact({ id: workflow.id, name: workflow.name, folder: workflow.folder, revision: workflow.revision, draft: workflow.draft, publishedVersion: workflow.published_version, enabled: workflow.enabled });
    },
  },
  create_automation_draft: {
    page: "automations",
    write: true,
    description: "Create an unpublished automation draft with the default definition.",
    args: z.strictObject({ name, folder: folder.optional() }),
    async run({ user }, args) {
      const { createWorkflow } = await import("@/lib/automations/store");
      const workflow = await createWorkflow(user, args);
      return { id: workflow.id, name: workflow.name, revision: workflow.revision, dashboardUrl: automationsUrl };
    },
  },
  save_automation_draft: {
    page: "automations",
    write: true,
    description: "Save a complete unpublished automation graph. For an existing workflow, supply its current revision. Use saved connection IDs for credentials and use the dashboard to review and publish.",
    args: z.strictObject({
      name,
      request: z.string().trim().min(1).max(4000),
      definition: z.record(z.string(), z.unknown()),
      workflowId: workflowId.optional(),
      expectedRevision: revision.optional(),
    }),
    async run({ user }, { expectedRevision, ...args }) {
      const { buildAutomation } = await import("@/lib/automations/ai-tools");
      const { problem, redact } = await import("@/lib/automations/definition");
      const json = JSON.stringify(args.definition);
      if (Buffer.byteLength(json, "utf8") > 2_000_000) throw problem("Use a workflow definition smaller than 2 MB.", 413);
      if (json.includes("[hidden]") || JSON.stringify(redact(args.definition)) !== json) {
        throw problem("Use saved connection IDs and edit credential-bearing definitions in the dashboard.");
      }
      if (args.workflowId) {
        const { getWorkflow } = await import("@/lib/automations/store");
        const current = await getWorkflow(args.workflowId);
        if (JSON.stringify(redact(current.draft)) !== JSON.stringify(current.draft)) {
          throw problem("Edit this credential-bearing definition in the Automations dashboard.");
        }
      }
      const saved = await buildAutomation(user, { ...args, revision: expectedRevision, publish: false });
      return { id: saved.id, name: saved.name, revision: saved.revision, draftSaved: true, publishedVersion: saved.version, enabled: saved.enabled, dashboardUrl: automationsUrl };
    },
  },
  organize_automation_workflow: {
    page: "automations",
    write: true,
    description: "Rename or move an automation workflow to a folder while preserving its definition. Supply the current revision.",
    args: z.strictObject({ workflowId, expectedRevision: revision, name: name.optional(), folder: folder.optional() }),
    async run(_context, args) {
      const { getWorkflow, saveWorkflow } = await import("@/lib/automations/store");
      const workflow = await getWorkflow(args.workflowId);
      const saved = await saveWorkflow(workflow.id, {
        revision: args.expectedRevision,
        definition: workflow.draft,
        name: args.name ?? workflow.name,
        folder: args.folder ?? workflow.folder,
      });
      return { id: saved.id, name: saved.name, folder: saved.folder, revision: saved.revision };
    },
  },
  list_automation_versions: {
    page: "automations",
    description: "List published versions of an automation workflow.",
    args: z.strictObject({ workflowId }),
    async run(_context, args) {
      const { versionHistory } = await import("@/lib/automations/store");
      return { versions: await versionHistory(args.workflowId) };
    },
  },
  read_automation_version: {
    page: "automations",
    description: "Read a published workflow version with credentials redacted.",
    args: z.strictObject({ workflowId, version }),
    async run(_context, args) {
      const { publishedVersion } = await import("@/lib/automations/store");
      const { redact } = await import("@/lib/automations/definition");
      const published = await publishedVersion(args.workflowId, args.version);
      return { ...published, definition: redact(published.definition) };
    },
  },
  restore_automation_version: {
    page: "automations",
    write: true,
    description: "Restore a published workflow version into the draft. Supply the current workflow revision.",
    args: z.strictObject({ workflowId, version, expectedRevision: revision }),
    async run(_context, args) {
      const { restoreVersion } = await import("@/lib/automations/store");
      const { redact } = await import("@/lib/automations/definition");
      const restored = await restoreVersion(args.workflowId, args.version, args.expectedRevision);
      return redact({ id: restored.id, revision: restored.revision, draft: restored.draft });
    },
  },
  simulate_automation: {
    page: "automations",
    write: true,
    description: "Queue an automation simulation using sample input. Reuse the request key if retrying, then check the run with read_automation_run.",
    args: z.strictObject({
      workflowId, version: version.optional(),
      input: z.record(z.string(), z.unknown()).default({}),
      requestKey: z.string().trim().min(8).max(160),
    }),
    async run({ user }, { workflowId: id, requestKey, ...options }) {
      const { queueRun } = await import("@/lib/automations/store");
      const eventKey = "codex-simulation:" + createHash("sha256")
        .update(JSON.stringify([String(user.id), requestKey])).digest("hex");
      const queued = await queueRun(id, user, { ...options, mode: "simulation", eventKey });
      return { ...queued, mode: "simulation", dashboardUrl: automationsUrl };
    },
  },
  control_automation_run: {
    page: "automations",
    write: true,
    description: "Pause or cancel an automation run you control, or resume a paused simulation. Use the Automations dashboard for other resumes and reviews.",
    args: z.strictObject({ runId, action: z.enum(["pause", "cancel", "resume"]) }),
    async run({ user }, { runId: id, action }) {
      const { changeRun, runDetail } = await import("@/lib/automations/store");
      const run = await runDetail(id, user);
      if (action === "resume" && (run.mode !== "simulation" || run.status !== "paused")) {
        return { id, status: run.status, dashboardUrl: automationsUrl, message: "Use the dashboard to continue this run. Codex can resume paused simulations." };
      }
      return { ...await changeRun(id, action, undefined, user, { pausedSimulationOnly: action === "resume" }), dashboardUrl: automationsUrl };
    },
  },
};
