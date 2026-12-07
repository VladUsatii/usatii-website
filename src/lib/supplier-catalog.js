import { createHash, randomBytes, randomUUID } from "node:crypto";
import { playgroundContext } from "@/lib/playground/context";
import { neon } from "@/lib/database";
import { ensureEstimatorSchema } from "@/lib/estimator-store";

const hash = value => createHash("sha256").update(value).digest("hex");
function invalid(message, code = "VALIDATION") {
  throw Object.assign(new Error(message), { code });
}

const initialized = new Map();
async function database() {
  const db = neon(process.env.DATABASE_URL || process.env.POSTGRES_URL);
  const workspace = playgroundContext()?.mode || "company";
  if (!initialized.has(workspace)) {
    initialized.set(workspace, ensureEstimatorSchema().then(() => db`
      CREATE TABLE IF NOT EXISTS estimator_catalog_suppliers (
        id UUID PRIMARY KEY, name TEXT NOT NULL, name_key TEXT UNIQUE NOT NULL,
        logo TEXT, token_hash TEXT UNIQUE NOT NULL, updated_at TIMESTAMPTZ
      )`).catch(error => { initialized.delete(workspace); throw error; }));
  }
  await initialized.get(workspace);
  return db;
}

export async function listSuppliers() {
  const db = await database();
  return db`SELECT s.id,s.name,s.logo,s.updated_at,COUNT(p.id)::int AS products
    FROM estimator_catalog_suppliers s LEFT JOIN estimator_catalog_products p
    ON p.metadata->>'supplierId'=s.id::text AND p.active
    GROUP BY s.id ORDER BY lower(s.name)`;
}

export async function addSupplier(name, logo) {
  if (logo && (typeof logo !== "string" || logo.length > 150000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(logo))) invalid("Choose a PNG, JPEG, or WebP logo under 100 KB.");
  const label = typeof name === "string" && name.trim();
  if (!label || label.length > 100) invalid("Enter a supplier name under 101 characters.");
  const db = await database();
  const token = randomBytes(32).toString("hex");
  const rows = await db`INSERT INTO estimator_catalog_suppliers(id,name,name_key,logo,token_hash)
    VALUES(${randomUUID()},${label},${label.toLowerCase()},${logo || null},${hash(token)})
    ON CONFLICT (name_key) DO NOTHING RETURNING id`;
  if (!rows.length) invalid("This supplier is already on your list.", "CONFLICT");
  return { id: rows[0].id, token };
}

export function normalizeSupplierProducts(products) {
  if (!Array.isArray(products) || !products.length || products.length > 5000)
    invalid("Send between 1 and 5,000 products at a time.");
  const seen = new Set();
  return products.map((product, index) => {
    const sku = String(product?.sku ?? "").trim();
    const name = String(product?.name ?? "").trim();
    const raw = product?.cost;
    const cost = Number(raw);
    if (!sku || !name || !["number","string"].includes(typeof raw) || !String(raw).trim() ||
        !Number.isFinite(cost) || cost < 0 || cost > 100000000 || seen.has(sku))
      invalid(`Row ${index + 2} needs a unique SKU, a product name, and a valid cost.`);
    seen.add(sku);
    return {sku,name,cents:Math.round(cost*100),unit:String(product.unit || "each").trim() || "each",
      category:String(product.category || "Materials").trim() || "Materials"};
  });
}

export async function syncSupplier({ id, token, products }) {
  const db = await database();
  const [supplier] = token
    ? await db`SELECT id,name FROM estimator_catalog_suppliers WHERE token_hash=${hash(token)}`
    : await db`SELECT id,name FROM estimator_catalog_suppliers WHERE id::text=${id}`;
  if (!supplier) invalid(token ? "Invalid connection key." : "Supplier not found.", token ? "FORBIDDEN" : "NOT_FOUND");
  const rows = normalizeSupplierProducts(products);
  await db`WITH changed AS (
    INSERT INTO estimator_catalog_products(source_id,name,sku,path_text,unit,category,unit_cost_cents,unit_price_cents,metadata)
    SELECT 'supplier:' || ${supplier.id} || ':' || r.sku,r.name,r.sku,${supplier.name},r.unit,r.category,r.cents,r.cents,
      jsonb_build_object('supplierId',${supplier.id}::text,'supplierName',${supplier.name}::text)
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(sku text,name text,unit text,category text,cents bigint)
    ORDER BY r.sku
    ON CONFLICT(source_id) WHERE source_id IS NOT NULL DO UPDATE SET
      name=excluded.name,unit=excluded.unit,category=excluded.category,unit_cost_cents=excluded.unit_cost_cents,
      unit_price_cents=CASE WHEN estimator_catalog_products.unit_price_cents=estimator_catalog_products.unit_cost_cents
      THEN excluded.unit_cost_cents ELSE estimator_catalog_products.unit_price_cents END,updated_at=now()
    RETURNING id
  ) UPDATE estimator_catalog_suppliers SET updated_at=now() WHERE id=${supplier.id}`;
  return rows.length;
}

export async function replaceSupplierKey(id) {
  const db = await database();
  const token = randomBytes(32).toString("hex");
  const rows = await db`UPDATE estimator_catalog_suppliers SET token_hash=${hash(token)}
    WHERE id::text=${id} RETURNING id`;
  if (!rows.length) invalid("Supplier not found.", "NOT_FOUND");
  return {id, token};
}
