import "server-only";

function required(name) {
  const value = String(process.env[name] || "").trim();
  if (!value) throw Object.assign(new Error(`${name} is required for remote browser sessions.`), { code: "BROWSER_PROVIDER_NOT_CONFIGURED" });
  return value;
}

export function getBrowserProviderConfig() {
  return {
    provider: String(process.env.AI_BROWSER_PROVIDER || "browserbase").trim().toLowerCase(),
    apiKey: required("BROWSERBASE_API_KEY"),
    projectId: String(process.env.BROWSERBASE_PROJECT_ID || "").trim(),
    apiBase: String(process.env.BROWSERBASE_API_BASE || "https://api.browserbase.com/v1").replace(/\/$/, ""),
    region: String(process.env.BROWSERBASE_REGION || "us-east-1").trim(),
  };
}

async function resolveBrowserbaseProjectId(){
  const configured=getBrowserProviderConfig().projectId;
  if(configured)return configured;
  const projects=await browserbaseRequest("/projects");
  if(Array.isArray(projects)&&projects.length===1&&projects[0]?.id)return String(projects[0].id);
  throw Object.assign(new Error("BROWSERBASE_PROJECT_ID is required only when the API key can access zero or multiple Browserbase projects."),{code:"BROWSER_PROVIDER_PROJECT_AMBIGUOUS"});
}

async function browserbaseRequest(path, { method = "GET", body } = {}) {
  const config = getBrowserProviderConfig();
  const response = await fetch(`${config.apiBase}${path}`, {
    method,
    headers: { "Content-Type": "application/json", "X-BB-API-Key": config.apiKey },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(payload.message || payload.error || `Browser provider request failed (${response.status}).`), { code: "BROWSER_PROVIDER_REQUEST_FAILED", status: response.status });
  return payload;
}

export class BrowserbaseExecutionProvider {
  getConnectUrl(sessionId) {
    const config=getBrowserProviderConfig();
    return `wss://connect.browserbase.com?apiKey=${encodeURIComponent(config.apiKey)}&sessionId=${encodeURIComponent(sessionId)}`;
  }

  async createSession(options = {}) {
    const config = getBrowserProviderConfig();
    const payload = await browserbaseRequest("/sessions", { method: "POST", body: {
      ...(config.projectId ? { projectId: config.projectId } : {}),
      region: config.region,
      keepAlive: true,
      ...(options.timeoutSeconds ? {timeout:options.timeoutSeconds} : {}),
      browserSettings: {
        viewport: { width: Number(options.viewport?.width || 1440), height: Number(options.viewport?.height || 900) },
        recordSession: options.recordSession ?? true,
        ...(options.recordSession===false?{logSession:false}:{}),
        ...(options.contextId ? { context: { id: options.contextId, persist: true } } : {}),
      },
    } });
    return {
      id: String(payload.id),
      connectUrl: payload.connectUrl || payload.connect_url || this.getConnectUrl(payload.id),
      status: payload.status || "RUNNING",
      contextId: payload.contextId || options.contextId || null,
      raw: payload,
    };
  }

  async createContext() {
    const projectId=await resolveBrowserbaseProjectId();
    const payload=await browserbaseRequest("/contexts",{method:"POST",body:{projectId}});
    return {id:String(payload.id)};
  }

  async deleteContext(contextId) {
    return browserbaseRequest(`/contexts/${encodeURIComponent(contextId)}`,{method:"DELETE"});
  }

  async getLiveView(sessionId) {
    const payload = await browserbaseRequest(`/sessions/${encodeURIComponent(sessionId)}/debug`);
    return {
      url: payload.debuggerFullscreenUrl || payload.debuggerUrl || payload.pages?.[0]?.debuggerFullscreenUrl || payload.pages?.[0]?.debuggerUrl || "",
      pages: payload.pages || [],
    };
  }

  async terminateSession(sessionId) {
    try { return await browserbaseRequest(`/sessions/${encodeURIComponent(sessionId)}`, { method: "POST", body: { status: "REQUEST_RELEASE" } }); }
    catch (error) {
      if (error.status === 404 || error.status === 409) return { released: true };
      throw error;
    }
  }
}

export function getBrowserExecutionProvider() {
  const provider = String(process.env.AI_BROWSER_PROVIDER || "browserbase").trim().toLowerCase();
  if (provider !== "browserbase") throw Object.assign(new Error(`Unsupported browser provider: ${provider}`), { code: "BROWSER_PROVIDER_UNSUPPORTED" });
  return new BrowserbaseExecutionProvider();
}

export function getBrowserProviderReadiness() {
  const missing = ["BROWSERBASE_API_KEY", "OPENAI_API_KEY", "AI_BROWSER_SECRET_KEY"].filter((name) => !String(process.env[name] || (name==="AI_BROWSER_SECRET_KEY"?(process.env.AUTH_SECRET||process.env.NEXTAUTH_SECRET):"")).trim());
  return { provider: String(process.env.AI_BROWSER_PROVIDER || "browserbase"), configured: missing.length === 0, missing };
}
