"use client";

import styles from "./NotificationInbox.module.css";
import { Check } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

function formatDateTime(value) {
  if (!value) return "";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function notificationTitle(eventType) {
  if (eventType === "library_file_signed") return "Library file signed";
  const type = String(eventType || "").trim().toLowerCase();
  if (/^employee_clock_(in|out)$/.test(type)) return "Clock activity";
  if (type.includes("ai_response") || type.includes("assistant_response") || type.includes("sales_expert_response")) {
    return "Sales Expert replied";
  }
  if (type.includes("lead") || type.includes("inquiry") || type.includes("contact_request")) return "New customer inquiry";
  if (type.includes("live_chat")) return "New live chat message";
  if (type.includes("communication") || type.includes("message")) return "New message";
  if (type.includes("appointment")) return "Appointment update";
  if (type.includes("inventory")) return "Inventory update";
  if (type === "accounting_mention") return "You were mentioned in Accounting";
  if (type === "workflow_assignment") return "You were assigned an item in Work";
  if (type === "workflow_mention") return "You were mentioned in Work";
  if (type.includes("workflow") || type.includes("task")) return "Task update";
  if (type.includes("collaboration_wave")) return "Someone waved";
  if (type.includes("profile")) return "Profile updated";
  if (type.includes("permission") || type.includes("reentry") || type.includes("admin")) return "Account updated";
  if (type.includes("library")) return "Library updated";
  if (type.includes("learning") || type.includes("academy")) return "Training update";
  return "Update";
}

function cleanNotificationText(value) {
  return String(value || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/```[\s\S]*$/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/[*_~`>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isDiagnostic(item) {
  const type = String(item?.eventType || "").toLowerCase();
  const source = String(item?.fieldDiff?.source || "").toLowerCase();
  const summary = String(item?.summary || "").toLowerCase();
  return type.includes("notification_test")
    || source.includes("notification_diagnostic")
    || summary.includes("notification diagnostics");
}

function notificationIdentity(item) {
  const workflowId = item?.fieldDiff?.workflowNotificationId || item?.sourceId;
  if (workflowId) return `workflow:${workflowId}`;
  const diff = item?.fieldDiff && typeof item.fieldDiff === "object" ? item.fieldDiff : {};
  const entityId = diff.eventId
    || diff.inquiryId
    || diff.messageId
    || diff.appointmentId
    || diff.fileId
    || diff.assignmentId
    || "";
  if (entityId) return `${String(item?.eventType || "")}:${String(entityId)}`;
  return `${String(item?.eventType || "")}:${cleanNotificationText(item?.summary).toLowerCase()}`;
}

function notificationDestination(item) {
  const diff = item.fieldDiff || {};
  if (item.eventType === "workflow_mention" && diff.boardId && diff.threadId) {
    const target = diff.rowId ? `item:${diff.rowId}` : `board:${diff.boardId}`;
    const params = new URLSearchParams({ tab: "workflow", board: diff.boardId, target, thread: diff.threadId });
    if (diff.updateId) params.set("update", diff.updateId);
    return `/dashboard?${params}`;
  }
  const link = [item.deepLink, diff.webDeepLink, diff.url].find(value =>
    typeof value === "string" && /^\/(dashboard|account)(?:[/?#]|$)/.test(value) && !/[\\\s]/.test(value));
  if (link) return link;
  if (item.eventType === "timecard_paypal_due") {
    return "/dashboard?tab=time&timeView=team&employeeView=payout" + (/^\d+$/.test(diff.personId) ? "&employeeId=" + diff.personId : "&timecardInvoice=1");
  }
  if (/^employee_clock_/.test(item.eventType)) {
    return "/dashboard?tab=time&timeView=team" + (/^\d+$/.test(diff.personId) ? "&employeeId=" + diff.personId : "");
  }
  if (item.eventType === "timecard_paypal_paid") return "/dashboard?tab=time&timeView=mine";
  const type = String(item.eventType || "");
  if (/ai_response|assistant_response|sales_expert_response/.test(type)) return "/dashboard?tab=ai" + (diff.conversationId ? "&aiConversationId=" + encodeURIComponent(diff.conversationId) : "");
  if (type === "customer_assigned" && diff.customerId) return "/dashboard?tab=customers&customerId=" + encodeURIComponent(diff.customerId);
  if (type === "appointment_contact_request") return "/dashboard?tab=scheduling&leadType=appointments";
  if (/live_chat/.test(type)) return "/dashboard?tab=scheduling&leadType=live-chat" + (diff.conversationId ? "&conversationId=" + encodeURIComponent(diff.conversationId) : "");
  if (/lead|inquiry|contact_request/.test(type)) return "/dashboard?tab=scheduling&leadType=leads";
  const tabs = [[/appointment/, "appointments-calendar"], [/message|communication/, "communications"], [/library/, "library"], [/workflow|task/, "workflow"], [/inventory/, "inventory"], [/learning|academy/, "learning"]];
  const tab = diff.targetTab || tabs.find(([pattern]) => pattern.test(type))?.[1];
  return tab ? "/dashboard?tab=" + encodeURIComponent(tab) : "";
}

export function prepareNotifications(items = []) {
  const seen = new Set();
  const prepared = [];

  for (const item of Array.isArray(items) ? items : []) {
    if (!item || isDiagnostic(item)) continue;
    const identity = notificationIdentity(item);
    if (seen.has(identity)) continue;
    seen.add(identity);


    prepared.push({
      ...item,
      deepLink: item.eventType === "library_file_signed" && /^\d+$/.test(item.fieldDiff?.fileId)
        ? `/dashboard?tab=library&signLibraryFile=${encodeURIComponent(item.fieldDiff.fileId)}`
        : ["workflow_assignment","accounting_mention"].includes(item.eventType) && String(item.fieldDiff?.webDeepLink || "").startsWith("/dashboard?") ? item.fieldDiff.webDeepLink : notificationDestination(item),
      displayTitle: item.displayTitle || notificationTitle(item.eventType),
      displayText: cleanNotificationText(item.displayText || item.summary || item.eventType),
    });
  }

  return prepared;
}

export function AccountChangeLogPanel({ refreshKey = 0, onNotificationsSeen } = {}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [items, setItems] = useState([]);

  useEffect(() => {
    let cancelled = false;

    async function load({ background = false } = {}) {
      if (!background) setLoading(true);
      setError("");
      try {
        const [response, workFlowResponse] = await Promise.all([
          fetch("/api/account/change-log", { cache: "no-store", headers: { Accept: "application/json" } }),
          fetch("/api/work-flow/v1/notifications?limit=100", { cache: "no-store", headers: { Accept: "application/json" } }),
        ]);
        const data = await response.json().catch(() => ({}));
        const workFlowData = await workFlowResponse.json().catch(() => ({}));
        if (!response.ok) throw new Error(String(data?.error || "Unable to load notifications."));
        if (!workFlowResponse.ok) throw new Error(String(workFlowData?.error?.message || "Unable to load Work notifications."));

        if (cancelled) return;

        const workFlowItems = (Array.isArray(workFlowData?.data?.notifications) ? workFlowData.data.notifications : []).map((item) => ({
          id: `workflow:${item.id}`,
          sourceId: item.id,
          eventType: `workflow_${item.eventType}`,
          displayTitle: item.title,
          displayText: item.preview,
          summary: item.preview,
          createdAt: item.createdAt,
          deepLink: String(item.deepLink || "").startsWith("/dashboard") ? item.deepLink : "",
        }));
        setItems([...(Array.isArray(data?.items) ? data.items : []), ...workFlowItems].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)));

        if (Number(data?.unreadCount || 0) > 0) {
          fetch("/api/account/change-log/ack", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
          }).then(result => {
            if (!cancelled && result.ok) onNotificationsSeen?.();
          }).catch(() => {});
        }
        const unreadWorkFlow = (workFlowData?.data?.notifications || []).filter((item) => !item.readAt);
        if (unreadWorkFlow.length) {
          const results = await Promise.allSettled(unreadWorkFlow.map((item) => fetch(`/api/work-flow/v1/notifications/${item.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "read" }) })));
          if (!cancelled && results.some((result) => result.status === "fulfilled" && result.value.ok)) onNotificationsSeen?.();
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(String(loadError?.message || "Unable to load notifications."));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    load();
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "hidden") load({ background: true });
    }, 15000);

    return () => {
      window.clearInterval(timer);
      cancelled = true;
    };
  }, [refreshKey, onNotificationsSeen]);

  const notifications = useMemo(() => prepareNotifications(items), [items]);

  return (
    <section>
      {loading ? <p className="px-1 py-3 text-sm text-slate-500">Loading notifications...</p> : null}
      {error ? <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p> : null}

      {!loading && !error && notifications.length === 0 ? (
        <div className="rounded-xl bg-slate-50 px-4 py-6 text-center">
          <p className="text-sm font-medium text-slate-800">You&apos;re all caught up.</p>
          <p className="mt-1 text-xs text-slate-500">New updates will appear here.</p>
        </div>
      ) : null}

      <div className="divide-y divide-slate-100">
        {notifications.map((item) => {
          const Row = item.deepLink ? "a" : "div";
          return (
          <article key={item.id}>
            <Row href={item.deepLink || undefined} aria-label={item.deepLink ? item.displayTitle : undefined} className={styles.row}>
              <div className={styles.heading}>
                <strong>{item.displayTitle}</strong>
                <time dateTime={item.createdAt || undefined}>{formatDateTime(item.createdAt)}</time>
              </div>
              {item.displayText && (
                <p className="line-clamp-2">{item.displayText}</p>
              )}
            </Row>
          </article>
          );
        })}
      </div>
      {!loading && !error && notifications.length > 0 && (
        <p className={styles.finish}>
          <Check aria-hidden="true" size={16} strokeWidth={2} />
          End of updates
        </p>
      )}
    </section>
  );
}
