import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { renderInvoicePdf } from "@/lib/invoices/pdf";

export const GET = withPageAcl(
  "/api/dashboard/accounting/invoices/preview/[id]/pdf",
  "GET",
  async (_request, { params }) => {
    const acl = currentDashboardAcl();
    if (!acl.pages.invoices?.view || !acl.pages.workflow?.write)
      return new Response(null, { status: 403 });
    const { id } = await params;
    if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id))
      return new Response(null, { status: 404 });
    const [row] = await getWorkFlowSql().query(
      "SELECT draft FROM automation_invoice_previews WHERE id=$1",
      [id],
    );
    if (!row) return new Response(null, { status: 404 });
    const bytes = await renderInvoicePdf(
      row.draft.definition,
      row.draft.options,
    );
    return new Response(bytes, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'inline; filename="invoice-preview.pdf"',
      },
    });
  },
);
