import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { customerActor, customerError } from "@/lib/customers-route";
import { canManageEstimatorCatalog } from "@/lib/estimator-store";
import { addSupplier, listSuppliers, replaceSupplierKey, syncSupplier } from "@/lib/supplier-catalog";

function route(method, action) {
  return withPageAcl("/api/dashboard/catalog", method, async request => {
    try {
      const actor = await customerActor();
      if (!actor) return Response.json({error:"Unauthorized"}, {status:401});
      if (method !== "GET" && !await canManageEstimatorCatalog(actor))
        return Response.json({error:"Catalog administrator access required."}, {status:403});
      return Response.json(await action(request), {headers:{"Cache-Control":"no-store"}});
    } catch (error) { return customerError(error); }
  });
}

export const GET = route("GET", async () => ({items:await listSuppliers()}));
export const POST = route("POST", async request => {
  const body = await request.json();
  if (body.id && body.action === "replaceKey") return replaceSupplierKey(body.id);
  if (body.id) return {count:await syncSupplier({id:body.id, products:body.products})};
  return addSupplier(body.name, body.logo);
});
