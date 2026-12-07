"use client";
import { useChatAutoScroll } from "@/components/chat/useChatAutoScroll";
import {subscribeLiveUpdates} from "@/lib/client/live-updates";
import { RelationshipPopover } from "@/components/dashboard/relationships/RelationshipPopover";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

function formatDateTime(value) {
  if (!value) return "-";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "-";
  return parsed.toLocaleString();
}

function senderLabel(message) {
  if (message?.senderRole === "staff") return "Staff";
  return "Visitor";
}

export function LiveChatTab({ canConvertCustomer = false, canViewCustomers = false }) {
  const messageScrollRef = useChatAutoScroll();
  const [convertingId, setConvertingId] = useState("");
  const [convertedCustomers, setConvertedCustomers] = useState({});
  const [conversionError, setConversionError] = useState(null);
  const [conversations, setConversations] = useState([]);
  const [selectedConversation, setSelectedConversation] = useState(null);
  const [messages, setMessages] = useState([]);
  const [selectedConversationId, setSelectedConversationId] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [replyDraft, setReplyDraft] = useState("");
  const [sendingReply, setSendingReply] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [typingStaff, setTypingStaff] = useState([]);
  const [currentStaffUserId, setCurrentStaffUserId] = useState("");

  const hasLoadedRef = useRef(false);
  const lastMessageIdRef = useRef("");
  const lastMessageConversationIdRef = useRef("");
  const latestRequestIdRef = useRef(0);
  const snapshotFingerprintRef = useRef("");
  const snapshotRequestsRef = useRef(0);

  const customerId = convertedCustomers[selectedConversationId] || selectedConversation?.customerId;

  async function handleConvertCustomer() {
    const conversationId = selectedConversationId;
    if (!canConvertCustomer || convertingId || !conversationId) return;
    setConvertingId(conversationId);
    setConversionError(null);
    try {
      const response = await fetch("/api/dashboard/live-chat/convert", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId }),
      });
      const data = await response.json();
      if (!response.ok || !data.customerId) throw new Error(data.error || "Unable to create customer.");
      setConvertedCustomers((current) => ({ ...current, [conversationId]: data.customerId }));
    } catch (error) {
      setConversionError({ conversationId, message: error.message || "Unable to create customer." });
    } finally {
      setConvertingId("");
    }
  }

  const openCount = useMemo(() => conversations.filter((conversation) => conversation.status === "open").length, [conversations]);
  const unreadCount = useMemo(() => conversations.filter((conversation) => conversation.unreadForStaff).length, [conversations]);

  const loadSnapshot = useCallback(async ({ conversationId = "", silent = false, throwOnError = false } = {}) => {
    if (silent && snapshotRequestsRef.current) return false;
    snapshotRequestsRef.current += 1;
    const requestId = latestRequestIdRef.current + 1;
    latestRequestIdRef.current = requestId;
    if (!silent) {
      setLoading(true);
    }

    try {
      const params = new URLSearchParams();
      if (conversationId) params.set("conversationId", conversationId);
      const sameConversation = lastMessageConversationIdRef.current === String(conversationId || "");
      const afterMessageId = silent && sameConversation ? lastMessageIdRef.current : "";
      if (afterMessageId) params.set("afterMessageId", afterMessageId);
      const query = params.size ? `?${params.toString()}` : "";
      const response = await fetch(`/api/dashboard/live-chat${query}`, {
        cache: "no-store",
        headers: {
          Accept: "application/json",
        },
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(String(data?.error || "Unable to load live chat inbox."));
      }
      if (requestId !== latestRequestIdRef.current) return;

      setConversations(Array.isArray(data?.conversations) ? data.conversations : []);
      setSelectedConversation(data?.selectedConversation || null);
      setTypingStaff(Array.isArray(data?.typingStaff) ? data.typingStaff : []);
      setCurrentStaffUserId(String(data?.currentStaffUserId || ""));
      const nextMessages = Array.isArray(data?.messages) ? data.messages : [];
      const resolvedConversationId = String(data?.selectedConversationId || conversationId || "");
      lastMessageConversationIdRef.current = resolvedConversationId;
      if (nextMessages.length) lastMessageIdRef.current = String(nextMessages[nextMessages.length - 1]?.id || "");
      else if (!silent || !sameConversation) lastMessageIdRef.current = "";
      setMessages((current) => silent && sameConversation
        ? [...current, ...nextMessages.filter((message) => !current.some((item) => item.id === message.id))]
        : nextMessages);
      setError("");
      const fingerprint = JSON.stringify([data.conversations, data.selectedConversation, data.typingStaff]);
      const changed = snapshotFingerprintRef.current !== fingerprint || nextMessages.some(message => String(message.id) !== afterMessageId);
      snapshotFingerprintRef.current = fingerprint;

      const serverSelectedConversationId = String(data?.selectedConversationId || "").trim();
      if (serverSelectedConversationId !== String(conversationId || "").trim()) {
        setSelectedConversationId(serverSelectedConversationId);
      }
      return changed || Boolean(data.typingStaff?.length);
    } catch (loadError) {
      if (requestId !== latestRequestIdRef.current) return;
      setError(String(loadError?.message || "Unable to load live chat inbox."));
      if(throwOnError)throw loadError;
    } finally {
      snapshotRequestsRef.current -= 1;
      if (!silent && requestId === latestRequestIdRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!hasLoadedRef.current && !selectedConversationId) {
      const requested = new URLSearchParams(window.location.search).get("conversationId");
      if (requested && /^\d+$/.test(requested)) { setSelectedConversationId(requested); return; }
    }
    const silent = hasLoadedRef.current;
    loadSnapshot({ conversationId: selectedConversationId, silent });
    hasLoadedRef.current = true;
  }, [loadSnapshot, selectedConversationId]);

  useEffect(() => {
    if (!hasLoadedRef.current) return undefined;

    return subscribeLiveUpdates(() => loadSnapshot({ conversationId: selectedConversationId, silent: true, throwOnError: true }),{feature:'livechat'});
  }, [loadSnapshot, selectedConversationId]);

  useEffect(()=>{if(!typingStaff.length)return;const timer=setTimeout(()=>setTypingStaff([]),8000);return()=>clearTimeout(timer);},[typingStaff]);

  useEffect(() => {
    if (!selectedConversationId || !String(replyDraft || "").trim()) return undefined;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch("/api/dashboard/live-chat/typing", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ conversationId: selectedConversationId, isTyping: true }),
          signal: controller.signal,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(String(data?.error || "Unable to update typing status."));
        setTypingStaff(Array.isArray(data?.typingStaff) ? data.typingStaff : []);
      } catch (typingError) {
        if (typingError?.name !== "AbortError") setError(String(typingError?.message || "Unable to update typing status."));
      }
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [loadSnapshot, replyDraft, selectedConversationId]);

  const otherTypingStaff = typingStaff.filter((staff) => staff.userId !== currentStaffUserId);

  async function handleSendReply(event) {
    event.preventDefault();

    const message = String(replyDraft || "").trim();
    if (!message || !selectedConversationId || sendingReply) return;

    setSendingReply(true);

    try {
      const response = await fetch("/api/dashboard/live-chat/message", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          conversationId: selectedConversationId,
          message,
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(String(data?.error || "Unable to send reply."));
      }

      setReplyDraft("");
      await loadSnapshot({ conversationId: selectedConversationId, silent: true });
    } catch (sendError) {
      setError(String(sendError?.message || "Unable to send reply."));
    } finally {
      setSendingReply(false);
    }
  }

  async function handleStatusUpdate(nextStatus) {
    if (!selectedConversationId || updatingStatus) return;

    setUpdatingStatus(true);

    try {
      const response = await fetch("/api/dashboard/live-chat/conversation", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          conversationId: selectedConversationId,
          status: nextStatus,
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(String(data?.error || "Unable to update conversation status."));
      }

      await loadSnapshot({ conversationId: selectedConversationId, silent: true });
    } catch (statusError) {
      setError(String(statusError?.message || "Unable to update conversation status."));
    } finally {
      setUpdatingStatus(false);
    }
  }

  return (
    <section className="space-y-4">
      {error ? (
        <p className="rounded-2xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-[300px_1fr]">
        <aside className="overflow-hidden rounded-3xl border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-600">Conversations</p>
          </div>

          <div className="max-h-[620px] overflow-y-auto">
            {conversations.length === 0 ? (
              <p className="px-4 py-6 text-sm text-slate-500">No conversations yet.</p>
            ) : (
              conversations.map((conversation) => {
                const active = conversation.id === selectedConversationId;
                return (
                  <button
                    key={conversation.id}
                    type="button"
                    onClick={() => {
                      if (conversation.id === selectedConversationId) return;
                      setSelectedConversationId(conversation.id);
                      setSelectedConversation(null);
                      setMessages([]);
                      setTypingStaff([]);
                      setReplyDraft("");
                      lastMessageIdRef.current = "";
                      lastMessageConversationIdRef.current = "";
                    }}
                    className={`block w-full border-b border-slate-200 px-4 py-3 text-left transition last:border-b-0 ${
                      active ? "bg-[#f8f2e3]" : "bg-white hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-sm font-semibold text-slate-900">{conversation.visitorName}</p>
                      <span
                        className={`inline-flex items-center rounded-full border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                          conversation.status === "open"
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                            : "border-slate-300 bg-slate-100 text-slate-600"
                        }`}
                      >
                        {conversation.status}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">{conversation.visitorPhone}</p>
                    <p className="mt-1 line-clamp-2 text-xs text-slate-500">{conversation.lastMessagePreview || "No messages yet."}</p>
                    <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                      <span>{formatDateTime(conversation.lastMessageAt)}</span>
                      {conversation.unreadForStaff ? (
                        <span className="inline-flex h-2.5 w-2.5 rounded-full bg-[#D1B064]" aria-label="Unread" />
                      ) : null}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white">
          {selectedConversation ? (
            <>
              <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
                <div>
                  <RelationshipPopover type="live_chat" id={String(selectedConversation.id)}><p className="text-sm font-semibold text-slate-900">{selectedConversation.visitorName}</p></RelationshipPopover>
                  <p className="text-xs text-slate-600">{selectedConversation.visitorPhone}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {customerId && canViewCustomers ? (
                    <a href={`/dashboard?tab=customers&customerId=${encodeURIComponent(customerId)}`} className="inline-flex min-h-9 items-center rounded-full border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800">Open customer</a>
                  ) : !customerId && canConvertCustomer ? (
                    <button type="button" onClick={handleConvertCustomer} disabled={Boolean(convertingId)} className="inline-flex min-h-9 items-center rounded-full border border-[#D1B064] bg-[#FFF8E5] px-3 text-xs font-semibold text-[#765513] disabled:opacity-50">
                      {convertingId === selectedConversationId ? "Converting…" : "Convert to customer"}
                    </button>
                  ) : null}
                  {selectedConversation.status === "open" ? (
                    <button
                      type="button"
                      onClick={() => handleStatusUpdate("closed")}
                      disabled={updatingStatus}
                      className="inline-flex min-h-8 items-center rounded-full border border-rose-200 bg-rose-50 px-2.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-70"
                    >
                      Close
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleStatusUpdate("open")}
                      disabled={updatingStatus}
                      className="inline-flex min-h-8 items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-70"
                    >
                      Reopen
                    </button>
                  )}
                </div>
              </header>

              {conversionError?.conversationId === selectedConversationId && <p role="alert" className="px-4 py-2 text-sm text-rose-700">{conversionError.message}</p>}
              <div ref={messageScrollRef} className="max-h-[440px] space-y-3 overflow-y-auto bg-[#edf1f7] px-4 py-4">
                {messages.length === 0 ? (
                  <p className="text-sm text-slate-500">No messages in this conversation yet.</p>
                ) : (
                  messages.map((message) => {
                    const isStaff = message.senderRole === "staff";
                    return (
                      <article
                        key={message.id}
                        className={`max-w-[88%] px-3 py-2 ${
                          isStaff
                            ? "ml-auto rounded-[18px] rounded-br-[6px] bg-[#D1B064] text-white"
                            : "mr-auto rounded-[18px] rounded-bl-[6px] bg-white text-slate-900"
                        }`}
                      >
                        <p className="whitespace-pre-wrap break-words text-sm leading-5">{message.message}</p>
                        <p className={`mt-1 text-[11px] ${isStaff ? "text-white/85" : "text-slate-500"}`}>
                          {senderLabel(message)} · {formatDateTime(message.createdAt)}
                        </p>
                      </article>
                    );
                  })
                )}
              </div>

              <form onSubmit={handleSendReply} className="border-t border-slate-200 px-4 py-3">
                {otherTypingStaff.length ? (
                  <p className="mb-2 text-xs font-semibold text-amber-700">{otherTypingStaff.map((staff) => staff.name).join(", ")} {otherTypingStaff.length === 1 ? "is" : "are"} typing…</p>
                ) : null}
                {selectedConversation.status !== "open" ? (
                  <p className="mb-2 text-xs text-slate-600">This conversation is closed. Reopen it to send a reply.</p>
                ) : null}
                <textarea
                  value={replyDraft}
                  onChange={(event) => setReplyDraft(event.target.value)}
                  placeholder="Type your reply..."
                  className="min-h-[90px] w-full rounded-2xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-[#D1B064]"
                  disabled={selectedConversation.status !== "open" || sendingReply}
                />
                <div className="mt-2 flex justify-end">
                  <button
                    type="submit"
                    disabled={selectedConversation.status !== "open" || sendingReply}
                    className="inline-flex min-h-10 items-center rounded-full bg-[#D1B064] px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-70"
                  >
                    {sendingReply ? "Sending..." : "Send Reply"}
                  </button>
                </div>
              </form>
            </>
          ) : (
            <div className="px-4 py-12 text-center text-sm text-slate-500">Select a conversation to view and reply.</div>
          )}
        </section>
      </div>
    </section>
  );
}
