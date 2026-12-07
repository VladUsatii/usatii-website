import { z } from "zod";
import sharp from "sharp";
import { claimFields, statuses } from "./model";
import {
  changeClaim,
  fail,
  listClaims,
  receiptImage,
  submitClaim,
} from "./store";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import { mobileData } from "@/lib/mobile/response";

const identity = z.object({
  id: z.uuid(),
  version: z.number().int().positive(),
});
const create = claimFields.extend({
  id: z.uuid(),
  shiftId: z.string().regex(/^\d{1,18}$/),
  photo: z
    .string()
    .min(4)
    .max(2800000)
    .regex(/^[A-Za-z0-9+/]+=*$/),
});
function errorResponse(error) {
  const status =
    error instanceof z.ZodError || error instanceof SyntaxError
      ? 400
      : error.status || 503;
  return Response.json(
    {
      error:
        status === 400
          ? "Check your receipt, item names and prices."
          : status === 503
            ? "Reimbursements are temporarily unavailable."
            : error.message,
    },
    { status },
  );
}
export async function createClaim(request, kind, mobile = false) {
  try {
    const user =
      kind === "installer"
        ? null
        : currentDashboardAcl()?.user;
    if (!user) throw fail("Sign in to save a reimbursement.", 401);
    const claim = create.parse(await request.json());
    let bytes;
    try {
      const image = sharp(Buffer.from(claim.photo, "base64"), {
        limitInputPixels: 40000000,
      });
      if (
        !["jpeg", "png", "webp", "heif", "gif", "tiff", "avif"].includes(
          (await image.metadata()).format,
        )
      )
        throw Error();
      bytes = await image
        .rotate()
        .resize({
          width: 2200,
          height: 3000,
          fit: "inside",
          withoutEnlargement: true,
        })
        .jpeg({ quality: 85 })
        .toBuffer();
    } catch {
      throw fail("Choose a readable receipt photo.", 422);
    }
    const result = await submitClaim(kind, user, claim, bytes);
    return mobile ? mobileData(request, result) : Response.json(result);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function accountingClaims(request) {
  try {
    if (request.method === "GET") {
      const receipt = new URL(request.url).searchParams.get("receipt");
      if (receipt)
        return new Response(await receiptImage(z.uuid().parse(receipt)), {
          headers: {
            "Content-Type": "image/jpeg",
            "X-Content-Type-Options": "nosniff",
          },
        });
      return Response.json({
        claims: await listClaims(),
        canEdit: currentDashboardAcl()?.pages?.accounting?.write === true,
      });
    }
    const remove = request.method === "DELETE";
    const schema = remove
      ? identity
      : identity.merge(claimFields).extend({ status: z.enum(statuses) });
    await changeClaim(schema.parse(await request.json()), remove);
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
