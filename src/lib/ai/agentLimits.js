export function resolveAiAgentStepLimit({mode="assistant",configuredSteps}={}) {
  const configured=Number(configuredSteps);
  const fallback=mode==="sales_expert"?8:48;
  const base=Math.max(1,Math.min(64,Number.isFinite(configured)?configured:fallback));
  return mode==="sales_expert"?Math.min(10,base):base;
}
