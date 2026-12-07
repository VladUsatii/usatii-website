import 'server-only';

export const DEFAULT_OPENAI_MODEL = 'gpt-5-nano';
export function getApiKey() {
  const key = String(process.env.OPENAI_API_KEY || '').trim();
  if (!key) throw Object.assign(new Error('OpenAI API key is not configured on the server.'), { code: 'OPENAI_CONFIGURATION_MISSING' });
  return key;
}
export function openAIBaseUrl() {
  const direct = "https://api.openai.com/v1";
  const configured = String(process.env.OPENAI_BASE_URL || process.env.OPENAI_API_BASE || direct).replace(/\/+$/, "");
  if (process.env.NODE_ENV === "production" && configured !== direct) {
    throw Object.assign(new Error("USATII AI requires the direct OpenAI API."), { code: "OPENAI_CONFIGURATION_INVALID" });
  }
  return configured;
}
