import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import { reviewBonusRegister, updateBonus } from "@/lib/review-bonuses/store";
const path = "/api/dashboard/payroll/review-bonuses";
const worker = z.string().regex(/^(employee|installer):\d+$/);
const input = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("aliases"),
    worker,
    aliases: z.array(z.string().trim().min(2).max(80)).max(20),
  }),
  z.object({
    action: z.literal("confirm"),
    review: z.string().max(500),
    revision: z.number().int().positive(),
    project: z.string().trim().min(1).max(250),
    workers: z.array(worker).max(100),
  }),
]);
export const GET = withPageAcl(path, "GET", async () =>
  Response.json(await reviewBonusRegister()),
);
export const POST = withPageAcl(path, "POST", async (request) => {
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return Response.json(
      { error: "Check the project and recipients." },
      { status: 400 },
    );
  try {
    await updateBonus(parsed.data, currentDashboardAcl().user);
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 409 });
  }
});
