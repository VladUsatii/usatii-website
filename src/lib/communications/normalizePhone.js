const DEFAULT_COUNTRY_CODE = "1";

function digitsOnly(value) {
  return String(value || "").replace(/\D+/g, "");
}

export function normalizePhoneToE164(value, { defaultCountryCode = DEFAULT_COUNTRY_CODE } = {}) {
  const digits = digitsOnly(value);
  if (!digits) return "";

  if (digits.startsWith("00") && digits.length > 4) {
    return `+${digits.slice(2)}`;
  }

  if (digits.length === 10) {
    return `+${defaultCountryCode}${digits}`;
  }

  if (digits.length === 11 && digits.startsWith(defaultCountryCode)) {
    return `+${digits}`;
  }

  if (digits.length >= 11 && digits.length <= 15) {
    return `+${digits}`;
  }

  return "";
}

export function formatPhoneDisplay(value) {
  const e164 = normalizePhoneToE164(value);
  if (!e164) return String(value || "").trim();

  const digits = e164.replace(/\D+/g, "");
  if (digits.length === 11 && digits.startsWith("1")) {
    const area = digits.slice(1, 4);
    const prefix = digits.slice(4, 7);
    const line = digits.slice(7, 11);
    return `(${area}) ${prefix}-${line}`;
  }

  return e164;
}

export function normalizePhoneRecord(value) {
  const phone = String(value || "").trim().slice(0, 60);
  const phoneE164 = normalizePhoneToE164(phone);
  return {
    phone,
    phoneE164,
  };
}
