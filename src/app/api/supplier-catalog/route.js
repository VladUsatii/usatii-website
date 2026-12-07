import { customerError } from "@/lib/customers-route";
import { syncSupplier } from "@/lib/supplier-catalog";

export async function POST(request) {
  const token = /^Bearer ([a-f0-9]{64})$/i.exec(request.headers.get("authorization") || "")?.[1];
  if (!token) return Response.json({error:"A supplier connection key is required."}, {status:401});
  try {
    let body;
    try { body = await request.json(); }
    catch { return Response.json({error:"Expected a JSON product list."}, {status:400}); }
    return Response.json({count:await syncSupplier({token,products:body?.products})});
  } catch (error) { return customerError(error); }
}
