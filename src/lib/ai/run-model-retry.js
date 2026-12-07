// A model that repeatedly violates the structured-output contract should not
// keep an otherwise durable run queued forever. Bound repairs and try another
// verified model immediately after a malformed structured response.
export function selectRunModel(models, checkpoint = {}) {
  if (!models.length) return null;
  const attempts = Math.max(0, Number(checkpoint.modelRetryAttempts) || 0);
  return models[Math.min(checkpoint.lastModelFailure?.code === "AI_MODEL_RESPONSE_INVALID" ? attempts : Math.floor(attempts / 2), models.length - 1)];
}

export function exhaustedStructuredOutputRetries(models, attempts) {
  return Number(attempts) >= Math.min(3, Math.max(1, models.length) * 2);
}
