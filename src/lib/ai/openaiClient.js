import "server-only";

import { getApiKey, openAIBaseUrl } from "@/lib/ai/openai-config";
import { verifyModelOrThrow } from "@/lib/ai/modelRegistry";

const OPENAI_UNAVAILABLE =
  "USATII AI is temporarily unavailable because OpenAI billing or the approved model is unavailable.";

function buildHeaders() {
  const headers = {
    Authorization: `Bearer ${getApiKey()}`,
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  };
  return headers;
}

function appendToolCallDelta(accumulator, toolCallDelta = {}) {
  const index = Number(toolCallDelta.index || 0);
  if (!accumulator[index]) {
    accumulator[index] = {
      id: "",
      type: "function",
      function: {
        name: "",
        arguments: "",
      },
    };
  }

  const current = accumulator[index];
  if (toolCallDelta.id) current.id = toolCallDelta.id;
  if (toolCallDelta.type) current.type = toolCallDelta.type;
  if (toolCallDelta.function?.name) current.function.name += toolCallDelta.function.name;
  if (toolCallDelta.function?.arguments) current.function.arguments += toolCallDelta.function.arguments;
}

function parseSsePayload(buffer, onData) {
  let remainder = buffer;
  let boundary = remainder.indexOf("\n\n");
  while (boundary !== -1) {
    const rawFrame = remainder.slice(0, boundary);
    remainder = remainder.slice(boundary + 2);
    const dataLines = rawFrame
      .split("\n")
      .map((line) => line.trimEnd())
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart());
    if (dataLines.length) onData(dataLines.join("\n"));
    boundary = remainder.indexOf("\n\n");
  }
  return remainder;
}

function salesExpertReasoningEffort() {
  return String(process.env.OPENAI_SALES_EXPERT_REASONING_EFFORT || "low").trim() || "low";
}

function assertCostWithinBudget(usage, modelId,options={}) {
  if (options.unlimitedCost === true) return;
  const cost = Number(usage?.cost || 0);
  const salesExpertModel = modelId === "openai/gpt-5-mini";
  const estimateCall=options.costProfile==="estimate";
  const maxCost = Math.max(
    0.001,
    Number(
      estimateCall
        ? process.env.OPENAI_ESTIMATE_MAX_COST_PER_MODEL_CALL_USD || 0.50
        : salesExpertModel
        ? process.env.OPENAI_SALES_EXPERT_MAX_COST_PER_MODEL_CALL_USD || 0.02
        : process.env.OPENAI_MAX_COST_PER_MODEL_CALL_USD || 0.05,
    ),
  );
  if (Number.isFinite(cost) && cost > maxCost) {
    throw Object.assign(new Error(`OpenAI model-call cost exceeded the configured $${maxCost.toFixed(3)} limit.`),{code:"OPENAI_COST_LIMIT"});
  }
}

