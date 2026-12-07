import "server-only";
import { z } from "zod";
import { catalogImageTypes } from "@/lib/catalog-image-upload";
import { dashboardRouteOperation, boundedLimit, jsonFields, optionalText, recordId, text } from "./dashboard-route-operation";

const route = (description, options) => dashboardRouteOperation("catalog", description, options);
const catalog = () => import("@/app/api/dashboard/catalog/route");
const product = () => import("@/app/api/dashboard/catalog/[id]/route");
const params = { id: recordId };
const currency = z.number().min(0).max(100000000);
const expectedUpdatedAt = z.iso.datetime({ offset: true }).nullable();
const productFields = {
  name: text(240), category: text(120), unit: text(60), subcategory: optionalText(160), description: optionalText(5000),
  sku: optionalText(160), manufacturer: optionalText(180), sourceId: optionalText(180), path: optionalText(2000),
  unitCost: currency.optional(), unitPrice: currency.optional(), taxable: z.boolean().optional(), active: z.boolean().optional(),
  sortOrder: z.number().int().min(-2147483648).max(2147483647).optional(), imageUrl: optionalText(1000),
};
const configuration = z.object({
  optionGroups: z.array(z.object({ values: z.array(jsonFields).optional() }).catchall(z.unknown())).max(1000),
}).catchall(z.unknown());

async function requireCatalogManager({ user }) {
  const { canManageEstimatorCatalog } = await import("@/lib/estimator-store");
  if (!await canManageEstimatorCatalog(user)) {
    throw Object.assign(new Error("Catalog management access is required."), { status: 403, preExecution: true });
  }
}

function checkRevision(current, expected) {
  if (!current || (current.updatedAt == null ? null : +new Date(current.updatedAt)) !== (expected == null ? null : +new Date(expected))) {
    throw Object.assign(new Error("The catalog record changed. Read it again before proceeding."), { status: 409, preExecution: true });
  }
}

async function checkProduct(context, { id, expectedUpdatedAt }) {
  await requireCatalogManager(context);
  const { getCatalogProduct } = await import("@/lib/estimator-store");
  checkRevision(await getCatalogProduct(id), expectedUpdatedAt);
}

export const catalogOperations = {
  list_catalog_products_for_management: route("List catalog products by category, manufacturer or search term. Inactive products require catalog management access.", {
    load: catalog, query: { q: optionalText(160), category: optionalText(120), subcategory: optionalText(180),
      manufacturer: optionalText(180), inactive: z.enum(["0", "1"]).optional(), limit: boundedLimit, offset: z.number().int().nonnegative().optional() },
  }),
  create_catalog_product: route("Add an Estimator Catalog product. Unit cost and unit price are in dollars.", {
    load: catalog, method: "POST", authorize: requireCatalogManager,
    body: z.strictObject({ ...productFields, metadata: configuration.optional() }),
  }),
  update_catalog_product: route("Change a catalog product's details, price, category, image or active status. Supply its latest updatedAt timestamp.", {
    path: "/[id]", load: product, params, method: "PATCH", query: { expectedUpdatedAt }, authorize: checkProduct,
    body: z.object(productFields).partial().strict(),
  }),
  propose_catalog_product_deletion: route("Permanently delete a catalog product. Supply its latest updatedAt timestamp.", {
    path: "/[id]", load: product, params, method: "DELETE", query: { expectedUpdatedAt }, review: true, authorize: checkProduct,
  }),
  update_catalog_product_option_graph: route("Replace a product's full option configuration. Read the current product first and preserve unrelated metadata.", {
    path: "/[id]/configuration", load: () => import("@/app/api/dashboard/catalog/[id]/configuration/route"), params,
    method: "PUT", query: { expectedUpdatedAt }, authorize: checkProduct, body: z.strictObject({ metadata: configuration }),
  }),
  open_catalog_product_image: {
    page: "catalog", description: "Get the authenticated dashboard link for the saved product image.",
    args: z.strictObject(params),
    async run(_context, { id }) {
      const { getCatalogProductImage } = await import("@/lib/estimator-store");
      if (!(await getCatalogProductImage(id))?.imageUrl) throw Object.assign(new Error("Product image not found."), { status: 404 });
      return { url: `https://usatii.com/api/dashboard/catalog/${id}/image/` };
    },
  },
  upload_catalog_product_image: {
    page: "catalog", write: true, description: "Upload an image to the public Catalog asset store and return its URL. Apply the URL to the intended product separately.",
    args: z.strictObject({ contentType: z.enum(catalogImageTypes), base64: text(4000000) }),
    async run(context, { contentType, base64 }) {
      await requireCatalogManager(context);
      const bytes = Buffer.from(base64, "base64");
      if (bytes.toString("base64") !== base64) throw new Error("Provide valid base64 image data.");
      const { uploadCatalogImage } = await import("@/lib/catalog-image-upload");
      return uploadCatalogImage(bytes, contentType);
    },
  },
};
