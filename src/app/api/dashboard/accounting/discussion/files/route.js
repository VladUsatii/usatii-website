import { createHash } from "node:crypto";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import { discussionTarget } from "@/lib/qbo/discussion-target";
import { QBO_ORG_ID } from "@/lib/qbo/constants";
import { hasAccountingRecord, accountingRecordFiles } from "@/lib/qbo/store";
import { handleWorkFlowDirectUpload } from "@/lib/workflow-direct-upload";
import { getWorkFlowObject, toWorkFlowWebReadableStream } from "@/lib/workflow-object-storage";

const path = "/api/dashboard/accounting/discussion/files";
async function handle(request) {
  const { user } = currentDashboardAcl();
  const params = new URL(request.url).searchParams;
  const parsed = discussionTarget.safeParse(Object.fromEntries(params));
  if (!parsed.success) return Response.json({ error: "Invalid record." }, { status: 400 });
  const target = parsed.data;
  const missing = () => Response.json({ error: "Record or file unavailable." }, { status: 404 });
  if (request.method === "GET") {
    const fileId = params.get("file");
    if (fileId !== null && !/^\d{1,18}$/.test(fileId)) return missing();
    const result = await accountingRecordFiles(target, { fileId });
    if (!result) return missing();
    if (!fileId) return Response.json({ files: result });
    const object = await getWorkFlowObject(result.pathname);
    return new Response(toWorkFlowWebReadableStream(object.Body), {
      headers: {
        "Content-Type": "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(result.filename)}`,
      },
    });
  }
  if (!(await hasAccountingRecord(target))) return missing();
  try {
    const scope = "accounting/" + createHash("sha256").update(JSON.stringify(target)).digest("hex");
    const result = await handleWorkFlowDirectUpload({
      request,
      context: { organizationId: QBO_ORG_ID, principalId: String(user.id) },
      scope,
      onComplete: async ({ upload }) => {
        const files = await accountingRecordFiles(target, { upload, author: user.name || user.email });
        if (!files) throw Object.assign(new Error("Record unavailable."), { status: 404 });
        return files;
      },
    });
    return Response.json({ data: result.data }, { status: result.status });
  } catch (error) {
    return Response.json(
      { error: error.status === 400 ? error.message : "Unable to attach this file." },
      { status: error.status || 500 },
    );
  }
}
export const GET = withPageAcl(path, "GET", handle);
export const POST = withPageAcl(path, "POST", handle);
