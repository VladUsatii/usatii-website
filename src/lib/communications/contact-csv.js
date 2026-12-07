import { normalizeCallerIdentity, normalizeContactPriority, normalizeContactStatus, normalizeContactTags } from "@/lib/communications/contact-meta";

const BASE_COLUMNS = [
  "name",
  "company",
  "account_name",
  "role",
  "phone",
  "email",
  "address",
  "status",
  "priority",
  "tags",
  "relationship_owner_email",
  "access_scope",
  "caller_name",
  "caller_id_name",
  "caller_email",
  "caller_company",
  "caller_city",
  "caller_state",
  "caller_country",
  "caller_timezone",
  "caller_carrier",
  "caller_line_type",
  "caller_spam_likely",
  "caller_source",
];

function toCsvCell(value) {
  const normalized = value === null || value === undefined ? "" : String(value);
  if (!/[",\r\n]/.test(normalized)) return normalized;
  return `"${normalized.replace(/"/g, "\"\"")}"`;
}

function fromCsvRows(text) {
  const rows = [];
  let currentCell = "";
  let currentRow = [];
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    const nextCharacter = text[index + 1];

    if (inQuotes) {
      if (character === "\"" && nextCharacter === "\"") {
        currentCell += "\"";
        index += 1;
      } else if (character === "\"") {
        inQuotes = false;
      } else {
        currentCell += character;
      }
      continue;
    }

    if (character === "\"") {
      inQuotes = true;
      continue;
    }

    if (character === ",") {
      currentRow.push(currentCell);
      currentCell = "";
      continue;
    }

    if (character === "\r") {
      continue;
    }

    if (character === "\n") {
      currentRow.push(currentCell);
      rows.push(currentRow);
      currentCell = "";
      currentRow = [];
      continue;
    }

    currentCell += character;
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell);
    rows.push(currentRow);
  }

  return rows
    .filter((row) => row.some((cell) => String(cell || "").trim().length > 0))
    .map((row) => row.map((cell) => String(cell || "").replace(/^\uFEFF/, "")));
}

function normalizeHeader(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_");
}

export function serializeContactsToCsv({
  contacts = [],
  customFieldDefinitions = [],
  teamMembers = [],
} = {}) {
  const ownerEmailById = new Map(
    (Array.isArray(teamMembers) ? teamMembers : []).map((member) => [String(member.id || ""), member.email || ""]),
  );
  const customColumns = (Array.isArray(customFieldDefinitions) ? customFieldDefinitions : [])
    .filter((field) => field?.key)
    .sort((left, right) => Number(left.sortOrder || 0) - Number(right.sortOrder || 0))
    .map((field) => `custom:${field.key}`);
  const columns = [...BASE_COLUMNS, ...customColumns];
  const lines = [columns.join(",")];

  for (const contact of Array.isArray(contacts) ? contacts : []) {
    const callerIdentity = normalizeCallerIdentity(contact.callerIdentityJson || {});
    const values = [
      contact.name || "",
      contact.company || "",
      contact.account?.name || "",
      contact.role || "",
      contact.phone || contact.phoneE164 || "",
      contact.email || "",
      contact.address || "",
      normalizeContactStatus(contact.status, "new"),
      normalizeContactPriority(contact.priority, "normal"),
      normalizeContactTags(contact.tags || []).join(" | "),
      ownerEmailById.get(String(contact.relationshipOwnerUserId || "")) || "",
      contact.accessScope || "everyone",
      callerIdentity.callerName || "",
      callerIdentity.callerIdName || "",
      callerIdentity.email || "",
      callerIdentity.company || "",
      callerIdentity.city || "",
      callerIdentity.state || "",
      callerIdentity.country || "",
      callerIdentity.timezone || "",
      callerIdentity.carrier || "",
      callerIdentity.lineType || "",
      callerIdentity.spamLikely ? "true" : "",
      callerIdentity.source || "",
      ...customColumns.map((column) => {
        const key = column.slice("custom:".length);
        const value = contact.customPropertiesJson?.[key];
        return value == null ? "" : String(value);
      }),
    ];
    lines.push(values.map(toCsvCell).join(","));
  }

  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export function parseContactsCsv(text) {
  const rows = fromCsvRows(String(text || ""));
  if (rows.length === 0) {
    return [];
  }

  const headers = rows[0].map(normalizeHeader);

  return rows.slice(1).map((row, rowIndex) => {
    const record = {
      rowNumber: rowIndex + 2,
      name: "",
      company: "",
      accountName: "",
      role: "",
      phone: "",
      email: "",
      address: "",
      status: "new",
      priority: "normal",
      tags: [],
      relationshipOwnerEmail: "",
      accessScope: "everyone",
      callerIdentityJson: {},
      customPropertiesJson: {},
    };

    headers.forEach((header, columnIndex) => {
      const value = String(row[columnIndex] || "").trim();
      if (!value) return;

      if (header === "name") record.name = value;
      else if (header === "company") record.company = value;
      else if (header === "account_name") record.accountName = value;
      else if (header === "role") record.role = value;
      else if (header === "phone") record.phone = value;
      else if (header === "email") record.email = value.toLowerCase();
      else if (header === "address") record.address = value;
      else if (header === "status") record.status = normalizeContactStatus(value, "new");
      else if (header === "priority") record.priority = normalizeContactPriority(value, "normal");
      else if (header === "tags") record.tags = normalizeContactTags(value);
      else if (header === "relationship_owner_email") record.relationshipOwnerEmail = value.toLowerCase();
      else if (header === "access_scope") record.accessScope = value;
      else if (header === "caller_name") record.callerIdentityJson.callerName = value;
      else if (header === "caller_id_name") record.callerIdentityJson.callerIdName = value;
      else if (header === "caller_email") record.callerIdentityJson.email = value.toLowerCase();
      else if (header === "caller_company") record.callerIdentityJson.company = value;
      else if (header === "caller_city") record.callerIdentityJson.city = value;
      else if (header === "caller_state") record.callerIdentityJson.state = value;
      else if (header === "caller_country") record.callerIdentityJson.country = value;
      else if (header === "caller_timezone") record.callerIdentityJson.timezone = value;
      else if (header === "caller_carrier") record.callerIdentityJson.carrier = value;
      else if (header === "caller_line_type") record.callerIdentityJson.lineType = value;
      else if (header === "caller_spam_likely") record.callerIdentityJson.spamLikely = value.toLowerCase() === "true";
      else if (header === "caller_source") record.callerIdentityJson.source = value;
      else if (header.startsWith("custom:")) {
        const key = header.slice("custom:".length).trim();
        if (key) {
          record.customPropertiesJson[key] = value;
        }
      }
    });

    record.callerIdentityJson = normalizeCallerIdentity(record.callerIdentityJson);
    return record;
  }).filter((record) => record.name || record.phone || record.email);
}
