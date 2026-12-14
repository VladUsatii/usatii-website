import { paymentScheduleAmounts, scheduleError } from "./payment-schedule.js";
import { readFile } from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb } from "pdf-lib";
import sharp from "sharp";

const CONTACT_EMAIL = "vlad@usatii.com";

export function proposalContact(customer, metadata = {}) {
  const rep = String(metadata.salesRepName || customer.assignee || "").trim();
  const email = String(metadata.salesRepEmail || (rep.includes("@") ? rep : "")).trim().toLowerCase();
  const isVlad = email === CONTACT_EMAIL || (!email && /^vlad(?:imir)? usatii$/i.test(rep));
  return {
    name: isVlad ? "Vlad Usatii" : rep || email || "USATII Team",
    contact: isVlad ? CONTACT_EMAIL + " (CEO)" : CONTACT_EMAIL,
  };
}

const STREET = "144 Crittenden Way Apt 5";
const CITY = "Rochester, NY 14623";
const ADDRESS = `${STREET}, ${CITY}`;
const WIDTH = 612;
const HEIGHT = 792;
const SCALE = 0.48; // Source master is 1275 x 1650 at 150 DPI.
const BLACK = rgb(0.12, 0.13, 0.14);
const RULE = rgb(0.82, 0.84, 0.86);

const clean = (value) => String(value ?? "").normalize("NFKD").replace(/[\u2010-\u2015]/g, "-").replace(/[^\x20-\x7E\n]/g, "");
const money = (value) => Number(value || 0).toLocaleString("en-US", { style: "currency", currency: "USD" });
const date = (value = new Date()) => new Date(value).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "2-digit", day: "2-digit", year: "numeric" });
const x = (pixels) => pixels * SCALE;
const y = (topPixels) => HEIGHT - topPixels * SCALE;

function wrap(text, font, size, width) {
  const output = [];
  for (const paragraph of clean(text).split(/\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    let line = "";
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (line && font.widthOfTextAtSize(next, size) > width) { output.push(line); line = word; }
      else line = next;
    }
    output.push(line);
  }
  return output.length ? output : [""];
}

