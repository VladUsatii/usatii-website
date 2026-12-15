export function invoiceRecipients(input) {
  const addresses = [...new Set(String(input || "").trim().toLowerCase().split(/[\s,;]+/).filter(Boolean))];
  if (!addresses.length || addresses.some(value => value.length > 254 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(value))) {
    throw Object.assign(new Error("Enter valid email addresses separated by commas or new lines."),{code:"VALIDATION"});
  }
  if (addresses.length > 101) throw Object.assign(new Error("PayPal accepts one billing address and up to 100 CC addresses."),{code:"VALIDATION"});
  return addresses;
}
