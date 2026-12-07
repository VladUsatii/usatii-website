export const MAX_AGREEMENT_PDF_BYTES = 25 * 1024 * 1024;
export const AGREEMENT_REVIEW_PROMPT = "Review this agreement, check for revisions or addenda, verify the permit line and fee, and compare it with recent Monday updates.";
export const AGREEMENT_QUESTIONS = [
  "What changed in the agreement or addenda?",
  "Is a permit required, and how does the agreement charge compare with official fees?",
  "What conflicts with recent Monday updates and replies?",
];

export function isLibraryAgreementPdf(file, folderNames = []) {
  return Boolean(file && (file.mimeType === "application/pdf" || /\.pdf$/i.test(file.name))
    && (/\bagreements?\b/i.test(file.name.replaceAll("_", " ")) || folderNames.some((name) => /^agreements?$/i.test(name))));
}
