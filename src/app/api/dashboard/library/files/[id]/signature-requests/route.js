import { createHash, randomBytes } from "node:crypto";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { customerError } from "@/lib/customers-route";
import { createLibrarySignatureRequest, getLibraryFile, revokeLibrarySignatureRequest } from "@/lib/library-store";
import { librarySigner, librarySigningFormat, signingError } from "@/lib/library-signing";
import { sendEmailViaResend } from "@/lib/resend-email";

const hash = (value) => createHash("sha256").update(value).digest("hex");

export const POST = withPageAcl("/api/dashboard/library/files/[id]/signature-requests", "POST", async (request, { params }) => {
  try {
    const { actor } = await librarySigner();
    const file = await getLibraryFile((await params).id, { actor });
    if (!file) throw signingError("Library file not found.", "NOT_FOUND");
    if (librarySigningFormat(file) !== "pdf" || file.sizeBytes > 25 * 1024 * 1024) {
      throw signingError("Choose a PDF up to 25 MB.");
    }
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
      throw signingError("Send recipient addresses as JSON.");
    }
    const body = await request.json().catch(() => null);
    const emails = body?.emails;
    if (typeof emails !== "string" || emails.length > 3000) throw signingError("Enter recipient email addresses.");
    const recipients = [...new Set(emails.toLowerCase().split(/[\s,;]+/).filter(Boolean))];
    if (!recipients.length || recipients.length > 10 || recipients.some((email) => email.length > 254 || !/^[^@<>]+@[^@<>]+\.[^@<>]+$/.test(email))) {
      throw signingError("Enter up to 10 valid email addresses.");
    }
    const origin = process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXTAUTH_URL || new URL(request.url).origin;
    const results = await Promise.all(recipients.map(async (recipient) => {
      const token = randomBytes(32).toString("hex");
      const code = randomBytes(12).toString("hex");
      const tokenHash = hash(token);
      try {
        await createLibrarySignatureRequest({ tokenHash, codeHash: hash(code), file, actor, recipient });
        const url = new URL("/library-signature/", origin);
        url.hash = token;
        const result = await sendEmailViaResend({
          to: recipient, subject: "USATII requested your signature",
          text: `USATII has requested your signature on a document. Open ${url} and enter this access code: ${code}\n\nThe invitation expires in seven days. Keep your access code private.`,
          html: `<p>USATII has requested your signature on a document.</p><p><a href="${url}">Open signing page</a></p><p>Access code: <strong>${code}</strong></p><p>The invitation expires in seven days. Keep your access code private.</p>`,
        });
        if (result.ok) return true;
      } catch {
        // Return per-recipient failures so successful invitations are not resent.
      }
      await revokeLibrarySignatureRequest(tokenHash).catch(() => {});
      return false;
    }));
    return Response.json({ data: { sent: recipients.filter((_, index) => results[index]), failed: recipients.filter((_, index) => !results[index]) } });
  } catch (error) {
    return customerError(error);
  }
});
