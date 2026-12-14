import { isDatabasePdf } from "@/lib/customer-pdf-storage";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { customerActor, customerError } from "@/lib/customers-route";
import { customerDownloadURL, isLocalCustomerObject, readCustomerObject } from "@/lib/customer-r2";
import { canAccessPrivateLibrary, isPrivateLibraryEntry } from "@/lib/library-store";
import { getCustomerForActor } from "@/lib/government-project-access";
async function aclOriginalGET(request, { params }) {
  const actor = await customerActor();
  if (!actor)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { id, entryId } = await params;
    const customer = await getCustomerForActor(id, actor),
      entry = customer?.entries?.find(
        (item) => item.id === entryId && item.type === "file",
      );
    if (!entry)
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (isPrivateLibraryEntry(entry) && !canAccessPrivateLibrary(actor))
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    const search = new URL(request.url).searchParams;
    if(entry.kind==='job_document' && entry.metadata?.salesRecordingId && typeof entry.metadata.handoffMarkdown==='string'){
      return new Response(entry.metadata.handoffMarkdown,{headers:{
        "Content-Type":"text/markdown; charset=utf-8","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",
        "Content-Disposition":search.get("download")==="1"?'attachment; filename="Sales handoff.md"':'inline',
      }});
    }
    const isPdf =
      entry.mimeType === "application/pdf" || /\.pdf$/i.test(entry.name || "");
    if (
      isPdf &&
      search.get("raw") !== "1" &&
      search.get("download") !== "1" &&
      !search.get("version")
    ) {
      return NextResponse.redirect(
        new URL(`/dashboard/customer-pdf/${id}/${entryId}`, request.url),
      );
    }
    // `v` was emitted by older editor builds. Keep accepting it so an already
    // open editor tab does not silently load the current object instead.
    const versionId = search.get("version") || search.get("v"),
      version =
        versionId && Array.isArray(entry.metadata?.pdfVersions)
          ? entry.metadata.pdfVersions.find((item) => item.id === versionId)
          : null;
    const originalFallback =
      versionId === "original" && !entry.metadata?.pdfVersions?.length
        ? { storageKey: entry.storageKey }
        : null;
    if (versionId && !version && !originalFallback)
      return NextResponse.json(
        { error: "PDF version not found" },
        { status: 404 },
      );
    const draftBase = search.get("editor") === "1" && search.get("raw") === "1" && (!versionId || versionId === entry.metadata?.pdfCurrentVersionId) ? entry.metadata?.pdfDraft?.baseStorageKey : null;
    const storageKey =
      draftBase || version?.storageKey || originalFallback?.storageKey || entry.storageKey;
    if (search.get("raw") === "1" || isDatabasePdf(storageKey) || isLocalCustomerObject(storageKey)) {
      const inlineName = String(entry.name || "document.pdf")
        .replace(/[^\x20-\x7E]/g, "_")
        .replace(/["\\]/g, "_");
      return new NextResponse(await readCustomerObject(storageKey), {
        headers: {
          "Content-Type": entry.mimeType || "application/pdf",
          "Cache-Control": "private, no-store",
          "Content-Disposition": `${search.get("download") === "1" ? "attachment" : "inline"}; filename="${inlineName}"`,
        },
      });
    }
    return NextResponse.redirect(
      await customerDownloadURL(
        storageKey,
        {
          download: search.get("download") === "1",
          fileName: entry.name,
        },
      ),
    );
  } catch (e) {
    return customerError(e);
  }
}

export const GET = withPageAcl("/api/dashboard/customers/[id]/files/[entryId]", "GET", aclOriginalGET);
