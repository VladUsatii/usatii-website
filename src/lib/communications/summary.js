import "server-only";
import { summarizeCallTranscript } from "@/lib/communications/call-ai";

function compactLines(value) {
  return String(value || "")
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function splitSentences(value) {
  return String(value || "")
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

function dedupe(values) {
  return [...new Set(values.filter(Boolean))];
}

function extractMentions(text) {
  const source = String(text || "");
  const dateMatches = source.match(/\b(?:\d{1,2}[:.]\d{2}\s?(?:AM|PM|am|pm)|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)|(?:January|February|March|April|May|June|July|August|September|October|November|December))\b/g) || [];
  const locationMatches = source.match(/\b(?:data center|server room|warehouse|office|client site|pickup location|store)\b/gi) || [];
  const invoiceMatches = source.match(/\b(?:invoice\s*(?:#|number)?\s*[:\-]?\s*[A-Za-z0-9-]+)\b/gi) || [];

  return {
    mentionedDates: dedupe(dateMatches.map((match) => match.trim())),
    mentionedLocations: dedupe(locationMatches.map((match) => match.trim())),
    mentionedInvoiceNumbers: dedupe(invoiceMatches.map((match) => match.trim())),
  };
}

function deriveNextSteps(lines) {
  const nextStepHints = ["will", "follow up", "send", "confirm", "call", "text", "share", "provide", "remind", "schedule"];
  const normalized = lines
    .filter((line) => nextStepHints.some((hint) => line.toLowerCase().includes(hint)))
    .slice(0, 4)
    .map((line) => line.replace(/^[-*•]\s*/, ""));

  return normalized.length > 0 ? normalized : [];
}

export function buildSummaryFromText(text) {
  const lines = compactLines(text);
  const sentences = splitSentences(text);
  const summaryBullets = dedupe([
    ...lines.slice(0, 4).map((line) => line.replace(/^[-*•]\s*/, "")),
    ...sentences.slice(0, 4),
  ]).slice(0, 4);

  const nextSteps = deriveNextSteps([...lines, ...sentences]);
  const mentions = extractMentions(text);
  const confidence = summaryBullets.length >= 3 ? "high" : summaryBullets.length >= 1 ? "medium" : "low";

  return {
    summaryBullets,
    nextSteps,
    mentionedDates: mentions.mentionedDates,
    mentionedLocations: mentions.mentionedLocations,
    mentionedInvoiceNumbers: mentions.mentionedInvoiceNumbers,
    confidence,
  };
}

export async function generateCallSummary({ transcriptText = "", notesText = "", threadContextText = "" } = {}) {
  const sourceText = [String(transcriptText || "").trim(), String(notesText || "").trim(), String(threadContextText || "").trim()]
    .filter(Boolean)
    .join("\n\n");

  if (!sourceText) {
    return {
      summaryBullets: [],
      nextSteps: [],
      mentionedDates: [],
      mentionedLocations: [],
      mentionedInvoiceNumbers: [],
      confidence: "low",
    };
  }

  const generated=await summarizeCallTranscript(sourceText);
  return {
    summaryBullets:generated.summaryBullets,
    nextSteps:generated.nextSteps,
    salesGuidance:generated.salesGuidance,
    missingInformation:generated.missingInformation,
    mentionedDates:[],
    mentionedLocations:[],
    mentionedInvoiceNumbers:[],
    confidence:"high",
  };
}
