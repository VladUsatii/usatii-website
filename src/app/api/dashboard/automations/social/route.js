import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import {
  reserveFile,
  writePart,
  finishFile,
  chunkSize,
} from "@/lib/automations/takeoff/files";
import { getRun } from "@/lib/automations/store";
import { randomUUID } from "node:crypto";
import { problem } from "@/lib/automations/definition";
import {
  reserveAsset,
  assetUrl,
  assetType,
  maxBytes,
} from "@/lib/automations/social/assets";

export const maxDuration = 300;
const path = "/api/dashboard/automations/social";
function route(method, handler) {
  return withPageAcl(path, method, async (request) => {
    try {
      return await handler(request, currentDashboardAcl().user);
    } catch (error) {
      return Response.json(
        {
          error: error.status
            ? error.message
            : "Social media storage is unavailable.",
        },
        { status: error.status || 503 },
      );
    }
  });
}
export const POST = route("POST", async (request, actor) => {
  const params = new URL(request.url).searchParams;
  if (params.has("finish"))
    return Response.json(await finishFile(actor, params.get("finish")));
  const data = await request.json();
  if (params.has("style")) {
    const { learnStyle } = await import("@/lib/automations/social/service");
    return Response.json({ notes: await learnStyle(actor, data) });
  }
  if (params.has("chunks")) {
    assetType(
      randomUUID() + "." + String(data.name).split(".").pop().toLowerCase(),
    );
    if (data.size > maxBytes) throw problem("Choose a file up to 64 MB.");
    return Response.json(
      await reserveFile(actor, data.name, data.size, { social: true }),
    );
  }
  return Response.json(await reserveAsset(actor, data));
});
export const PUT = route("PUT", async (request, actor) => {
  if (
    !request.headers.has("content-length") ||
    Number(request.headers.get("content-length")) > chunkSize
  )
    throw problem("Chunk too large.", 413);
  const params = new URL(request.url).searchParams;
  await writePart(
    actor,
    params.get("id"),
    Number(params.get("part")),
    Buffer.from(await request.arrayBuffer()),
  );
  return Response.json({ ok: true });
});
export const GET = route("GET", async (request, actor) => {
  const params = new URL(request.url).searchParams;
  if(params.has("browserLogin")){
    const {loginView}=await import('@/lib/automations/social/browser-delivery');
    return Response.redirect(await loginView(actor,params.get("run")),307);
  }
  const file = params.get("file");
  let owner = actor;
  if (params.has("run")) {
    const run = await getRun(params.get("run"));
    if (
      run.data_expired_at ||
      (String(run.actor_id) !== String(actor.id) && !actor.isOwner)
    )
      throw problem("Run access denied.", 403);
    const packages = run.definition.nodes
      .filter((node) =>
        ["social_render", "social_deliver"].includes(node.config?.action),
      )
      .map((node) => run.state.steps?.[node.id]);
    if (run.state.review?.kind === "social") packages.push(run.state.review);
    if (
      !packages.some(
        (pkg) => Array.isArray(pkg?.files) && pkg.files.includes(file),
      )
    )
      throw problem("Media is unavailable for this run.", 404);
    owner = { id: run.actor_id };
  }
  return Response.redirect(
    await assetUrl(owner, file, params.has("download")),
    307,
  );
});
