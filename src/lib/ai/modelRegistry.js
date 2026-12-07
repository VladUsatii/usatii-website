import { getApiKey, openAIBaseUrl } from "@/lib/ai/openai-config";
import "server-only";

// Audited direct-OpenAI catalog. Pricing is USD per million tokens.
const MODEL_SPECS = {
  "gpt-5-nano": { name: "GPT-5 nano", contextLength: 400000, maxCompletionTokens: 128000, promptPricePerMillion: 0.05, cachedPromptPricePerMillion: 0.005, completionPricePerMillion: 0.40, supportsTools: true, supportsImages: true, supportsStructuredOutputs: true, supportsReasoning: true },
};
const DEFAULT_ALLOWED_MODELS = ["gpt-5-nano"];
const SALES_EXPERT_DEFAULT_MODEL = "gpt-5-nano";
const SALES_EXPERT_SYNTHESIS_DEFAULT_MODEL = "gpt-5-nano";
const MODEL_CACHE_TTL_MS = 15 * 60 * 1000;
let modelCaches = new Map();

function splitCsv(value) {
  return String(value || "").split(",").map((item) => item.trim()).filter(Boolean);
}
function normalizeModel(item = {}) {
  const spec = MODEL_SPECS[item.id];
  if (!spec) return null;
  return { id: item.id, ...spec, estimatedTurnCost: (spec.promptPricePerMillion * 12000 + spec.completionPricePerMillion * 2000) / 1000000 };
}

