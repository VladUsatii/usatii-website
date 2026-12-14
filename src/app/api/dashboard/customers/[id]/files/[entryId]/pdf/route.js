import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { customerActor, customerError } from "@/lib/customers-route";
import {
  pdfEditorState,
  restoreCustomerPdfVersion,
  saveCustomerPdfVersion,
  saveCustomerAgreementDraft,
} from "@/lib/customer-pdf-editor";
import { canAccessPrivateLibrary, isPrivateLibraryEntry } from "@/lib/library-store";
import { getCustomerForActor } from "@/lib/government-project-access";

function canAccessEntry(customer, entryId, actor) {
  const entry = customer?.entries?.find((item) => item.id === String(entryId));
  return Boolean(entry && (!isPrivateLibraryEntry(entry) || canAccessPrivateLibrary(actor)));
}

async function aclOriginalGET(_request, { params }) {
  const actor = await customerActor();
  if (!actor)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { id, entryId } = await params;
    const customer = await getCustomerForActor(id, actor, { write: true });
    if (!customer)
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (!canAccessEntry(customer, entryId, actor))
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json(pdfEditorState(customer, entryId));
  } catch (error) {
    return customerError(error);
  }
}
async function aclOriginalPOST(request, { params }) {
  const actor = await customerActor();
  if (!actor)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { id, entryId } = await params;
    let body;
    try {
      body = await request.json();
    } catch {
      throw Object.assign(new Error("Invalid PDF editor request."), {
        code: "VALIDATION",
      });
    }
    if (!body || !["save", "save_draft", "submit", "restore"].includes(body.action))
      throw Object.assign(new Error("Invalid PDF editor action."), {
        code: "VALIDATION",
      });
    if (typeof body.baseVersionId !== "string" || !body.baseVersionId.trim())
      throw Object.assign(new Error("The PDF base version is required."), {
        code: "VALIDATION",
      });
    if (body.action === "restore" && typeof body.versionId !== "string")
      throw Object.assign(new Error("The PDF version to restore is required."), {
        code: "VALIDATION",
      });
    const customer = await getCustomerForActor(id, actor, {write:true});
    if (!customer)
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (!canAccessEntry(customer, entryId, actor))
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    const entry =
      body.action === "restore"
        ? await restoreCustomerPdfVersion({
            customer,
            entryId,
            versionId: body.versionId,
            baseVersionId: body.baseVersionId,
            actor,
          })
        : body.action === "save_draft" ? await saveCustomerAgreementDraft({ customer, entryId, annotations: body.annotations, baseVersionId: body.baseVersionId, actor }) : await saveCustomerPdfVersion({
            billingEmail: body.billingEmail,
            customer,
            entryId,
            annotations: body.annotations,
            baseVersionId: body.baseVersionId,
            actor,
          });
    const entries = entry.id === String(entryId)
      ? customer.entries.map((item) => item.id === entry.id ? entry : item)
      : [...customer.entries, entry];
    return NextResponse.json({
      ok: true,
      entry,
      editorHref: `/dashboard/customer-pdf/${encodeURIComponent(id)}/${encodeURIComponent(entry.id)}`,
      state: pdfEditorState(
        { ...customer, entries },
        entry.id,
      ),
    });
  } catch (error) {
    return customerError(error);
  }
}

export const GET = withPageAcl("/api/dashboard/customers/[id]/files/[entryId]/pdf", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/dashboard/customers/[id]/files/[entryId]/pdf", "POST", aclOriginalPOST);
