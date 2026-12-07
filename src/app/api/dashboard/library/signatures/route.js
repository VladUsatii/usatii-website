import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { customerError } from "@/lib/customers-route";
import { librarySignatureAccounts, librarySigner, normalizeSignature, signingError } from "@/lib/library-signing";
import { listLibrarySignatures, removeLibrarySignature, saveLibrarySignature, updateLibrarySignature } from "@/lib/library-store";

const path = "/api/dashboard/library/signatures";

export const GET = withPageAcl(path, "GET", async () => {
  try {
    const signer = await librarySigner();
    const [accounts, signatures] = await Promise.all([
      librarySignatureAccounts(signer),
      listLibrarySignatures(signer.ownerKey, signer.canDelegate),
    ]);
    return Response.json({ ownerKey: signer.ownerKey, accounts, signatures });
  } catch (error) {
    return customerError(error);
  }
});

export const POST = withPageAcl(path, "POST", async (request) => {
  try {
    const signer = await librarySigner();
    const { value, ownerKey } = await request.json();
    const accounts = await librarySignatureAccounts(signer);
    const owner = accounts.find((account) => account.ownerKey === ownerKey);
    if (!owner) throw signingError("You cannot save a signature for this account.", "FORBIDDEN");
    await saveLibrarySignature({ ...owner, image: value == null ? "" : await normalizeSignature(value) });
    return Response.json({ ok: true });
  } catch (error) {
    return customerError(error);
  }
});

export const PATCH = withPageAcl(path, "PATCH", async (request) => {
  try {
    const signer = await librarySigner();
    const { id, version, value } = await request.json();
    if (typeof id !== "string" || typeof version !== "string") throw signingError("Select a saved signature to edit.");
    const image = await normalizeSignature(value);
    if (!await updateLibrarySignature({ id, version, image }, signer)) {
      throw signingError("This signature changed or is unavailable. Refresh and try again.", "CONFLICT");
    }
    return Response.json({ ok: true });
  } catch (error) {
    return customerError(error);
  }
});

export const DELETE = withPageAcl(path, "DELETE", async (request) => {
  try {
    const signer = await librarySigner();
    const { id } = await request.json();
    if (typeof id !== "string" || !await removeLibrarySignature(id, signer)) {
      throw signingError("Saved signature not found.", "NOT_FOUND");
    }
    return Response.json({ ok: true });
  } catch (error) {
    return customerError(error);
  }
});
