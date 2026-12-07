// Coordinates are PDF points measured from the lower-left of the Letter template.
const fail = (message) => {
  throw Object.assign(new Error(message), { status: 409 });
};
const normalized = (text) => text.normalize("NFKC").replace(/\s+/g, " ").trim();
const same = (a, b) =>
  normalized(a).toLowerCase() === normalized(b).toLowerCase();
const currency = /^(?:-?\$|\$-)(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{2})?$/;
function cents(s) {
  if (!currency.test(s)) fail("Review the printed dollar amount.");
  return Math.round(Number(s.replace(/[$,]/g, "")) * 100);
}
function rows(tokens) {
  const result = [];
  for (const t of [...tokens].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const last = result.at(-1);
    if (last && Math.abs(last[0].y - t.y) < 2.5) last.push(t);
    else result.push([t]);
  }
  return result.map((row) => row.sort((a, b) => a.x - b.x));
}
function text(row) {
  let s = "",
    right = -Infinity;
  for (const t of row) {
    s += (t.x - right > 1 ? " " : "") + t.s;
    right = t.x + t.w;
  }
  return normalized(s);
}
function anchor(page, s) {
  const matches = page.tokens.filter((t) => same(t.s, s));
  if (matches.length !== 1) fail("Expected a single “" + s + "” field.");
  return matches[0];
}
const stages = {
  deposit: "deposit",
  "material payment": "material",
  "progress payment": "progress",
  "progress payment 1": "progress",
  "progress payment 2": "progress2",
  "final payment": "final",
};
function schedule(lines) {
  const result = {
      deposit: 0,
      material: 0,
      progress: 0,
      progress2: 0,
      final: 0,
    },
    seen = new Set();
  for (const line of lines) {
    const match = line.match(/^(.+?)(?:\s*\([^)]*\))?\s*:?\s*(-?\$[\d,.-]+)$/);
    const key = match && stages[match[1].trim().toLowerCase()];
    if (!key || seen.has(key))
      fail("Review the installment row “" + line + "”.");
    seen.add(key);
    result[key] = cents(match[2]);
  }
  if (!seen.size) fail("Missing signed payment schedule.");
  return result;
}
export async function readBillingPages(bytes) {
  const { getDocument, OPS, Util } =
    await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    useSystemFonts: false,
  });
  try {
    const doc = await task.promise,
      pages = [];
    if (doc.numPages > 180)
      fail("Review this unusually long billing document.");
    for (let i = 1; i <= doc.numPages; i++) {
      const p = await doc.getPage(i);
      const tokens = (await p.getTextContent()).items
        .filter((t) => t.str?.trim())
        .map((t) => ({
          s: t.str.normalize("NFKC"),
          x: t.transform[4],
          y: t.transform[5],
          w: t.width,
        }));
      const images = [];
      if (tokens.some((t) => same(t.s, "Signatures"))) {
        const ops = await p.getOperatorList(),
          stack = [];
        let matrix = [1, 0, 0, 1, 0, 0];
        ops.fnArray.forEach((op, k) => {
          if (op === OPS.save) stack.push(matrix);
          if (op === OPS.restore) matrix = stack.pop() || matrix;
          if (op === OPS.transform)
            matrix = Util.transform(matrix, ops.argsArray[k]);
          if (op === OPS.paintImageXObject)
            images.push({
              x: matrix[4],
              y: matrix[5],
              width: matrix[0],
              height: matrix[3],
            });
        });
      }
      pages.push({ tokens, images });
      p.cleanup();
    }
    return pages;
  } finally {
    await task.destroy();
  }
}
export function parseBillingAgreement(pages, id) {
  const cover = pages[0],
    from = anchor(cover, "Prepared for:"),
    to = anchor(cover, "Prepared by:");
  const identity = rows(
    cover.tokens.filter((t) => t.y < from.y && t.y > to.y),
  ).map(text);
  const contact = identity.findIndex((s) =>
    /@|\d{3}[- )]*\d{3}[- ]*\d{4}/.test(s),
  );
  if (contact < 1)
    fail("Review the customer name and address on the agreement cover.");
  const customer = identity[0],
    address = identity
      .slice(1, contact)
      .filter((line) => /[\p{L}\d]/u.test(line));
  const billingEmail = identity[contact].match(
    /[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/,
  )?.[0];
  if (address.length < 2 && (address.length || !billingEmail))
    fail("Review the billing contact on the agreement cover.");
  const idx = pages.findIndex((p) =>
    p.tokens.some((t) => same(t.s, "Total Contract Amount")),
  );
  if (idx < 1) fail("Missing agreement total.");
  const totals = pages[idx],
    totalLabel = anchor(totals, "Total Contract Amount"),
    heading = anchor(totals, "Payment Schedule"),
    sign = anchor(totals, "Signatures");
  const prices = totals.tokens.filter(
    (t) =>
      Math.abs(t.y - totalLabel.y) < 2 &&
      t.x > totalLabel.x &&
      t.x < heading.x &&
      currency.test(t.s),
  );
  if (prices.length !== 1) fail("Ambiguous agreement total.");
  for (const label of ["Homeowner 1", "Rebuildit Representative"]) {
    const col = anchor(totals, label);
    const signature = totals.tokens.find(
      (t) => same(t.s, "Signature") && Math.abs(t.x - col.x) < 3 && t.y < col.y,
    );
    if (
      !signature ||
      !totals.images.some(
        (i) =>
          i.x >= col.x &&
          i.x < col.x + 150 &&
          i.y > signature.y - 10 &&
          i.y < signature.y + 24 &&
          i.width > 15 &&
          i.height > 3,
      )
    )
      fail("Review the " + label + " signature.");
  }
  const installments = schedule(
    rows(
      totals.tokens.filter(
        (t) => t.x >= heading.x - 2 && t.y < heading.y - 2 && t.y > sign.y + 2,
      ),
    ).map(text),
  );
  const scope = [];
  for (let n = 1; n <= idx; n++) {
    const p = pages[n],
      header = p.tokens.find((t) => same(t.s, "PRODUCT"));
    if (!header && (n === idx || !scope.length)) continue;
    const section = p.tokens.filter(
      (t) =>
        t.y < (header?.y ?? 725) - 2 &&
        t.y > 36 &&
        (n !== idx || t.y > anchor(totals, "Total Order").y),
    );
    for (const row of rows(section)) {
      if (row.some((t) => currency.test(t.s)))
        fail("Itemized prices need a matching agreement template.");
      const detail = text(row);
      if (detail) scope.push(detail);
    }
  }
  if (!scope.length) fail("Missing included product detail.");
  const netCents = cents(prices[0].s);
  if (Object.values(installments).reduce((a, b) => a + b, 0) !== netCents)
    fail("Agreement installments differ from the printed total.");
  return {
    customer,
    billingAddress: address.join("\n"),
    billingEmail,
    installments,
    blockers: [],
    documents: [
      {
        role: "agreement",
        assetId: id,
        executed: true,
        netCents,
        lines: [
          {
            name: "Contract scope",
            detail: scope.join("\n"),
            page: 2,
            amountCents: netCents,
          },
        ],
      },
    ],
  };
}
export function applyBillingAddendum(scope, pages, id) {
  const page = pages[0],
    owner = anchor(page, "OWNER NAME 1"),
    addr = anchor(page, "ADDRESS");
  const valueBelow = (label) =>
    page.tokens.filter(
      (t) => t.y < label.y && t.y > label.y - 15 && t.x >= label.x && t.x < 230,
    );
  if (
    !valueBelow(owner).some((t) => same(t.s, scope.customer)) ||
    !valueBelow(addr).some((t) =>
      same(t.s, scope.billingAddress.split("\n")[0]),
    )
  )
    fail("Addendum owner or address differs from the agreement.");
  const envelope = page.tokens
    .map((t) => t.s)
    .join(" ")
    .match(/Envelope ID:\s*([a-f\d-]{36})/i)?.[1];
  const certificate = pages
    .slice(1)
    .map((p) => p.tokens.map((t) => t.s).join(" "))
    .join(" ");
  if (
    !envelope ||
    !certificate.toLowerCase().includes(envelope.toLowerCase()) ||
    !/Status:\s*Completed/i.test(certificate) ||
    !/Signed:\s*\d/i.test(certificate)
  )
    fail("Review the addendum completion certificate.");
  const original = anchor(page, "ORIGINAL"),
    revised = anchor(page, "REVISED"),
    bottom = anchor(page, "YEAR HOME BUILT:");
  const grid = page.tokens.filter(
    (t) => t.y < Math.min(original.y, revised.y) - 3 && t.y > bottom.y + 8,
  );
  const columns = [
    grid.filter((t) => t.x < revised.x - 4),
    grid.filter((t) => t.x >= revised.x - 4),
  ].map((tokens) => {
    const lines = rows(tokens).map(text);
    const first = lines.shift()?.match(/^Contract:\s*(.+)$/i);
    if (!first) fail("Missing addendum contract amount.");
    return { total: cents(first[1]), payments: schedule(lines) };
  });
  const [before, after] = columns;
  if (
    before.total !== scope.documents.reduce((n, d) => n + d.netCents, 0) ||
    Object.keys(stages).some(
      (label) =>
        before.payments[stages[label]] !== scope.installments[stages[label]],
    )
  )
    fail(
      "Original addendum column differs from the preceding signed schedule.",
    );
  if (Object.values(after.payments).reduce((a, b) => a + b, 0) !== after.total)
    fail("Revised payment schedule differs from addendum total.");
  const top = page.tokens.find((t) =>
    /specifically described additional work/i.test(t.s),
  );
  if (!top) fail("Missing additional work description.");
  const detail = rows(
    page.tokens.filter((t) => t.y < top.y - 2 && t.y > original.y + 3),
  )
    .map(text)
    .join(" ");
  if (!detail) fail("Empty additional work description.");
  const amount = after.total - before.total;
  const printed = page.tokens.filter(
    (t) => currency.test(t.s) && t.y > 215 && t.y < 237 && t.x > 400,
  );
  if (printed.length !== 1 || cents(printed[0].s) !== amount)
    fail("Printed change-order charge differs from the revised contract.");
  scope.documents.push({
    assetId: id,
    role: "addendum",
    executed: true,
    netCents: amount,
    lines: [{ name: "Change Order", detail, page: 1, amountCents: amount }],
  });
  scope.installments = after.payments;
}
