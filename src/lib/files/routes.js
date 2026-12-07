import "server-only";
import { z } from "zod";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import { resolveFile, publicFile, findFiles, fileUsage, attachExistingFile, fileDestinations } from "@/lib/files/store";
import { assertLegacyWordPreview, legacyWordPreview } from "@/lib/files/legacy-word-preview";
import { readCustomerObject } from "@/lib/customer-r2";

const schema = z.object({ ref: z.string().max(160), target: z.enum(["workflow", "customer", "library"]), itemId: z.string().uuid().optional(), columnId: z.string().uuid().nullable().optional(), customerId: z.string().regex(/^\d+$/).optional(), folderId: z.string().regex(/^\d+$/).nullable().optional(), kind: z.enum(["photo", "job_document", "resource", "presentation", "proposal", "agreement", "inspection", "signatures", "coc"]).optional() }).superRefine((input, ctx) => { if (input.target === "workflow" && !input.itemId || input.target === "customer" && !input.customerId) ctx.addIssue({ code: "custom", message: "Choose an attachment destination." }); });
const actor = () => { const user = currentDashboardAcl()?.user; if (!user) throw Object.assign(new Error("Authentication required."), { status: 401 }); return user; };
const errorResponse = error => { const status = error instanceof z.ZodError ? 400 : error.status || ({ VALIDATION: 400, VALIDATION_FAILED: 400, NOT_FOUND: 404, ACCESS_DENIED: 403 })[error.code] || 500; if (status >= 500) console.error("Shared file operation failed", error); return Response.json({ error: status >= 500 ? "Unable to load files. Please try again." : error.message }, { status }); };
export async function filesGET(request) {
  try { const params = new URL(request.url).searchParams; if (["destinations", "references"].includes(params.get("action"))) return Response.json({ data: await fileDestinations(actor(), { target: params.get("target"), query: params.get("q") || "", readOnly: params.get("action") === "references" }) }); return Response.json({ data: await findFiles(actor(), { query: params.get("q") || "", source: params.get("source") || "all", page: params.get("page") || 0 }) }); } catch (error) { return errorResponse(error); }
}
export async function filesPOST(request) {
  try { return Response.json({ data: await attachExistingFile(actor(), schema.parse(await request.json())) }, { status: 201 }); } catch (error) { return errorResponse(error); }
}
export async function fileGET(request, { params }) {
  try {
    const { ref } = await params, action = new URL(request.url).searchParams.get("action");
    if (action === "usage") return Response.json({ data: await fileUsage(actor(), ref) });
    const file = await resolveFile(actor(), ref);
    if (action !== "content" && action !== "download") return Response.json({ data: { file: publicFile(file) } });
    const wordPreview = action === "content" && new URL(request.url).searchParams.get("preview") === "word";
    if (wordPreview) assertLegacyWordPreview(file.name, file.mimeType, file.sizeBytes);
    const bytes = await readCustomerObject(file.storageKey);
    if (wordPreview) {
      assertLegacyWordPreview(file.name, file.mimeType, bytes.length);
      return await legacyWordPreview(bytes);
    }
    const inlineSafe = /^(application\/pdf|image\/(png|jpeg|gif|webp|avif)|text\/plain)$/.test(file.mimeType);
    return new Response(bytes, { headers: { "Content-Type": file.mimeType || "application/octet-stream", "Content-Length": String(bytes.length), "Content-Disposition": `${action === "content" && inlineSafe ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name)}`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox; default-src 'none'" } });
  } catch (error) { return errorResponse(error); }
}
