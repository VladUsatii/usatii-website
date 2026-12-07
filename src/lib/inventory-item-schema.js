import { z } from "zod";

export const inventoryItemPatchSchema = z
  .object({
    itemName: z.string().trim().min(1).max(200).optional(),
    quantity: z.number().int().min(1).max(999).optional(),
    sku: z.string().trim().max(120).nullable().optional(),
    category: z.string().trim().max(120).nullable().optional(),
    supplierName: z.string().trim().max(160).nullable().optional(),
    manufacturerName: z.string().trim().max(160).nullable().optional(),
    notes: z.string().trim().max(3000).nullable().optional(),
  })
  .strict();
