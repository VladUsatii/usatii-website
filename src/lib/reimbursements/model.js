import { z } from "zod";

export const categories = [
  "Gas",
  "Food and drink",
  "Materials",
  "Miscellaneous",
];
export const statuses = ["Submitted", "Approved", "Declined", "Paid"];
export const claimFields = z.object({
  category: z.enum(categories),
  notes: z.string().trim().max(1000).default(""),
  items: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(160),
        cents: z.number().int().positive().max(100000000),
      }),
    )
    .min(1)
    .max(100),
});

export function receiptItems(text) {
  return text
    .split(/\r?\n/)
    .flatMap((line) => {
      const match = line
        .trim()
        .match(/^(.+?)\s+\$?([\d,]+[.]\d{2})\s*[A-Z]?$/i);
      if (
        !match ||
        /^(?:sub\s*total|total|tax|sales tax|balance|change|cash|credit|debit|visa|mastercard|amount due|payment)\b/i.test(
          match[1],
        )
      )
        return [];
      const cents = Math.round(Number(match[2].replaceAll(",", "")) * 100);
      return cents > 0 && cents <= 100000000
        ? [{ name: match[1].trim().slice(0, 160), cents }]
        : [];
    })
    .slice(0, 100);
}
