import "server-only";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { playgroundContext } from "@/lib/playground/context";
import { getBrowserExecutionProvider } from "@/lib/ai/browser/provider";
import { problem } from "../definition";
import { assetUrl } from "./assets";
import { deliver } from "./instagram-composer";

export const instagramHandle = String(process.env.USATII_INSTAGRAM_HANDLE || "").trim().replace(/^@/, "");
let ready;
async function database() {
  if (playgroundContext()?.mode === "playground")
    throw problem("Use the company workspace for Instagram publishing.");
  const sql = getWorkFlowSql();
  ready ??= (async () => {
    await sql`CREATE TABLE IF NOT EXISTS automation_social_uploads (
      id uuid PRIMARY KEY, run_id text NOT NULL REFERENCES automation_runs(id) ON DELETE CASCADE,
      operation_id text NOT NULL, owner_id text NOT NULL, package text, status text NOT NULL DEFAULT 'queued',
      lease uuid, expires timestamptz, permalink text, created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(run_id,operation_id))`;
    await sql`CREATE TABLE IF NOT EXISTS automation_social_profiles (
      handle text PRIMARY KEY, context_id text, session_id text, job_id uuid, lease uuid, expires timestamptz)`;
  })().catch((err) => {
    ready = null;
    throw err;
  });
  await ready;
  return sql;
}
const wait = (message, needsLogin = false) => ({
  __automationWait: true,
  seconds: 30,
  progress: { operation: "social", message, needsLogin },
});
const uncertain = () =>
  Object.assign(
    problem(
      "Chrome started sharing this post. Verify the result on Instagram before retrying.",
    ),
    { uncertain: true },
  );