async function normalizeImage(bytes, { width = 1500, height = 1500 } = {}) {
  return sharp(bytes, { limitInputPixels: 45_000_000 }).rotate().resize({ width, height, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
}

export async function buildAgreementPdf({ customer, estimate, beforePhotos = [], attachments = [], productImages = [], generatedAt = new Date(), documentKind = "agreement", includeFormFields = false }) {
  if (!estimate?.metadata?.estimate) throw Object.assign(new Error("The selected entry is not an estimate."), { code: "VALIDATION" });
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const root = process.cwd();
  const [regularBytes, boldBytes, coverLogoBytes] = await Promise.all([
    readFile(path.join(root, "public/fonts/OpenSans-Regular.ttf")),
    readFile(path.join(root, "public/fonts/OpenSans-Bold.ttf")),
    readFile(path.join(root, "public/templates/usatii-agreement/logo.png")),
  ]);
  const [regular, bold, coverLogo] = await Promise.all([
    pdf.embedFont(new Uint8Array(regularBytes), { subset: true }),
    pdf.embedFont(new Uint8Array(boldBytes), { subset: true }),
    pdf.embedPng(coverLogoBytes),
  ]);
  const masterCache = new Map();
  const formFields = [];
  const attachedPages = new Set();
  const formFieldCounts = new Map();

  async function master(number) {
    if (!masterCache.has(number)) {
      const bytes = await readFile(path.join(root, "public/templates/usatii-agreement", `page-${String(number).padStart(2, "0")}.png`));
      masterCache.set(number, await pdf.embedPng(new Uint8Array(bytes)));
    }
    return masterCache.get(number);
  }
  function logo(page, left, top, width) {
    const height = width * coverLogo.height / coverLogo.width;
    page.drawImage(coverLogo, { x: x(left), y: y(top + height), width: x(width), height: x(height) });
  }

  async function addMaster(number) {
    const page = pdf.addPage([WIDTH, HEIGHT]);
    if (number >= 6 && number <= 18) {
      drawServiceSheet(page, number);
    } else {
      page.drawImage(await master(number), { x: 0, y: 0, width: WIDTH, height: HEIGHT });
      if ([2, 5, 19].includes(number)) logo(page, 82, 39, 228);
      if (number === 2) drawPx(page, "Operator", 138, 265, 20, bold);
      if (number === 5) {
        ["Operator 1", "Operator 2", "USATII Representative"].forEach((label, i) =>
          drawPx(page, label, 94 + i * 375, 471, 20, bold));
        // The master has a baked-in Deposit label. Replace the entire schedule body.
        page.drawRectangle({x:x(660), y:y(363), width:x(540), height:x(151), color:rgb(1,1,1)});
      }
      if (number === 33) logo(page, 1000, 25, 205);
    }
    return page;
  }

  // Coordinates match the guided fields on the 1275 x 1650 forms.
  function drawServiceSheet(page, n) {
    const titles = [
      "SERVICES AGREEMENT", "PROJECT DETAILS", "PROJECT RESPONSIBILITIES",
      "DELIVERY AND PAYMENT", "SCHEDULE AND DISCOUNTS", "PROJECT AUTHORIZATION",
      "NEW YORK NOTICES", "EXISTING SYSTEMS", "PUBLICITY PERMISSION",
      "NOTICE OF CANCELLATION", "DISPUTE RESOLUTION", "ADDITIONAL TERMS AND CONDITIONS",
      "ADDITIONAL TERMS AND CONDITIONS",
    ];
    const accent = rgb(119/255, 36/255, 206/255);
    const text = (value, left, top, size = 22, font = regular) => drawPx(page, value, left, top, size, font);
    const center = (value, top, size = 24) => centeredPx(page, value, 637, top, size, bold);
    function block(top, title, body, left = 66, width = 1140, size = 24) {
      if (title) text(title, left, top, size + 1, bold);
      const lines = wrap(body, regular, x(size), x(width));
      lines.forEach((line, i) => text(line, left, top + (i + Number(Boolean(title))) * (size + 7), size));
    }
    function band(top, title) {
      page.drawRectangle({ x:x(60), y:y(top+40), width:x(1155), height:x(40), color:accent });
      centeredPx(page, title, 637, top+29, 23, bold, {color:rgb(1,1,1)});
    }
    function blank(left, top, width, label) {
      linePx(page, left, top, left + width);
      centeredPx(page, label, left + width/2, top+19, 16);
    }
    logo(page, 61, 24, 332);
    text(ADDRESS, 63, 149, 19, bold);
    text(CONTACT_EMAIL, 63, 172, 19, bold);
    text(titles[n-6], 448, 79, 29, bold);
    linePx(page, 60, 1534, 1215, RULE, 2);
    text("USATII", 61, 1570, 18, bold);
    text("Rochester, New York", 1030, 1570, 18);
    switch (n) {
      case 6:
        center("Electronic records and signatures", 226);
        block(273, "", "USATII and the business identified on the order (the Operator) agree to the services, price and payment schedule in this packet. Operator 1 and Operator 2 are authorized signers for that business. A second signature is optional unless the parties agree otherwise.");
        block(440, "Choice of format", "Under New York State Technology Law sections 304 and 309, you may choose to sign electronically or on paper. By signing electronically, you intend your signature to authenticate this agreement. You may decline electronic signing and request a paper copy from USATII at the address above.");
        block(655, "Keeping a copy", "Review every page and attachment before signing. You need a PDF reader and a way to save or print the packet. USATII will provide a completed copy. Tell USATII if you cannot open the file or if your delivery address changes.");
        block(1150, "Acknowledgment of terms", "Each signer confirms authority to act for the party indicated and acknowledges receipt of the order, project details, addenda and cancellation form. Signing here does not request cancellation or grant publicity rights.");
        break;
      case 7:
        text("Deliverables, milestones, acceptance criteria and exclusions", 65, 220, 22, bold);
        for (let i=0; i<=13; i++) linePx(page, 65, 239+i*67, 1210, RULE);
        text("Scope acknowledgment", 65, 1162, 22, bold);
        blank(388, 1169, 120, "Initials");
        block(1240, "Scope of services", "The selected estimate defines the work included in the price. Use the space above to record agreed details before signing. Changes to scope, price or delivery dates require written approval by both parties.");
        break;
      case 8:
        block(236, "Working together", "USATII will perform the listed digital services with reasonable care. The Operator will designate a contact who can answer questions and approve work. Initial each section below.");
        [
          [408,"Project materials","The Operator will supply accurate copy, brand files, business rules and sample data needed for the work. USATII will flag missing items and explain how they affect the schedule. The Operator retains ownership of the materials it provides."],
          [657,"Permission to use materials","The Operator confirms it has the rights needed for USATII to use the supplied content for this project. USATII will use that content only to perform the agreed services."],
          [857,"Existing systems","Both parties will document known issues on the existing systems sheet. Repairs outside the agreed scope require a change order."],
          [1007,"Access and credentials","The Operator will grant named accounts the access needed for the project. Both parties will use secure credential sharing and limit access to authorized personnel. Do not write passwords, tokens or private keys in this packet."],
          [1303,"Review and approval","The Operator will check drafts against the agreed criteria and provide consolidated feedback. USATII will address issues within scope before the parties approve release."],
        ].forEach(([top,title,body])=>{blank(62,top+44,88,"Initials");block(top+24,title,body,182,1020);});
        break;
      case 9:
        [
          [190,"The Operator will confirm who can approve deployment and publication."],
          [265,"Additional costs require the Operator's written approval before purchase."],
          [339,"USATII will test the agreed functions in the specified environment and report known limitations. The Operator will confirm a backup and recovery plan before USATII makes changes to live systems."],
          [539,"USATII will provide the agreed files and documentation at handoff. Both parties will remove access that is no longer needed."],
          [688,"The final balance is payable at the agreed handoff milestone, subject to the signed payment schedule."],
          [791,"Changes after acceptance, new features and ongoing support require a separate written scope unless the order already includes them."],
        ].forEach(([top,body])=>{blank(49,top+44,84,"Initials");block(top+25,"",body,161,1040,22);});
        block(977, "Payment schedule", "The payment schedule on the order lists the amounts due at each milestone. Percentages are calculated on the total contract amount. Any deposit counts toward that total.");
        blank(103,1287,303,"USATII Representative");
        [1243,1307].forEach((top,i)=>{blank(522,top+44,303,`Operator ${i+1} signature`);blank(922,top+44,303,"Date");});
        break;
      case 10:
        band(267,"AGREED DISCOUNT");
        block(357,"","Only discounts shown on the signed order reduce the price. An empty discount line means no additional discount applies.");
        band(519,"TERMS OF THE DISCOUNT");
        block(612,"","Any condition tied to a discount must appear in the signed order or an approved change. Publicity permission is optional and does not affect the price.");
        band(768,"PROJECT UPDATES");
        block(858,"","Use the project contact listed on the order for questions about upcoming reviews, delivery dates and milestones.");
        band(988,"SCHEDULE CHANGES");
        block(1077,"","If either party expects a delay, it will tell the other party promptly, explain the impact and propose revised dates. Both parties must approve changes to the agreed schedule.");
        blank(60,1327,301,"USATII Representative");
        [1265,1327].forEach((top,i)=>{blank(503,top,302,`Operator ${i+1} signature`);blank(912,top,299,"Date");});
        break;
      case 11:
        block(244,"","The Operator authorizes USATII to begin the services on the agreed start date. This authorization covers only the work in the signed order and its approved changes.");
        block(918,"Before work begins","Confirm the business name, address, primary contact and project owner. Identify the systems, environments and accounts that the project covers. USATII will confirm any missing access or approvals before scheduling work that depends on them.");
        block(1200,"Before release","USATII will provide a preview or demonstration where appropriate. The Operator will review the work and approve publication, live deployment or a campaign launch in writing before it goes live.");
        break;
      case 12:
        block(258,"New York law","New York law governs this business services agreement, subject to applicable federal law and any mandatory protections that cannot be waived. The parties intend this agreement for services acquired for business use.");
        block(492,"Electronic documents","New York State Technology Law sections 304 and 309 address electronic signatures and voluntary use of electronic records. Either party may ask to sign on paper. Keep a complete copy of the signed packet and approved changes.");
        block(751,"Personal information","Each party will maintain reasonable administrative, technical and physical safeguards for private information as required by New York General Business Law section 899-bb where applicable. Each party will meet its own legal notice obligations.");
        block(1016,"Preservation of rights","This packet does not limit a nonwaivable cancellation right, remedy or notice period. A signature below confirms receipt of these notices. It does not waive any rights.");
        [1358,1434].forEach((top,i)=>{blank(108,top,479,`Operator ${i+1} signature`);blank(680,top,484,"Date");});
        break;
      case 13:
        block(253,"","List existing issues and dependencies that could affect delivery. Include system names and versions where useful. Omit confidential account details and personal data.");
        ["Websites, domains and hosting","Software, data and integrations","Known defects and access limitations"].forEach((label,i)=>{
          const top=[455,630,810][i];
          text(label,70,top-14,22,bold);
          page.drawRectangle({x:x(70),y:y(top+110),width:x(1120),height:x(110),borderColor:RULE,borderWidth:1});
        });
        break;
      case 14:
        block(232,"Optional permission","Initial only the uses you approve. Leave all choices blank to withhold permission. USATII will obtain any required separate written consent from identifiable individuals before using their names, images or voices in advertising.");
        [
          [438,"Project images","USATII may show approved screenshots or examples of the finished work in its portfolio."],
          [588,"Comments","USATII may publish the Operator's approved testimonial in its marketing materials."],
          [762,"Business name and logo","USATII may identify the Operator by its approved business name and logo in project descriptions."],
          [1010,"Decline all uses","USATII may not use the project for publicity. Select this option alone."],
        ].forEach(([top,title,body])=>{block(top,title,body,66,867,22);blank(998,top+44,128,"Initials");});
        block(904,"","This permission excludes private data. The Operator may withdraw permission for future uses by written notice to USATII.",66,1140,21);
        break;
      case 15:
        block(252,"How to give notice","To request cancellation, identify the business, agreement and affected services. State the requested effective date and have an authorized signer sign the request. Keep a copy and send it to the address below.");
        block(480,"When cancellation takes effect","The signed terms and applicable law determine the effective date and any amounts due. Use any other notice method the law allows. Signing the receipt on the left does not cancel the agreement.");
        ["USATII Attn: Cancellation", STREET, CITY].forEach((line,i)=>center(line,731+i*30));
        text("Requested effective date (if cancelling)",65,850,19,bold);
        linePx(page,455,854,705);
        break;
      case 16:
        block(255,"Raising a concern","Send the other party a written description of the issue, the affected deliverables and the outcome you seek. Include relevant approvals or invoices and identify a contact who can discuss the issue.");
        block(476,"Direct discussion","The parties will try to resolve the issue in good faith. A written resolution signed by both parties will govern the matters it addresses. Neither party must delay a filing necessary to preserve its rights.");
        block(690,"Optional mediation","The parties may jointly choose a neutral mediator and agree on costs in writing. Initialing below expresses interest only. It does not require mediation or binding arbitration.");
        blank(60,938,140,"Optional initials");
        block(1050,"Court proceedings","If the parties cannot resolve the dispute, either may seek relief in a court with jurisdiction. Nothing in this agreement prevents either party from requesting urgent relief or contacting an appropriate government agency.");
        break;
      case 17:
        [
          ["Agreement documents","These terms, the signed order, project details and signed addenda form the agreement. An approved written change controls only the provisions it expressly changes. If documents conflict, the parties will clarify the difference in writing before proceeding."],
          ["Delivery and acceptance","USATII will present the agreed work for review. The Operator will identify any failure to meet the written acceptance criteria. USATII will correct confirmed departures from those criteria and resubmit the work. Approval must be recorded in writing."],
          ["Materials and licenses","Each party retains its existing materials. USATII grants the Operator permission to use the delivered work for the business purposes described in the order. Any transfer of ownership or source files must be set out in writing. Third-party licenses continue to apply."],
          ["Outside services","The order will identify any included hosting, advertising spend, subscriptions or platform fees. The Operator approves separate charges in writing. Third-party platforms control their own availability and policies."],
          ["Performance","USATII will perform the agreed work with reasonable skill and care. Forecasts of traffic, sales, rankings or savings are estimates. The parties must identify any guaranteed outcome and its measurement method in the signed order."],
        ].forEach(([title,body],i)=>block(240+i*254,title,body));
        break;
      case 18:
        [
          ["Confidential information","Each party will use the other's nonpublic business information only for this project and limit access to people who need it. These duties do not restrict public information or disclosures required by law."],
          ["Data handling","The parties will agree on approved systems, permitted uses and retention before transferring sensitive data. Each party will promptly inform the other of any suspected unauthorized access affecting the project and cooperate on containment and required notices."],
          ["Billing questions","The Operator will identify any disputed charge and explain the concern in writing. The parties will review the supporting records together. Undisputed amounts remain due under the payment schedule."],
          ["Ending the engagement","The parties may end services by written agreement or as allowed by the signed order or law. They will document the effective date, work delivered, amounts owed and any refund due. USATII will return Operator materials and coordinate removal of its access."],
          ["Notices and copies","Send written notices to USATII at the Rochester address above and to the Operator at its address on the order. Either party may update its address by written notice. Each party will retain a copy of the signed agreement and all agreed changes."],
        ].forEach(([title,body],i)=>block(240+i*254,title,body));
        break;
    }
  }
  function drawPx(page, value, left, baselineTop, sizePixels, font = regular, options = {}) {
    const size = sizePixels * SCALE;
    page.drawText(clean(value), { x: x(left), y: y(baselineTop), size, font, color: BLACK, ...options });
  }
  function centeredPx(page, value, center, baselineTop, sizePixels, font = regular, options = {}) {
    const size = sizePixels * SCALE;
    const text = clean(value);
    page.drawText(text, { x: x(center) - font.widthOfTextAtSize(text, size) / 2, y: y(baselineTop), size, font, color: BLACK, ...options });
  }
  function linePx(page, left, top, right, color = BLACK, thickness = 1) {
    page.drawLine({ start: { x: x(left), y: y(top) }, end: { x: x(right), y: y(top) }, color, thickness: thickness * SCALE });
  }
  function formLine(page, { left, right, lineTop, label, labelCenter, value = "", valueLeft = left, valueSize = 23, fieldId, fieldType, required = true, role = "customer", register = true }) {
    linePx(page, left, lineTop, right, BLACK, 1.2);
    if (value) drawPx(page, value, valueLeft, lineTop - 18, valueSize);
    if (label) centeredPx(page, label, labelCenter ?? (left + right) / 2, lineTop + 19, 16);
    if (includeFormFields && register && !value) {
      const baseId = fieldId || `agreement.${String(label || "field").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "")}`;
      const occurrence = (formFieldCounts.get(baseId) || 0) + 1;
      formFieldCounts.set(baseId, occurrence);
      formFields.push({
        id: `${baseId}_${occurrence}`,
        label: label || "Agreement field",
        type: fieldType || (/signature/i.test(label || "") ? "signature" : "text"),
        pageIndex: pdf.getPageCount() - 1,
        x: left / 1275,
        y: Math.max(0, (lineTop - 38) / 1650),
        width: (right - left) / 1275,
        height: 34 / 1650,
        fontSize: 10,
        required,
        role: /representative/i.test(label || "") ? "representative" : role,
      });
    }
  }
  function formBox(page, { id, label, type = "text", left, top, width, height, required = true, fontSize, role = "customer" }) {
    if (!includeFormFields) return;
    formFields.push({
      id,
      label,
      type,
      pageIndex: pdf.getPageCount() - 1,
      x: left / 1275,
      y: top / 1650,
      width: width / 1275,
      height: height / 1650,
      required,
      role: /representative/i.test(label || "") ? "representative" : role,
      ...(fontSize ? { fontSize } : {}),
    });
  }
  async function drawContainedImage(page, bytes, box) {
    const normalized = await normalizeImage(bytes, { width: Math.round(box.width / SCALE * 2), height: Math.round(box.height / SCALE * 2) });
    const image = await pdf.embedJpg(new Uint8Array(normalized));
    const ratio = Math.min(box.width / image.width, box.height / image.height);
    const width = image.width * ratio;
    const height = image.height * ratio;
    page.drawImage(image, { x: box.left + (box.width - width) / 2, y: box.bottom + (box.height - height) / 2, width, height });
  }

  // Page 1: exact source geometry, with all source identity pixels removed.
  const cover = await addMaster(1);
  if (beforePhotos[0]) {
    try { await drawContainedImage(cover, beforePhotos[0].bytes, { left: x(420), bottom: HEIGHT - x(656), width: x(438), height: x(618) }); }
    catch (error) { throw Object.assign(new Error(`Before photo “${clean(beforePhotos[0].name || "unnamed photo")}” could not be added to the agreement.`), { code: "VALIDATION", cause: error }); }
  }
  const isProposal = documentKind === "proposal";
  const documentLabel = isProposal ? "Operator Proposal" : "Agreement";
  const coverTitle = `${customer.name || "Operator"}'s ${isProposal ? "Operator Proposal" : "Agreement"}`;
  centeredPx(cover, coverTitle, 637.5, 746, 49, bold);
  centeredPx(cover, "Prepared for:", 637.5, 834, 32, bold);
  const coverCustomer = [customer.name, customer.address1, [customer.city, customer.state, customer.postalCode].filter(Boolean).join(", "), [customer.phone, customer.email].filter(Boolean).join(" / ")].filter(Boolean);
  coverCustomer.forEach((value, index) => centeredPx(cover, value, 637.5, 864 + index * 24, 22));
  centeredPx(cover, "Prepared by:", 637.5, 1037, 34, bold);
  logo(cover, 494, 1051, 287);
  const { name: salesName, contact: salesEmail } = proposalContact(customer, estimate.metadata);
  const salesPhone = estimate.metadata?.salesRepPhone || "";
  [salesName, salesPhone, salesEmail, ADDRESS, "https://usatii.com"].filter(Boolean).forEach((value, index) => centeredPx(cover, value, 637.5, 1160 + index * 25, 21));

  const metadata = estimate.metadata || {};
  const items = Array.isArray(metadata.lineItems) ? metadata.lineItems : [];
  const preparedDate = date(metadata.updatedAt || estimate.updatedAt || estimate.createdAt || generatedAt);
  let itemPage;
  let cursorY;
  let itemTemplate = 2;
  async function startItemPage() {
    itemPage = await addMaster(itemTemplate === 2 ? 2 : 3);
    if (itemTemplate === 2) {
      if (isProposal) {
        itemPage.drawRectangle({ x: x(75), y: y(204), width: x(1125), height: x(59), color: rgb(0.035, 0.49, 0.96) });
        drawPx(itemPage, "Operator Proposal", 82, 185, 29, bold, { color: rgb(1, 1, 1) });
      }
      drawPx(itemPage, preparedDate, 415, 106, 19);
      drawPx(itemPage, isProposal ? estimate.title || "Operator Proposal" : "COPY OF CONTRACT", 570, 106, 19);
      drawPx(itemPage, salesName, 849, 106, 19);
      drawPx(itemPage, customer.name || "Operator", 137, 294, 20);
      const addressLines = [customer.address1, customer.city].filter(Boolean);
      addressLines.forEach((value, index) => drawPx(itemPage, value, 415, 294 + index * 27, 19));
      if (customer.phone) drawPx(itemPage, `Mobile: ${customer.phone}`, 693, 294, 19);
      if (customer.email) drawPx(itemPage, customer.email, 949, 294, 18);
      cursorY = y(500);
    } else cursorY = y(42);
    itemTemplate += 1;
  }
  await startItemPage();
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const name = [item.category, item.subcategory, item.description || item.name].filter(Boolean).join(" ");
    const selections = Array.isArray(item.configuration) ? item.configuration.map((option) => `${option.group}: ${option.value}`).join("; ") : "";
    const details = [item.details, selections ? `Selections: ${selections}` : ""].filter(Boolean).join(" ");
    const nameLines = wrap(name, regular, 9.25, x(860));
    const detailLines = wrap(details, regular, 8.35, x(930));
    const height = Math.max(x(72), nameLines.length * 11.5 + detailLines.length * 12.2 + 15);
    if (cursorY - height < x(105)) { await startItemPage(); }
    const top = cursorY;
    const imageData = productImages.find((image) => (image.lineId && String(image.lineId) === String(item.id)) || Number(image.index) === index);
    if (imageData?.bytes) {
      try { await drawContainedImage(itemPage, imageData.bytes, { left: x(99), bottom: top - x(49), width: x(100), height: x(49) }); }
      catch { /* The scope remains complete even if an optional catalog thumbnail is unavailable. */ }
    }
    let textY = top - 7;
    for (const line of nameLines) { itemPage.drawText(line, { x: x(221), y: textY, size: 9.25, font: regular, color: BLACK }); textY -= 11.5; }
    for (const line of detailLines) { itemPage.drawText(line, { x: x(221), y: textY, size: 8.35, font: regular, color: BLACK }); textY -= 12.2; }
    const qty = `${Number(item.quantity || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${item.unit || "ea"}`;
    itemPage.drawText(qty, { x: x(1188) - regular.widthOfTextAtSize(qty, 9.1), y: top - 7, size: 9.1, font: regular, color: BLACK });
    cursorY -= height;
    itemPage.drawLine({ start: { x: x(75), y: cursorY }, end: { x: x(1200), y: cursorY }, color: RULE, thickness: 0.45 });
    cursorY -= 10;
  }

  // Total order and payment schedule preserve the exact source page.
  const totals = await addMaster(5);
  drawPx(totals, preparedDate, 415, 106, 19);
  drawPx(totals, isProposal ? estimate.title || "Operator Proposal" : "COPY OF CONTRACT", 570, 106, 19);
  drawPx(totals, salesName, 849, 106, 19);
  const total = Number(metadata.total || 0);
  const schedule = metadata.paymentSchedule;
  const error = scheduleError(total, schedule);
  if (error) throw Object.assign(new Error(error + " Edit the estimate payment schedule."), {code:"VALIDATION"});
  const payments = schedule ? paymentScheduleAmounts(total, schedule) : [{label:"Single payment", calculatedAmount:total}];
  const rows = payments.map(row => {
    const percentage = !row.remainingBalance && !row.maxAmount && !Number(row.amount) && row.paymentType !== "fixed" && row.percent;
    return {label: clean(row.label) + (percentage ? ` (${row.percent}%)` : ""), amount:money(row.calculatedAmount)};
  });
  const detailed = rows.length > 4 || rows.some(row => regular.widthOfTextAtSize(row.label, 19) > 350);
  function drawScheduleDetails() {
    if (!detailed) return;
    let page, top = 1600;
    for (const row of rows) {
      const lines = wrap(row.label, regular, 22, 890);
      if (top + lines.length * 32 > 1510) {
        page = pdf.addPage([WIDTH, HEIGHT]);
        logo(page, 82, 39, 228);
        drawPx(page, "Payment Schedule", 82, 180, 32, bold);
        top = 245;
      }
      lines.forEach((line,i) => drawPx(page,line,82,top + i * 32,Math.min(22,890 / regular.widthOfTextAtSize(line,1))));
      drawPx(page,row.amount,1190 - regular.widthOfTextAtSize(row.amount,22),top,22);
      top += lines.length * 32 + 14;
    }
  }
  [[metadata.subtotal, 251], [-Number(metadata.discount || 0), 279], [total, 308]].forEach(([value, top]) => {
    const text = money(value); drawPx(totals, text, 610 - regular.widthOfTextAtSize(text, 9.2) / SCALE, top, 19);
  });
  const summary = detailed ? [{label:"See attached payment schedule", amount:money(total)}] : rows;
  summary.forEach(({label,amount},i) => {
    const top = 251 + i * 28;
    drawPx(totals,label,676,top,19);
    drawPx(totals,amount,1190 - regular.widthOfTextAtSize(amount,19),top,19);
  });

  if (isProposal) {
    // The copied totals master includes a signing sheet; proposals end before it.
    totals.drawRectangle({x:0,y:0,width:WIDTH,height:y(370),color:rgb(1,1,1)});
    for (const page of pdf.getPages()) {
      // Remove the Agreement heading and contractual initials/footer only in proposals.
      if (page === pdf.getPage(1) || page === totals) { page.drawRectangle({x:x(558),y:y(89),width:x(263),height:x(43),color:rgb(1,1,1)}); drawPx(page, "Proposal", 570, 70, 18, bold); }
      page.drawRectangle({x:0,y:0,width:WIDTH,height:35,color:rgb(1,1,1)});
    }
    drawScheduleDetails();
    if (items.length) {
      const perPage = 12;
      for (let start = 0; start < items.length; start += perPage) {
        const productPage = await addMaster(33);
        const pageItems = items.slice(start, start + perPage);
        for (let slot = 0; slot < pageItems.length; slot += 1) {
          const item = pageItems[slot], column = slot % 3, row = Math.floor(slot / 3), leftPx = 58 + column * 382, topPx = 150 + row * 345;
          const name = [item.category, item.subcategory, item.description || item.name].filter(Boolean).join(" ");
          const titleLines = wrap(name, bold, 7.9, x(340)).slice(0, 3);
          let titleY = y(topPx);
          titleLines.forEach((line) => { productPage.drawText(line, { x: x(leftPx), y: titleY, size: 7.9, font: bold, color: BLACK }); titleY -= 8.4; });
          const imageData = productImages.find((image) => (image.lineId && String(image.lineId) === String(item.id)) || Number(image.index) === start + slot);
          if (imageData?.bytes) try { await drawContainedImage(productPage, imageData.bytes, { left: x(leftPx + 25), bottom: HEIGHT - x(topPx + 300), width: x(300), height: x(230) }); } catch { /* Optional product image. */ }
          linePx(productPage, leftPx, topPx + 330, leftPx + 365, BLACK, 1);
        }
      }
    }
    const proposalPages = pdf.getPages();
    proposalPages.forEach((page, index) => {
      page.drawRectangle({x:0,y:0,width:WIDTH,height:35,color:rgb(1,1,1)});
      const footer = `USATII - Proposal - ${estimate.title || "Operator Proposal"} - Page ${index + 1} of ${proposalPages.length}`;
      page.drawText(footer, { x: WIDTH / 2 - regular.widthOfTextAtSize(footer, 7.8) / 2, y: 18, size: 7.8, font: regular, color: BLACK });
    });
    pdf.setTitle(`${customer.name || "Operator"} Proposal`);
    pdf.setSubject(`Proposal generated from estimate ${estimate.id || ""}`);
    pdf.setCreator("USATII Operator Proposals");
    return Buffer.from(await pdf.save({ useObjectStreams: true }));
  }

  formBox(totals, {id:"agreement.operator_1_name",label:"Operator 1 printed name",left:195,top:510,width:238,height:48});
  formBox(totals, {id:"agreement.operator_1_signature",label:"Operator 1 signature",type:"signature",left:195,top:600,width:238,height:44});
  formBox(totals, {id:"agreement.operator_1_date",label:"Operator 1 date",left:195,top:683,width:238,height:44});
  formBox(totals, {id:"agreement.operator_2_name",label:"Operator 2 name",left:570,top:510,width:238,height:48,required:false});
  formBox(totals, {id:"agreement.operator_2_signature",label:"Operator 2 signature",type:"signature",left:570,top:600,width:238,height:44,required:false});
  formBox(totals, {id:"agreement.operator_2_date",label:"Operator 2 date",left:570,top:683,width:238,height:44,required:false});
  formBox(totals, {id:"agreement.representative_signature",label:"Representative signature",type:"signature",left:944,top:510,width:238,height:48});
  formBox(totals, {id:"agreement.representative_date",label:"Representative date",left:944,top:600,width:238,height:44});


  drawScheduleDetails();
  const page6 = await addMaster(6);
  formLine(page6, { left: 65, right: 368, lineTop: 941, label: "Operator 1 printed name", value: customer.name, valueLeft: 65 });
  formLine(page6, { left: 494, right: 795, lineTop: 941, label: "Operator 1 signature" });
  formLine(page6, { left: 892, right: 1194, lineTop: 941, label: "Date" });
  formLine(page6, { left: 64, right: 366, lineTop: 1000, label: "Operator 2 printed name", required: false });
  formLine(page6, { left: 502, right: 804, lineTop: 1000, label: "Operator 2 signature", required: false });
  formLine(page6, { left: 894, right: 1196, lineTop: 1000, label: "Operator 2 date", required: false });
  formLine(page6, { left: 66, right: 369, lineTop: 1059, label: "Representative printed name", role: "representative" });
  formLine(page6, { left: 499, right: 801, lineTop: 1059, label: "Representative Signature" });
  formLine(page6, { left: 899, right: 1199, lineTop: 1059, label: "Representative date", role: "representative" });
  formLine(page6, { left: 515, right: 814, lineTop: 1426, label: "Operator 1 signature" });
  formLine(page6, { left: 902, right: 1202, lineTop: 1426, label: "Date" });
  formLine(page6, { left: 70, right: 371, lineTop: 1490, label: "Representative Signature" });
  formLine(page6, { left: 510, right: 812, lineTop: 1490, label: "Operator 2 signature", required: false });
  formLine(page6, { left: 899, right: 1197, lineTop: 1490, label: "Operator 2 date", required: false });
  const page7 = await addMaster(7);
  formBox(page7, { id: "agreement.project_details", label: "Project details", type: "textarea", left: 65, top: 235, width: 1145, height: 875, required: false, fontSize: 10 });
  formBox(page7, { id: "agreement.scope_initials", label: "Scope acknowledgment initials", type: "initials", left: 388, top: 1125, width: 120, height: 42 });
  const page8 = await addMaster(8);
  formBox(page8, { id: "agreement.materials_initials", label: "Project materials initials", type: "initials", left: 62, top: 408, width: 88, height: 44 });
  formBox(page8, { id: "agreement.permissions_initials", label: "Permission to use materials initials", type: "initials", left: 62, top: 657, width: 88, height: 44 });
  formBox(page8, { id: "agreement.systems_initials", label: "Existing systems initials", type: "initials", left: 62, top: 857, width: 88, height: 44 });
  formBox(page8, { id: "agreement.account_access_initials", label: "Account access initials", type: "initials", left: 62, top: 1007, width: 88, height: 44 });
  formBox(page8, { id: "agreement.review_initials", label: "Review and approval initials", type: "initials", left: 62, top: 1303, width: 88, height: 44 });
  const page9 = await addMaster(9);
  formBox(page9, { id: "agreement.deployment_initials", label: "Deployment approval initials", type: "initials", left: 49, top: 190, width: 84, height: 44 });
  formBox(page9, { id: "agreement.additional_cost_initials", label: "Additional costs initials", type: "initials", left: 49, top: 265, width: 84, height: 44 });
  formBox(page9, { id: "agreement.testing_initials", label: "Testing and backup initials", type: "initials", left: 49, top: 339, width: 84, height: 44 });
  formBox(page9, { id: "agreement.handoff_initials", label: "Handoff initials", type: "initials", left: 49, top: 539, width: 84, height: 44 });
  formBox(page9, { id: "agreement.final_payment_initials", label: "Final payment initials", type: "initials", left: 49, top: 688, width: 84, height: 44 });
  formBox(page9, { id: "agreement.support_initials", label: "Support and changes initials", type: "initials", left: 49, top: 791, width: 84, height: 44 });
  formBox(page9, { id: "agreement.work_terms_representative_signature", label: "Representative signature", type: "signature", left: 103, top: 1243, width: 303, height: 44 });
  formBox(page9, { id: "agreement.work_terms_customer_signature_1", label: "Operator 1 signature", type: "signature", left: 522, top: 1243, width: 303, height: 44 });
  formBox(page9, { id: "agreement.work_terms_date_1", label: "Date", type: "text", left: 922, top: 1243, width: 303, height: 44 });
  formBox(page9, { id: "agreement.work_terms_customer_signature_2", label: "Operator 2 signature", type: "signature", left: 522, top: 1307, width: 303, height: 44, required: false });
  formBox(page9, { id: "agreement.work_terms_date_2", label: "Operator 2 date", type: "text", left: 922, top: 1307, width: 303, height: 44, required: false });
  const page10 = await addMaster(10);
  formBox(page10, {id:"agreement.discount_customer_signature",label:"Schedule and discount terms signature",type:"signature",left:503,top:1220,width:302,height:45});
  formBox(page10, {id:"agreement.discount_customer_date",label:"Schedule and discount terms date",left:912,top:1220,width:299,height:45});
  formBox(page10, {id:"agreement.discount_second_signature",label:"Operator 2 signature",type:"signature",left:504,top:1282,width:302,height:45,required:false});
  formBox(page10, {id:"agreement.discount_second_date",label:"Operator 2 date",left:910,top:1282,width:299,height:45,required:false});
  formBox(page10, {id:"agreement.discount_representative_signature",label:"Representative signature",type:"signature",left:60,top:1282,width:301,height:45});
  const page11 = await addMaster(11);
  formLine(page11, { left: 80, right: 382, lineTop: 412, label: "Operator 1 printed name", value: customer.name, valueLeft: 80 });
  formLine(page11, { left: 486, right: 789, lineTop: 412, label: "Operator 1 signature" });
  formLine(page11, { left: 886, right: 1188, lineTop: 412, label: "Date" });
  formLine(page11, { left: 81, right: 384, lineTop: 486, label: "Operator 2 printed name", required: false });
  formLine(page11, { left: 488, right: 790, lineTop: 486, label: "Operator 2 signature", required: false });
  formLine(page11, { left: 888, right: 1190, lineTop: 486, label: "Operator 2 date", required: false });
  formLine(page11, { left: 489, right: 790, lineTop: 554, label: "Representative Signature" });
  formLine(page11, { left: 889, right: 1190, lineTop: 554, label: "Representative date", role: "representative" });
  drawPx(page11, customer.address1 || "", 82, 646, 37);
  linePx(page11, 80, 651, 1175);
  drawPx(page11, "Operator address", 78, 682, 20);
  drawPx(page11, customer.city || "", 68, 724, 37);
  drawPx(page11, customer.state || "", 533, 724, 37);
  drawPx(page11, customer.postalCode || "", 818, 724, 37);
  linePx(page11, 68, 738, 1162);
  drawPx(page11, "City", 68, 760, 20); drawPx(page11, "State", 532, 760, 20); drawPx(page11, "Zip", 816, 760, 20);
  const page12 = await addMaster(12);
  formBox(page12, {id:"agreement.state_notices_signature",label:"New York notices receipt signature",type:"signature",left:108,top:1310,width:479,height:48});
  formBox(page12, {id:"agreement.state_notices_date",label:"New York notices receipt date",left:680,top:1310,width:484,height:48});
  formBox(page12, {id:"agreement.state_notices_second_signature",label:"Operator 2 signature",type:"signature",left:110,top:1386,width:484,height:48,required:false});
  formBox(page12, {id:"agreement.state_notices_second_date",label:"Operator 2 date",left:675,top:1386,width:484,height:48,required:false});
  const page13 = await addMaster(13);
  formBox(page13, { id: "agreement.hosting", label: "Websites, domains and hosting", type: "textarea", left: 70, top: 455, width: 1120, height: 110, required: false, fontSize: 10 });
  formBox(page13, { id: "agreement.integrations", label: "Software, data and integrations", type: "textarea", left: 70, top: 630, width: 1120, height: 110, required: false, fontSize: 10 });
  formBox(page13, { id: "agreement.limitations", label: "Known defects and access limitations", type: "textarea", left: 70, top: 810, width: 1120, height: 110, required: false, fontSize: 10 });
  formLine(page13, { left: 79, right: 380, lineTop: 1056, label: "Operator 1 printed name", value: customer.name, valueLeft: 78 });
  formLine(page13, { left: 486, right: 787, lineTop: 1056, label: "Operator 1 signature" });
  formLine(page13, { left: 854, right: 1187, lineTop: 1056, label: "Date" });
  formLine(page13, { left: 81, right: 383, lineTop: 1128, label: "Operator 2 printed name", required: false });
  formLine(page13, { left: 488, right: 790, lineTop: 1128, label: "Operator 2 signature", required: false });
  formLine(page13, { left: 856, right: 1189, lineTop: 1128, label: "Operator 2 date", required: false });
  formLine(page13, { left: 488, right: 790, lineTop: 1197, label: "Representative Signature" });
  formLine(page13, { left: 855, right: 1188, lineTop: 1197, label: "Representative date", role: "representative" });
  drawPx(page13, customer.address1 || "", 86, 1264, 37); linePx(page13, 84, 1273, 1168); drawPx(page13, "Operator address", 88, 1300, 20);
  drawPx(page13, customer.city || "", 83, 1348, 36); drawPx(page13, customer.state || "", 575, 1348, 36); drawPx(page13, customer.postalCode || "", 984, 1348, 36); linePx(page13, 73, 1360, 1167);
  drawPx(page13, "City", 82, 1382, 20); drawPx(page13, "State", 575, 1382, 20); drawPx(page13, "Zip", 984, 1382, 20);

  const page14 = await addMaster(14);
  formBox(page14, { id: "agreement.advertising_pictures_initials", label: "Advertising agreement: pictures initials", required: false, type: "initials", left: 998, top: 438, width: 128, height: 44 });
  formBox(page14, { id: "agreement.advertising_comments_initials", label: "Advertising agreement: comments initials", required: false, type: "initials", left: 998, top: 588, width: 128, height: 44 });
  formBox(page14, { id: "agreement.advertising_logo_initials", label: "Advertising agreement: business name and logo initials", required: false, type: "initials", left: 998, top: 762, width: 128, height: 44 });
  formBox(page14, { id: "agreement.advertising_opt_out_initials", label: "Advertising agreement: opt-out initials", type: "initials", left: 1022, top: 1010, width: 96, height: 44, required: false });
  formLine(page14, { left: 62, right: 364, lineTop: 1199, label: "Operator 1 signature", fieldId: "agreement.advertising_signature", required: false });
  formLine(page14, { left: 471, right: 773, lineTop: 1199, label: "Operator 2 signature", required: false });
  formLine(page14, { left: 913, right: 1215, lineTop: 1199, label: "Advertising date", fieldId: "agreement.advertising_date", required: false });
  drawPx(page14, customer.address1 || "", 78, 1279, 22); drawPx(page14, customer.city || "", 512, 1279, 22); drawPx(page14, customer.state || "", 738, 1279, 22); drawPx(page14, customer.postalCode || "", 1031, 1279, 22); linePx(page14, 72, 1287, 1197);
  drawPx(page14, "Address", 76, 1312, 20); drawPx(page14, "City", 512, 1312, 20); drawPx(page14, "State", 738, 1312, 20); drawPx(page14, "Zip", 1030, 1312, 20);
  drawPx(page14, customer.phone || "", 59, 1350, 25); drawPx(page14, customer.email || "", 473, 1350, 22); linePx(page14, 56, 1353, 358); linePx(page14, 474, 1353, 1197);
  centeredPx(page14, "Phone Number", 207, 1380, 20); centeredPx(page14, "Email", 625, 1380, 20);

  const page15 = await addMaster(15);
  formLine(page15, { left: 70, right: 553, lineTop: 952, label: "Operator 1 name" });

  formLine(page15, { left: 709, right: 1191, lineTop: 952, label: "Operator 2 name", register: false });
  for (const lineTop of [1316,1394]) {
    formLine(page15, { left: 687, right: 924, lineTop, label: lineTop === 1316 ? "Operator 1 signature" : "Operator 2 signature", register: false });
    formLine(page15, { left: 958, right: 1195, lineTop, label: "Date", register: false });
  }
  const singleAddress = [customer.address1, customer.city, customer.state, customer.postalCode].filter(Boolean).join(" ");
  drawPx(page15, singleAddress, 70, 1012, 24); linePx(page15, 67, 1066, 1194);
  drawPx(page15, "Address", 133, 1090, 20); drawPx(page15, "City", 447, 1090, 20); drawPx(page15, "State", 724, 1090, 20); drawPx(page15, "Zip", 1044, 1090, 20);
  drawPx(page15, "Acknowledgment of Receipt of Forms", 129, 1229, 24, bold); drawPx(page15, "Cancellation Request", 807, 1229, 24, bold);
  formLine(page15, { left: 65, right: 303, lineTop: 1316, label: "Operator 1 signature" }); formLine(page15, { left: 364, right: 601, lineTop: 1316, label: "Date" });

  formLine(page15, { left: 65, right: 303, lineTop: 1394, label: "Operator 2 signature", required: false }); formLine(page15, { left: 363, right: 600, lineTop: 1394, label: "Operator 2 date", required: false });

  const page16=await addMaster(16);
  formBox(page16,{id:"agreement.mediation_initials",label:"Optional mediation initials",type:"initials",left:60,top:890,width:140,height:48,required:false});
  for (const number of [17, 18]) await addMaster(number);

  // Job Photo pages match the exact gray-panel geometry from the source.
  if (beforePhotos.length) {
    for (let index = 0; index < beforePhotos.length; index += 2) {
      const photoPage = await addMaster(index === 0 ? 19 : 20);
      if (index === 0) {
        drawPx(photoPage, preparedDate, 415, 106, 19); drawPx(photoPage, "COPY OF CONTRACT", 570, 106, 19); drawPx(photoPage, salesName, 849, 106, 19);
      }
      const slots = index === 0
        ? [{ left: x(82), bottom: HEIGHT - x(824), width: x(1112), height: x(585) }, { left: x(82), bottom: HEIGHT - x(1443), width: x(1112), height: x(585) }]
        : [{ left: x(82), bottom: HEIGHT - x(666), width: x(1112), height: x(585) }, { left: x(82), bottom: HEIGHT - x(1285), width: x(1112), height: x(585) }];
      for (let slot = 0; slot < 2; slot += 1) {
        const photo = beforePhotos[index + slot];
        if (!photo) continue;
        try { await drawContainedImage(photoPage, photo.bytes, slots[slot]); }
        catch (error) { throw Object.assign(new Error(`Before photo “${clean(photo.name || "unnamed photo")}” could not be added to the agreement.`), { code: "VALIDATION", cause: error }); }
      }
    }
  }

  const preProduct = attachments.filter((attachment) => attachment.kind !== "warranty");
  const postProduct = attachments.filter((attachment) => attachment.kind === "warranty");
  async function appendAttachments(list) {
    for (const attachment of list) {
      try {
        if ((/waiver|consent|release/i.test(attachment.name || "") || attachment.kind === "waiver") && !attachment.formFields?.length) throw new Error("This waiver needs verified signing fields before it can be included.");
        const source = await PDFDocument.load(new Uint8Array(attachment.bytes));
        if(source.getForm().getFields().length && !attachment.formFields?.length)throw new Error("This fillable document needs verified signing fields.");
        const offset = pdf.getPageCount();
        const copied = await pdf.copyPages(source, source.getPageIndices());
        copied.forEach((copiedPage) => {pdf.addPage(copiedPage);attachedPages.add(copiedPage);});
        if (includeFormFields) for(const field of attachment.formFields || []) {
          if (!Number.isInteger(field.pageIndex) || field.pageIndex<0 || field.pageIndex>=copied.length || ![field.x,field.y,field.width,field.height].every(Number.isFinite) || field.x<0 || field.y<0 || field.width<=0 || field.height<=0 || field.x+field.width>1 || field.y+field.height>1) throw new Error("Invalid attached form field geometry");
          formFields.push({...field,id:`attachment.${attachment.id}.${field.id}`,pageIndex:offset+field.pageIndex});
        }
      } catch (error) { throw Object.assign(new Error(`Unable to include selected Agreement document: ${attachment.name}. ${error.message}`), {code:"VALIDATION"}); }
    }
  }
  await appendAttachments(preProduct);

  if (items.length) {
    const perPage = 12;
    for (let start = 0; start < items.length; start += perPage) {
      const productPage = await addMaster(33);
      const pageItems = items.slice(start, start + perPage);
      for (let slot = 0; slot < pageItems.length; slot += 1) {
        const item = pageItems[slot];
        const column = slot % 3;
        const row = Math.floor(slot / 3);
        const leftPx = 58 + column * 382;
        const topPx = 150 + row * 345;
        const name = [item.category, item.subcategory, item.description || item.name].filter(Boolean).join(" ");
        const titleLines = wrap(name, bold, 7.9, x(340)).slice(0, 3);
        let titleY = y(topPx);
        titleLines.forEach((line) => { productPage.drawText(line, { x: x(leftPx), y: titleY, size: 7.9, font: bold, color: BLACK }); titleY -= 8.4; });
        const imageData = productImages.find((image) => (image.lineId && String(image.lineId) === String(item.id)) || Number(image.index) === start + slot);
        if (imageData?.bytes) {
          try { await drawContainedImage(productPage, imageData.bytes, { left: x(leftPx + 25), bottom: HEIGHT - x(topPx + 300), width: x(300), height: x(230) }); }
          catch { /* Optional product image. */ }
        }
        linePx(productPage, leftPx, topPx + 330, leftPx + 365, BLACK, 1);
      }
    }
  }
  await appendAttachments(postProduct);


  const agreementPages = pdf.getPages();
  agreementPages.forEach((page, index) => {
    if(attachedPages.has(page))return;
    const footer = `USATII - Agreement - COPY OF CONTRACT - Page ${index + 1} of ${agreementPages.length}`;
    page.drawText(footer, {
      x: WIDTH / 2 - regular.widthOfTextAtSize(footer, 7.8) / 2,
      y: 18,
      size: 7.8,
      font: regular,
      color: BLACK,
    });
  });
  pdf.setTitle(`${customer.name || "Operator"} Agreement`);
  pdf.setSubject(`Agreement generated from estimate ${estimate.id || ""}`);
  pdf.setCreator("USATII Operator Agreements");
  const output = Buffer.from(await pdf.save({ useObjectStreams: true }));
  return includeFormFields ? { pdf: output, formFields } : output;
}
