import "server-only";
import { NextRequest } from "next/server";
import { z } from "zod";

export const recordId = z.string().regex(/^\d{1,19}$/);
export const text = (max = 200) => z.string().trim().min(1).max(max);
export const optionalText = (max = 200) => z.string().trim().max(max).optional();
export const boundedLimit = z.number().int().positive().max(100).optional();
export const jsonFields = z.record(z.string(), z.unknown());
const origin = "https://usatii.com";

export function dashboardRouteOperation(page, description, {
  path = "", routePath = `/api/dashboard/${page}${path}`, load, method = "GET", params = {}, query = {}, body, review = false,
  eligible, authorize, response = "json", form, select, requestBody,
}) {
  const args = z.strictObject({
    ...params, ...query,
    ...(body ? { body } : {}),
  });
  return {
    page,
    write: method !== "GET",
    review,
    eligible,
    description: review ? `${description} Requires approval in the USATII dashboard.` : description,
    args,
    async authorize(context, input) {
      if (authorize) await authorize(context, input);
    },
    async run(context, input) {
      if (authorize) await authorize(context, input);
      const routeParams = Object.fromEntries(Object.keys(params).map(key => [key, input[key]]));
      const url = new URL(routePath.replace(/\[([^\]]+)\]/g, (_, key) => encodeURIComponent(routeParams[key])), origin);
      for (const key of Object.keys(query)) {
        if (input[key] != null) url.searchParams.set(key, String(input[key]));
      }
      const fields = requestBody ? requestBody(input) : input.body;
      const payload = form ? form(fields) : body ? JSON.stringify(fields) : undefined;
      const request = new NextRequest(url, {
        method, body: payload, ...(body && !form ? { headers: { "Content-Type": "application/json" } } : {}),
      });
      const routes = await load();
      const result = await routes[method](request, { params: Promise.resolve(routeParams) });
      if (result.status === 307 || result.status === 302) {
        return { url: result.headers.get("location"), dashboardUrl: url.href };
      }
      const contentType = result.headers.get("content-type") || "";
      if (!result.ok) {
        const error = contentType.includes("json") ? await result.json().catch(() => null) : null;
        throw Object.assign(new Error(error?.error || "The dashboard could not complete this request."), { status: result.status });
      }
      if (response === "download") {
        await result.body?.cancel();
        return { url: url.href, contentType };
      }
      if (response === "draft") {
        const events = (await result.text()).trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
        const failure = events.find(event => event.type === "error");
        if (failure) throw new Error(failure.message);
        return { draft: events.filter(event => event.type === "delta").map(event => event.text).join("") };
      }
      const data = await result.json();
      return select ? select(data) : data;
    },
  };
}

export function uploadForm({ fileName, contentType, base64, ...fields }) {
  const bytes = Buffer.from(base64, "base64");
  if (!bytes.length || bytes.toString("base64") !== base64) throw new Error("Provide valid base64 file data.");
  const form = new FormData();
  form.set("file", new Blob([bytes], { type: contentType }), fileName);
  for (const [key, value] of Object.entries(fields)) if (value != null) form.set(key, String(value));
  return form;
}