export async function browserDelivery({
  run,
  operationId,
  actor,
  files,
  caption,
}) {
  if (!instagramHandle) throw problem("Configure a USATII Instagram account before publishing.");
  const sql = await database();
  const [job] =
    await sql`INSERT INTO automation_social_uploads(id,run_id,operation_id,owner_id) VALUES(${randomUUID()},${run.id},${operationId},${String(actor.id)})
    ON CONFLICT(run_id,operation_id) DO UPDATE SET operation_id=EXCLUDED.operation_id RETURNING *,expires>now() AS active`;
  if (job.status === "done")
    return { files, caption, permalink: job.permalink };
  if (job.status === "uncertain" || (job.status === "sharing" && !job.active))
    throw uncertain();
  if (["sharing", "working"].includes(job.status) && job.active)
    return wait("Chrome is preparing the approved post.");
  const lease = randomUUID();
  // One signed-in profile per account, exclusively held through the remote session's lifetime.
  const [profile] =
    await sql`INSERT INTO automation_social_profiles(handle,job_id,lease,expires)
    VALUES(${instagramHandle},${job.id},${lease},now()+interval '11 minutes')
    ON CONFLICT(handle) DO UPDATE SET job_id=EXCLUDED.job_id,lease=EXCLUDED.lease,
      session_id=CASE WHEN automation_social_profiles.job_id=EXCLUDED.job_id AND automation_social_profiles.expires>now() THEN automation_social_profiles.session_id END,
      expires=EXCLUDED.expires
    WHERE automation_social_profiles.expires IS NULL OR automation_social_profiles.expires<=now() OR
      (automation_social_profiles.job_id=EXCLUDED.job_id AND automation_social_profiles.lease IS NULL)
    RETURNING *`;
  if (!profile) return wait("Waiting for the hosted Instagram profile.");
  let provider,
    browser,
    sessionId = profile.session_id,
    keepSession = false,
    sharing = false;
  try {
    provider = getBrowserExecutionProvider();
    let contextId = profile.context_id;
    if (!contextId) {
      contextId = (await provider.createContext()).id;
      await sql`UPDATE automation_social_profiles SET context_id=${contextId} WHERE handle=${instagramHandle} AND lease=${lease}`;
    }
    let connectUrl;
    if (!sessionId) {
      const session = await provider.createSession({
        contextId,
        timeoutSeconds: 600,
        recordSession: false,
      });
      sessionId = session.id;
      connectUrl = session.connectUrl;
      await sql`UPDATE automation_social_profiles SET session_id=${sessionId} WHERE handle=${instagramHandle} AND lease=${lease}`;
    }
    browser = await chromium.connectOverCDP(
      connectUrl || provider.getConnectUrl(sessionId),
      { timeout: 30000 },
    );
    const context = browser.contexts()[0];
    const page =
      context
        .pages()
        .find((p) => p.url().startsWith("https://www.instagram.com/")) ||
      context.pages()[0] ||
      (await context.newPage());
    const media = await Promise.all(
      files.map(async (id) => ({ id, url: await assetUrl(actor, id) })),
    );
    let permalink;
    await deliver(
      context,
      page,
      {
        handle: instagramHandle,
        caption,
        files: media,
        resumingLogin: Boolean(profile.session_id),
      },
      async (action, data = {}) => {
        if (action === "choose") {
          const { chooseComposerControl } = await import("./service");
          return chooseComposerControl(data.controls);
        }
        if (action === "share") {
          const [claim] =
            await sql`UPDATE automation_social_uploads j SET status='sharing',lease=${lease},expires=now()+interval '5 minutes'
          WHERE id=${job.id} AND status IN ('queued','working','login') AND EXISTS
          (SELECT 1 FROM automation_social_profiles WHERE handle=${instagramHandle} AND lease=${lease} AND expires>now()) AND EXISTS
          (SELECT 1 FROM automation_runs WHERE id=j.run_id AND lease_token=${run.lease_token} AND lease_until>now() AND status IN ('queued','running','waiting','retrying') AND NOT pause_requested AND NOT cancel_requested) RETURNING id`;
          if (!claim) throw problem("This run is no longer ready to share.");
          sharing = true;
        }
        if (action === "done") {
          if (
            !/^https:\/\/www\.instagram\.com\/(?:p|reel)\/[\w-]+\/$/.test(
              data.permalink,
            )
          )
            throw uncertain();
          const [done] =
            await sql`UPDATE automation_social_uploads SET status='done',permalink=${data.permalink},package=NULL WHERE id=${job.id} AND status='sharing' AND lease=${lease} RETURNING permalink`;
          if (!done) throw uncertain();
          permalink = done.permalink;
        }
      },
    );
    return { files, caption, permalink };
  } catch (error) {
    if (sharing) {
      await sql`UPDATE automation_social_uploads SET status='uncertain' WHERE id=${job.id} AND lease=${lease} AND status='sharing'`;
      throw uncertain();
    }
    if (error.login) {
      await sql`UPDATE automation_social_uploads SET status='login' WHERE id=${job.id} AND status IN ('queued','working','login')`;
      keepSession = true;
      return wait(
        "Instagram needs verification in the hosted Chrome session.",
        true,
      );
    }
    if (profile.session_id && !browser)
      return wait("Reconnecting to the hosted Instagram profile.");
    throw problem(
      "Hosted Chrome could not prepare the upload. Check the browser service and resume this run.",
    );
  } finally {
    await browser?.close().catch(() => {});
    let releasePending = false;
    if (provider && sessionId && !keepSession) {
      try {
        await provider.terminateSession(sessionId);
      } catch {
        releasePending = true;
      }
    }
    await sql`UPDATE automation_social_profiles SET lease=NULL,
      job_id=CASE WHEN ${keepSession} THEN job_id END, session_id=CASE WHEN ${keepSession} THEN session_id END,
      expires=CASE WHEN ${releasePending} THEN expires WHEN ${keepSession} THEN now()+interval '10 minutes' ELSE now()+interval '8 seconds' END WHERE handle=${instagramHandle} AND lease=${lease}`;
  }
}
export async function loginView(actor, runId) {
  const sql = await database();
  const [profile] =
    await sql`SELECT p.session_id FROM automation_social_profiles p JOIN automation_social_uploads j ON j.id=p.job_id
    JOIN automation_runs r ON r.id=j.run_id WHERE j.run_id=${runId} AND j.status='login' AND r.status IN ('running','waiting','queued')
    AND p.expires>now() AND (j.owner_id=${String(actor.id)} OR ${Boolean(actor.isOwner)})`;
  if (!profile?.session_id)
    throw problem("The hosted verification session is unavailable.", 404);
  const { url } = await getBrowserExecutionProvider().getLiveView(
    profile.session_id,
  );
  if (!url) throw problem("The hosted verification session has expired.", 409);
  return url;
}
export async function retryConfirmedUpload(runId, operationId) {
  const sql = await database();
  await sql`UPDATE automation_social_uploads SET status='queued',lease=NULL,expires=NULL WHERE run_id=${runId} AND operation_id=${operationId} AND (status='uncertain' OR (status='sharing' AND expires<now()))`;
}
