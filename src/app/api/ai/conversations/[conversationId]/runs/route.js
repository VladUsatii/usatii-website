import { canUseAiWorkspaceScope, isAiWorkspaceScope } from "@/lib/ai/workspace-scope";
import { referencedChatFiles } from "@/lib/files/chat-context";
import { playgroundContext, runInPlayground } from "@/lib/playground/context";
import { after } from "next/server";
import { processAiRunBatch } from "@/lib/ai/run-worker";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getAiRouteContext } from "@/lib/ai/routeContext";
import { consumeAiPromptQuota, getAiConversationForUser, reviseAiUserMessageAndPrune } from "@/lib/ai/store";
import { enqueueAiRun, listAiRuns, controlAiRun, steerAiRun } from "@/lib/ai/run-store";
import { deletePrunedAiSalesPhotos, persistAiSalesSourcePhotos, removeAiSalesPhotos } from "@/lib/ai/salesAssets";
import { extractAiPromptDocuments } from "@/lib/ai/promptDocuments";

export const runtime = "nodejs";
export const maxDuration = 300;
function startWork(conversationId, actorId) {
  const workspace = playgroundContext();
  after(async () => {
    try {
      const execute = () => processAiRunBatch({ conversationId, actorId: String(actorId) });
      await (workspace?.mode === "playground" ? runInPlayground(workspace.user, execute) : execute());
    }
    catch (error) { console.error("AI background execution failed", { code: error.code || "AI_RUN_EXECUTION_FAILED" }); }
  });
}

async function handle(request, context) {
  const { session, permissions, capabilities } = await getAiRouteContext(request);
  if (!session) return Response.json({ error: "Authentication required." }, { status: 401 });
  if (!(request.method === "GET" ? permissions.canReadHistory : permissions.canSendMessage)) return Response.json({ error: "AI access denied." }, { status: 403 });
  const { conversationId } = await context.params;
  try {
    if (request.method === "GET") return Response.json({ ok: true, runs: await listAiRuns({ user: session.user, conversationId }) });
    const payload = await request.json();
    if (request.method === "PATCH") {
      const run = await controlAiRun({ user: session.user, conversationId, runId: payload.runId, action: payload.action, instruction: payload.instruction });
      if (run.status === "queued") startWork(conversationId, session.user.id);
      return Response.json({ ok: true, run });
    }
    const workspaceScope = payload.workspaceScope ?? "workspace";
    if (!isAiWorkspaceScope(workspaceScope)) return Response.json({ error: "Choose an available section." }, { status: 400 });
    if (!canUseAiWorkspaceScope(workspaceScope, capabilities?.pages)) {
      return Response.json({ error: "You do not have access to that section or integration." }, { status: 403 });
    }
    const objective = String(payload.objective || "").trim();
    if (!objective || objective.length > 100000) return Response.json({ error: "Provide an objective of 1–100000 characters." }, { status: 400 });
    const referenced = await referencedChatFiles(session.user, objective);
    const requestedImages = [...(Array.isArray(payload.images) ? payload.images : []), ...referenced.images];
    const requestedDocuments = [...(Array.isArray(payload.documents) ? payload.documents : []), ...referenced.documents];
    const editMessageId = String(payload.editMessageId || "").trim();
    if (editMessageId && (requestedImages.length || requestedDocuments.length)) return Response.json({ error: "Editing a message keeps its existing attachments." }, { status: 400 });
    if (requestedImages.length > 4 || requestedImages.some((value) =>
      !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(String(value)) || String(value).length > 8_000_000)) {
      return Response.json({ error: "Use up to four JPEG, PNG, or WebP photos under the size limit." }, { status: 400 });
    }
    if (!["assistant", "sales_expert", "bid"].includes(payload.mode || "assistant")) return Response.json({ error: "Unknown workflow mode." }, { status: 400 });
    if (requestedDocuments.length > 4 || requestedDocuments.reduce((sum, document) => sum + String(document?.dataUrl || "").length, 0) > 3_000_000) return Response.json({ error: "Attach up to four documents with a combined upload under 3 MB." }, { status: 400 });
    const chat = await getAiConversationForUser({ user: session.user, conversationId });
    if (!chat || !["owner", "read_write"].includes(chat.access || "owner")) return Response.json({ error: "Chat is not writable." }, { status: 403 });
    const documents = editMessageId ? [] : await extractAiPromptDocuments(requestedDocuments);
    const quota = await consumeAiPromptQuota({ user: session.user });
    if (!quota.allowed) return Response.json({ error: "Daily prompt allowance reached.", quota }, { status: 429 });
    if (editMessageId) {
      const revision = await reviseAiUserMessageAndPrune({ user: session.user, messageId: editMessageId, content: objective, durableMode: payload.mode || "assistant", expectedConversationId: conversationId, workspaceScope });
      await deletePrunedAiSalesPhotos(revision.prunedPhotos);
      const run = revision.queuedRun;
      if (!run) throw new Error("The edited message could not be queued.");
      startWork(conversationId, session.user.id);
      return Response.json({ ok: true, edited: true, run: { id: run.id, status: run.status, mode: run.mode, objective: run.objective, revision: run.revision } }, { status: 202 });
    }
    const photos = requestedImages.length
      ? await persistAiSalesSourcePhotos({ user: session.user, conversationId, images: requestedImages }) : [];
    const attachments = [...photos, ...documents];
    let run;
    let continued = false;
    try {
      run = await steerAiRun({ user: session.user, conversationId, instruction: objective, attachments, workspaceScope });
      continued = Boolean(run);
      if (!run) run = await enqueueAiRun({ user: session.user, conversationId, objective, mode: payload.mode || "assistant", attachments, workspaceScope });
    } catch (error) {
      await removeAiSalesPhotos({ user: session.user, conversationId, photoIds: photos.map((item) => item.id) }).catch(() => null);
      throw error;
    }
    if (["queued","running"].includes(run.status)) startWork(conversationId, session.user.id);
    return Response.json({ ok: true, continued, run: { id: run.id, status: run.status, mode: run.mode, objective: run.objective, revision: run.revision } }, { status: 202 });
  } catch (error) {
    if (!error.status) console.error("AI run request failed", { method: request.method, code: error.code || "AI_RUN_REQUEST_FAILED" });
    return Response.json({ error: error.status ? error.message : "Unable to manage AI work." }, { status: error.status || 500 });
  }
}

const path = "/api/ai/conversations/[conversationId]/runs";
export const GET = withPageAcl(path, "GET", handle);
export const POST = withPageAcl(path, "POST", handle);
export const PATCH = withPageAcl(path, "PATCH", handle);
