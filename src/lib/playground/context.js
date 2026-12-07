import { AsyncLocalStorage } from "node:async_hooks";
const contextKey = Symbol.for("rebuildit.playground.context.v1");
globalThis[contextKey] ||= new AsyncLocalStorage();
const context = globalThis[contextKey];
export const playgroundContext = () => context.getStore() || null;
export const runInPlayground = (user, callback) => context.run({ mode: "playground", user }, callback);
export const runInCompany = callback => context.run({ mode: "company" }, callback);
export function playgroundDatabaseURL() {
  const value = process.env.PLAYGROUND_DATABASE_URL;
  if (!value) throw new Error("PLAYGROUND_DATABASE_URL is required. Provision the isolated Playground database first.");
  const target = new URL(value);
  for (const raw of [process.env.DATABASE_URL, process.env.POSTGRES_URL].filter(Boolean)) {
    const company = new URL(raw);
    if (target.hostname.replace(/-pooler(?=\.)/, "") === company.hostname.replace(/-pooler(?=\.)/, "") && decodeURIComponent(target.pathname) === decodeURIComponent(company.pathname)) throw new Error("Playground must use a separate database.");
  }
  return value;
}
