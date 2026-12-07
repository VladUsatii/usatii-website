import { z } from "zod";

export const discussionTarget = z.object({
  realm: z.string().min(1).max(128),
  type: z.string().min(1).max(80),
  id: z.string().min(1).max(256),
});
