import "server-only";

import { createAiExport, getAiConversationForUser, getAiMessageForUser, listAiMessages } from "@/lib/ai/store";
import { buildSalesConsultationPdf, parseLatestSalesUi } from "@/lib/sales-consultation-pdf";

function formatMessage(message) {
  const label = message.role === "assistant" ? "USATII AI" : "User";
  return `## ${label}\n\n${String(message.content || "").trim()}\n`;
}

export async function exportConversationMarkdown({ user, conversationId } = {}) {
  const conversation = await getAiConversationForUser({ user, conversationId });
  if (!conversation || !["owner","read","read_write"].includes(conversation.access||"owner")) return null;
  const messages = await listAiMessages({ user, conversationId, limit: 300 });
  const markdown = [
    `# ${conversation.title || "USATII AI Chat"}`,
    "",
    `Exported: ${new Date().toISOString()}`,
    `Conversation ID: ${conversation.id}`,
    "",
    ...messages.map(formatMessage),
  ].join("\n");

  await createAiExport({
    user,
    conversationId,
    exportType: "chat_markdown",
    payload: { markdown },
  });

  return {
    filename: `${conversation.title || "usatii-ai-chat"}`.replace(/[^a-z0-9_-]+/gi, "-").slice(0, 80) + ".md",
    contentType: "text/markdown; charset=utf-8",
    body: markdown,
  };
}

export async function exportMessageText({ user, messageId } = {}) {
  const message = await getAiMessageForUser({ user, messageId });
  if (!message) return null;
  await createAiExport({
    user,
    conversationId: message.conversationId,
    messageId: message.id,
    exportType: "response_text",
    payload: { text: message.content },
  });
  return {
    filename: `usatii-ai-response-${message.id}.txt`,
    contentType: "text/plain; charset=utf-8",
    body: message.content,
  };
}

export async function exportSalesConsultationPdf({user,conversationId}={}){
  const conversation=await getAiConversationForUser({user,conversationId});
  if(!conversation||!["owner","read","read_write"].includes(conversation.access||"owner"))return null;
  const messages=await listAiMessages({user,conversationId,limit:300});
  const structured=parseLatestSalesUi(messages);
  const fact={schema:"rebuildit.sales_consultation_fact.v1",conversationId:conversation.id,completedAt:new Date().toISOString(),customer:structured.customer||{},measurements:Array.isArray(structured.measurements)?structured.measurements:[],verification:Array.isArray(structured.verification)?structured.verification:[],tiers:Array.isArray(structured.tiers)?structured.tiers:[],estimates:Array.isArray(structured.estimates)?structured.estimates:[],materials:Array.isArray(structured.materials)?structured.materials:[],tasks:Array.isArray(structured.tasks)?structured.tasks:[],nextStep:structured.nextStep||null};
  const body=await buildSalesConsultationPdf({conversation,messages,fact,salesperson:user});
  await createAiExport({user,conversationId,exportType:"sales_consultation_pdf",payload:{fact}});
  return {filename:`${conversation.title||"sales-consultation"}`.replace(/[^a-z0-9_-]+/gi,"-").slice(0,70)+"-consultation.pdf",contentType:"application/pdf",body};
}