export async function streamOpenAIChatCompletion({
  modelId,
  messages = [],
  tools = [],
  userId,
  sessionId,
  signal,
  onToken = () => {},
  onReasoning = () => {},
  emptyRetryCount = 0,
  timeoutMs,
  responseFormat,
  maxTokens = 4000,
  reasoningEffort,
  costProfile,
  toolChoice,
  unlimitedCost = false,
} = {}) {
  const metadata = await verifyModelOrThrow(modelId, { unlimitedCost });
  const baseUrl = openAIBaseUrl();
  const boundedTimeoutMs=Math.max(15000,Math.min(120000,Number(timeoutMs||process.env.OPENAI_MODEL_TIMEOUT_MS||45000)||45000));
  const timeoutSignal=AbortSignal.timeout(boundedTimeoutMs);
  const requestSignal=signal?AbortSignal.any([signal,timeoutSignal]):timeoutSignal;
  let response;
  try{
    response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: buildHeaders(),
    signal:requestSignal,
    body: JSON.stringify({
      model: metadata.id,
      messages,
      tools: tools.length ? tools : undefined,
      tool_choice: tools.length ? (toolChoice || "auto") : undefined,
      parallel_tool_calls: tools.length ? false : undefined,
      stream: true,
      user: userId ? `user_${userId}` : undefined,
      store: false,
      service_tier: "default",
      max_completion_tokens: Math.max(100,Math.min(Number(metadata.maxCompletionTokens)||65536, Number(maxTokens)||4000)),
      response_format: responseFormat,
      reasoning_effort: metadata.supportsReasoning ? (reasoningEffort || salesExpertReasoningEffort()) : undefined,
      stream_options: { include_usage: true },
    }),
    });
  }catch(error){
    if(timeoutSignal.aborted&&!signal?.aborted)throw Object.assign(new Error(`OpenAI model call timed out after ${Math.round(boundedTimeoutMs/1000)} seconds.`),{code:"OPENAI_TEMPORARY_FAILURE"});
    if(signal?.aborted)throw error;
    throw Object.assign(new Error("OpenAI connection failed before a response was received."),{code:"OPENAI_TEMPORARY_FAILURE",cause:error});
  }

  if (response.status === 402) {
    throw Object.assign(new Error(OPENAI_UNAVAILABLE),{code:"OPENAI_BILLING_UNAVAILABLE"});
  }
  if (!response.ok || !response.body) {
    const errorText = await response.text().catch(() => "");
    if (response.status === 404 && /no endpoints found that can handle the requested parameters/i.test(errorText)) {
      throw Object.assign(new Error("No provider supports the current model and request parameters."), {
        code: "OPENAI_MODEL_ROUTE_UNAVAILABLE", modelId: metadata.id,
      });
    }
    const error=new Error(errorText || `OpenAI request failed (${response.status}).`);
    error.code=response.status>=400&&response.status<500&&![408,429].includes(response.status)?"OPENAI_REQUEST_REJECTED":"OPENAI_TEMPORARY_FAILURE";
    throw error;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  let responseId = "";
  let finishReason = "";
  let usage = null;
  let streamError = "";
  const toolCallAccumulator = [];
  const reasoningDetails = [];

  const handlePayload = (payloadText) => {
    if (payloadText === "[DONE]") return;
    let payload;
    try {
      payload = JSON.parse(payloadText);
    } catch {
      return;
    }

    if (payload.id) responseId = payload.id;
    if (payload.usage) usage = payload.usage;
    if (payload.error) {
      streamError = String(payload.error?.message || payload.error || "OpenAI stream failed.");
      return;
    }
    const choice = payload.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason) finishReason = choice.finish_reason;
    const delta = choice.delta || {};
    if (typeof delta.content === "string" && delta.content) {
      content += delta.content;
      onToken(delta.content);
    }
    const deltaReasoningDetails = Array.isArray(delta.reasoning_details) ? delta.reasoning_details : [];
    reasoningDetails.push(...deltaReasoningDetails);
    const reasoningParts = deltaReasoningDetails.length
      ? deltaReasoningDetails.map((detail) => detail?.summary || detail?.text || "")
      : [delta.reasoning || delta.reasoning_content || ""];
    for (const reasoningPart of reasoningParts) {
      if (typeof reasoningPart === "string" && reasoningPart) onReasoning(reasoningPart);
    }
    for (const toolCallDelta of Array.isArray(delta.tool_calls) ? delta.tool_calls : []) {
      appendToolCallDelta(toolCallAccumulator, toolCallDelta);
    }
  };

  try{
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      buffer = parseSsePayload(buffer, handlePayload);
    }
  }catch(error){
    if(timeoutSignal.aborted&&!signal?.aborted)throw Object.assign(new Error(`OpenAI model call timed out after ${Math.round(boundedTimeoutMs/1000)} seconds.`),{code:"OPENAI_TEMPORARY_FAILURE"});
    if(signal?.aborted)throw error;
    throw Object.assign(new Error("OpenAI response stream was interrupted."),{code:"OPENAI_TEMPORARY_FAILURE",cause:error});
  }
  buffer += decoder.decode();
  if (buffer.trim()) parseSsePayload(`${buffer}\n\n`, handlePayload);

  if (usage) {
    const cached = Math.min(Number(usage.prompt_tokens || 0), Number(usage.prompt_tokens_details?.cached_tokens || 0));
    usage = { ...usage, cost: ((Number(usage.prompt_tokens || 0) - cached) * metadata.promptPricePerMillion + cached * metadata.cachedPromptPricePerMillion + Number(usage.completion_tokens || 0) * metadata.completionPricePerMillion) / 1_000_000 };
  }
  if (usage) assertCostWithinBudget(usage, metadata.id,{costProfile,unlimitedCost});
  if (streamError) throw Object.assign(new Error(streamError),{code:"OPENAI_TEMPORARY_FAILURE"});
  const incompleteToolCalls = toolCallAccumulator.some((call) => !call?.id || !call?.function?.name);
  const toolCalls = toolCallAccumulator.filter((call) => call?.function?.name);
  if (!content.trim() && toolCalls.length === 0 && !["length", "content_filter"].includes(finishReason)) {
    if (emptyRetryCount < 1 && !signal?.aborted) {
      return streamOpenAIChatCompletion({ modelId, messages, tools, userId, sessionId, signal, onToken, onReasoning, emptyRetryCount: emptyRetryCount + 1,timeoutMs,responseFormat,maxTokens,reasoningEffort,costProfile,toolChoice,unlimitedCost });
    }
    throw Object.assign(new Error("The approved OpenAI model returned an empty response. Please retry."),{code:"OPENAI_TEMPORARY_FAILURE"});
  }

  return {
    content,
    finishReason,
    responseId,
    modelId: metadata.id,
    usage,
    toolCalls,
    incompleteToolCalls,
    reasoningDetails,
  };
}

export { assertCostWithinBudget, OPENAI_UNAVAILABLE };
