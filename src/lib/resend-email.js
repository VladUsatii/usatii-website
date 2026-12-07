import { playgroundContext } from "@/lib/playground/context";
import "server-only";

function getConfig() {
  if (playgroundContext()?.mode === "playground") return { apiKey: "playground", from: "Rebuildit Playground <hello@example.test>", replyTo: null };
  const apiKey = String(process.env.RESEND_API_KEY || "").trim();
  const from = String(process.env.RESEND_FROM_EMAIL || "").trim();
  const replyTo = String(process.env.RESEND_REPLY_TO || "").trim();
  return {
    apiKey,
    from,
    replyTo: replyTo || null,
  };
}

function escapeEmailHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export async function sendEmailViaResend({ to, subject, html, text, replyTo = null, scheduledAt = null, attachments = [], idempotencyKey = null } = {}) {
  const config = getConfig();
  const normalizedTo = (Array.isArray(to) ? to : [to]).map((value) => String(value || "").trim()).filter(Boolean);
  const normalizedSubject = String(subject || "").trim();

  if (!config.apiKey || !config.from || normalizedTo.length === 0 || !normalizedSubject) {
    return {
      ok: false,
      error: "Email provider is not configured.",
    };
  }

  const payload = {
    from: config.from,
    to: normalizedTo,
    subject: normalizedSubject,
    html: String(html || "").trim() || undefined,
    text: String(text || "").trim() || undefined,
    reply_to: replyTo || config.replyTo || undefined,
    scheduled_at: scheduledAt || undefined,
    attachments: attachments.length ? attachments : undefined,
  };

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body: JSON.stringify(payload),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return {
        ok: false,
        error: String(data?.message || data?.error || "Failed to send email."),
      };
    }

    return {
      ok: true,
      id: String(data?.id || ""),
    };
  } catch (error) {
    return {
      ok: false,
      error: String(error?.message || "Failed to send email."),
    };
  }
}


export async function cancelScheduledEmailViaResend(emailId) {
  const config = getConfig();
  const id = String(emailId || "").trim();
  if (!config.apiKey || !id) return { ok: false, error: "Email provider or scheduled email id is missing." };
  try {
    const response = await fetch(`https://api.resend.com/emails/${encodeURIComponent(id)}/cancel`, { method: "POST", headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" } });
    const data = await response.json().catch(() => ({}));
    return response.ok ? { ok: true, id: String(data?.id || id) } : { ok: false, error: String(data?.message || data?.error || "Unable to cancel scheduled email.") };
  } catch (error) { return { ok: false, error: String(error?.message || "Unable to cancel scheduled email.") }; }
}


export function buildAiConversationInviteEmail({inviterName,conversationTitle,permissionLabel,chatUrl}={}){
  const safeInviter=String(inviterName||"A USATII teammate").trim();
  const safeTitle=String(conversationTitle||"USATII AI chat").trim();
  const safePermission=String(permissionLabel||"view").trim();
  const safeUrl=String(chatUrl||"").trim();
  const subject=`${safeInviter} shared an AI chat with you`;
  const text=[`${safeInviter} invited you to ${safePermission} “${safeTitle}”.`,"",`Open the shared chat: ${safeUrl}`,"","Sign in with this email address. The chat stays private to its owner and explicitly invited collaborators."].join("\n");
  const html=`<div style="font-family:Arial,Helvetica,sans-serif;line-height:1.5;color:#111;max-width:560px;margin:0 auto;padding:24px"><h2 style="margin:0 0 12px">A chat was shared with you</h2><p><strong>${escapeEmailHtml(safeInviter)}</strong> invited you to ${escapeEmailHtml(safePermission)} <strong>${escapeEmailHtml(safeTitle)}</strong>.</p><p><a href="${escapeEmailHtml(safeUrl)}" style="display:inline-block;padding:10px 14px;background:#d1b064;color:#000;text-decoration:none;font-weight:700;border-radius:4px">Open shared chat</a></p><p style="color:#555;font-size:13px">Sign in with this email address. Only the owner and explicitly invited collaborators can access this chat.</p></div>`;
  return {subject,text,html};
}