export function getAllowedModelIds() {
  const configured = splitCsv(process.env.OPENAI_ALLOWED_MODELS);
  const audited = configured.filter(id => MODEL_SPECS[id]);
  return [...new Set(audited.length ? audited : DEFAULT_ALLOWED_MODELS)];
}
export function getDefaultModelId() {
  const allowed = getAllowedModelIds();
  const configured = String(process.env.OPENAI_DEFAULT_MODEL || "").trim();
  return configured && allowed.includes(configured) ? configured : allowed[0];
}
export function getSalesExpertModelId() {
  const allowed=getAllowedModelIds();
  const configured=String(process.env.OPENAI_SALES_EXPERT_MODEL||"").trim();
  if(configured&&allowed.includes(configured))return configured;
  return allowed.includes(SALES_EXPERT_DEFAULT_MODEL)?SALES_EXPERT_DEFAULT_MODEL:getDefaultModelId();
}
export function getSalesExpertSynthesisModelId() {
  const allowed=getAllowedModelIds();
  const configured=String(process.env.OPENAI_ESTIMATE_MODEL||process.env.OPENAI_SALES_EXPERT_SYNTHESIS_MODEL||"").trim();
  if(configured&&allowed.includes(configured))return configured;
  return allowed.includes(SALES_EXPERT_SYNTHESIS_DEFAULT_MODEL)?SALES_EXPERT_SYNTHESIS_DEFAULT_MODEL:getSalesExpertModelId();
}
export const getEstimateModelId=getSalesExpertSynthesisModelId;
export function assertLocallyAllowedModel(modelId) {
  // Persisted conversations/checkpoints can contain a pre-migration provider ID.
  const requested = String(modelId || getDefaultModelId()).trim();
  const normalized = /^(openai|google)\//.test(requested) ? getDefaultModelId() : requested;
  if (!getAllowedModelIds().includes(normalized))
    throw new Error("Requested model is not in the approved USATII AI model allowlist.");
  return normalized;
}
function withinBudget(model, { unlimitedCost = false } = {}) {
  const salesExpertModel = model.id === getSalesExpertModelId();
  const maxPrompt = Number(
    salesExpertModel
      ? process.env.OPENAI_SALES_EXPERT_MAX_PROMPT_USD_PER_MILLION || 0.5
      : process.env.OPENAI_MAX_PROMPT_USD_PER_MILLION || 0.5,
  );
  const maxCompletion = Number(
    salesExpertModel
      ? process.env.OPENAI_SALES_EXPERT_MAX_COMPLETION_USD_PER_MILLION || 2.5
      : process.env.OPENAI_MAX_COMPLETION_USD_PER_MILLION || 2.5,
  );
  const minContext = Number(process.env.OPENAI_MIN_CONTEXT_TOKENS || 32768);
  return (unlimitedCost || (model.promptPricePerMillion <= maxPrompt && model.completionPricePerMillion <= maxCompletion)) && model.contextLength >= minContext;
}
async function fetchModels({ force = false } = {}) {
  const cacheKey = "company";
  let modelCache = modelCaches.get(cacheKey) || { fetchedAt: 0, models: new Map() };
  const now = Date.now();
  if (!force && modelCache.models.size && now - modelCache.fetchedAt < MODEL_CACHE_TTL_MS) return modelCache.models;
  const baseUrl = openAIBaseUrl();
  try {
    const response = await fetch(`${baseUrl}/models`, { headers: { Accept: "application/json", Authorization: `Bearer ${getApiKey()}` }, cache: "no-store", signal:AbortSignal.timeout(8000) });
    if (!response.ok) throw Object.assign(new Error(`Unable to verify OpenAI model catalog (${response.status}).`),{code:response.status===429||response.status>=500?"OPENAI_TEMPORARY_FAILURE":"OPENAI_REQUEST_REJECTED"});
    const payload = await response.json();
    const models = new Map((Array.isArray(payload?.data) ? payload.data : []).map(normalizeModel).filter((model) => model?.id).map((model) => [model.id, model]));
    if(!models.size)throw Object.assign(new Error("OpenAI returned an empty model catalog."),{code:"OPENAI_TEMPORARY_FAILURE"});
    modelCache = { fetchedAt: now, models };
    modelCaches.set(cacheKey, modelCache);
    return models;
  } catch(error) {
    if(modelCache.models.size)return modelCache.models;
    if(error.code)throw error;
    throw Object.assign(new Error("OpenAI model catalog could not be reached."),{code:"OPENAI_TEMPORARY_FAILURE",cause:error});
  }
}
export async function verifyModelOrThrow(modelId, options = {}) {
  const id = assertLocallyAllowedModel(modelId);
  const model = (await fetchModels({ force: options.forceCatalogRefresh })).get(id);
  if (!model) throw new Error("Approved OpenAI model is not currently available.");
  if (!withinBudget(model, options)) throw new Error("Approved OpenAI model exceeds the configured cost or context budget.");
  return model;
}
export async function getVerifiedToolModelIds(preferredModelId = getDefaultModelId(), options = {}) {
  const preferred = assertLocallyAllowedModel(preferredModelId);
  const models = await fetchModels();
  const preferredModel=models.get(preferred);
  const supportsRequiredFormat = model => !options.requireStructuredOutputs || model?.supportsStructuredOutputs;
  const fallbacks=getAllowedModelIds()
    .filter((id)=>id!==preferred)
    .map((id)=>models.get(id))
    .filter((model)=>model?.supportsTools&&supportsRequiredFormat(model)&&withinBudget(model,options))
    .sort((a,b)=>a.estimatedTurnCost-b.estimatedTurnCost);
  return [
    ...(preferredModel?.supportsTools&&supportsRequiredFormat(preferredModel)&&withinBudget(preferredModel,options)?[preferredModel.id]:[]),
    ...fallbacks.map((model)=>model.id),
  ];
}
export async function getVerifiedVisionModelId(preferredModelId = getDefaultModelId(), options = {}) {
  const models = await fetchModels();
  const preferred=models.get(preferredModelId);
  const candidates = [
    ...(preferred?.supportsImages&&withinBudget(preferred,options)?[preferred]:[]),
    ...getAllowedModelIds().filter((id)=>id!==preferredModelId).map((id)=>models.get(id)).filter((model)=>model?.supportsImages&&withinBudget(model,options)).sort((a,b)=>a.estimatedTurnCost-b.estimatedTurnCost),
  ];
  if (!candidates.length) throw new Error("Photo analysis is unavailable because no approved vision model is currently available.");
  return candidates[0].id;
}
export async function getVerifiedBrowserModelId(preferredModelId = getDefaultModelId(), options = {}) {
  const preferred=assertLocallyAllowedModel(preferredModelId);
  const models=await fetchModels();
  const candidates=[preferred,...getAllowedModelIds().filter((id)=>id!==preferred)]
    .map((id)=>models.get(id))
    .filter((model)=>model?.supportsTools&&model?.supportsImages&&withinBudget(model,options));
  if(!candidates.length)throw new Error("Browser reasoning is unavailable because no approved tool-and-image model is currently available.");
  return candidates[0].id;
}
export async function listVerifiedModels() {
  const models = await fetchModels();
  return getAllowedModelIds().map((id) => models.get(id)).filter(Boolean).map((model) => ({ ...model, approved: withinBudget(model) }));
}
export function __resetModelCacheForTests() {
  modelCaches = new Map();
}
