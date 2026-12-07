import { z } from "zod";

const domainMapping = z.object({
  kind: z.literal("domain"),
  domainType: z.string().trim().min(1).max(100),
  displayField: z.string().trim().max(100).optional(),
  itemMappings: z.record(z.string(), z.string().trim().min(1).max(200)).optional(),
});

const workFlowBoardMapping = z.object({
  kind: z.literal("work_flow_board"),
  boardId: z.string().trim().min(1).max(200),
});

const identityMapping = z.object({
  kind: z.enum(["person", "team"]),
  destinationId: z.string().trim().min(1).max(200),
  label: z.string().trim().max(300).optional(),
});

export const mondayImportRequestSchema = z.object({
  boardId: z.union([z.string(), z.number()]).transform(String),
  connectionMappings: z.record(z.string(), z.discriminatedUnion("kind", [domainMapping, workFlowBoardMapping, z.object({ kind: z.literal("preserve") })])).optional(),
  automationMappings: z.record(z.string(), z.string().trim().min(1)).optional(),
  identityMappings: z.record(z.string(), identityMapping).optional(),
  archivedPolicy: z.enum(["exclude", "provided_ids"]),
  archivedItemIds: z.array(z.union([z.string(), z.number()]).transform(String)).max(10000).optional(),
  migrationMode: z.enum(["initial", "delta"]).optional(),
  cutoverAcknowledged: z.boolean().optional(),
  missingItemPolicy: z.enum(["preserve", "archive"]).optional(),
});
