const validName = /^[a-z][a-z0-9_]{0,59}$/;
const operators = {
  "+": (a, b) => a + b, "-": (a, b) => a - b,
  "*": (a, b) => a * b, "/": (a, b) => a / b,
  "<": (a, b) => a < b, ">": (a, b) => a > b,
  "<=": (a, b) => a <= b, ">=": (a, b) => a >= b,
  "=": (a, b) => a === b, "==": (a, b) => a === b, "!=": (a, b) => a !== b,
};

export function evaluateEstimateFormula(formula, variables) {
  const source = String(formula || "").trim();
  const tokens = source.match(/\d+(?:\.\d*)?|\.\d+|[a-z_][a-z0-9_]*|<=|>=|==|!=|[()+\-*/,<>=]|\S/gi) ?? [];
  if (!tokens.length || tokens.length > 500) throw new Error("Enter a formula of up to 500 tokens.");
  let cursor = 0;
  function accept(token) {
    if (tokens[cursor] !== token) return false;
    cursor += 1;
    return true;
  }
  function requireToken(token) {
    if (!accept(token)) throw new Error(`Expected “${token}” in the formula.`);
  }
  function parsePrimary() {
    if (accept("-")) {
      const operand = parsePrimary();
      return () => -operand();
    }
    if (accept("+")) return parsePrimary();
    if (accept("(")) {
      const expression = parseComparison();
      requireToken(")");
      return expression;
    }
    const token = tokens[cursor++];
    if (/^(\d|\.\d)/.test(token ?? "")) return () => Number(token);
    const name = token?.toLowerCase();
    if (!validName.test(name ?? "")) throw new Error("Unexpected value in the formula.");
    if (!accept("(")) {
      if (!Object.hasOwn(variables, name)) throw new Error(`Unknown formula variable “${name}”.`);
      return () => variables[name];
    }
    const args = [parseComparison()];
    while (accept(",")) args.push(parseComparison());
    requireToken(")");
    if (name === "if" && args.length === 3) return () => args[0]() ? args[1]() : args[2]();
    if (name === "max") return () => Math.max(...args.map((arg) => arg()));
    if (name === "min") return () => Math.min(...args.map((arg) => arg()));
    if (name === "abs" && args.length === 1) return () => Math.abs(args[0]());
    if (name === "round" && args.length === 1) return () => Math.round(args[0]());
    throw new Error(`Unsupported formula function or arguments for “${name}”.`);
  }
  function binary(readOperand, allowed) {
    let result = readOperand();
    while (allowed.includes(tokens[cursor])) {
      const operator = operators[tokens[cursor++]];
      const left = result;
      const right = readOperand();
      result = () => operator(left(), right());
    }
    return result;
  }
  const parseProduct = () => binary(parsePrimary, ["*", "/"]);
  const parseSum = () => binary(parseProduct, ["+", "-"]);
  const parseComparison = () => binary(parseSum, ["<", ">", "<=", ">=", "=", "==", "!="]);
  const run = parseComparison();
  if (cursor !== tokens.length) throw new Error("Unexpected operator or token in the formula.");
  const result = Number(run());
  if (!Number.isFinite(result)) throw new Error("The formula must return a finite number.");
  return result;
}

export function normalizeEstimateCommission(value) {
  const percentage = (input) => Math.max(0, Math.min(100, Number(input) || 0));
  const steps = Array.isArray(value?.steps) ? value.steps.slice(0, 30).map((step) => ({
    name: String(step?.name || "").trim().toLowerCase().slice(0, 60),
    title: String(step?.title || "").trim().slice(0, 120),
    formula: String(step?.formula || "").trim().slice(0, 2000),
    display: ["currency", "percent", "number", "hidden"].includes(step?.display) ? step.display : "number",
  })) : [];
  return {
    method: ["formula", "custom"].includes(value?.method) ? value.method : "off",
    name: String(value?.name || "").trim().slice(0, 120) || "Commission",
    formula: String(value?.formula || "").trim().slice(0, 2000),
    commissionRate: percentage(value?.commissionRate),
    overheadRate: percentage(value?.overheadRate),
    greenlinePercentage: percentage(value?.greenlinePercentage),
    steps,
  };
}

export function calculateEstimateCommission(config, estimate) {
  if (!config || config.method === "off") return [];
  const variables = Object.assign(Object.create(null), {
    sale_price: estimate.salePrice,
    commission_rate: config.commissionRate / 100,
    overhead_rate: config.overheadRate / 100,
    greenline_percentage: config.greenlinePercentage / 100,
    cost: estimate.cost,
    estimate_total_cost: estimate.cost,
    estimate_total_price: estimate.total,
    estimate_discount_amount: estimate.discount,
    estimate_financed_amount: estimate.financedAmount,
    estimate_subtotal: estimate.subtotal,
    estimate_tax_rate: estimate.taxRate / 100,
    estimate_tax_total: estimate.tax,
    estimate_taxable_amount: estimate.taxRate > 0 ? estimate.tax * 100 / estimate.taxRate : 0,
  });
  if (config.method === "formula") {
    return [{ name: "commission", title: config.name, display: "currency", amount: evaluateEstimateFormula(config.formula, variables) }];
  }
  if (!config.steps.length) throw new Error("Add at least one commission step.");
  return config.steps.map((step) => {
    if (!validName.test(step.name) || Object.hasOwn(variables, step.name)) {
      throw new Error(`Choose a unique variable name for “${step.title || step.name || "the commission step"}”.`);
    }
    const amount = evaluateEstimateFormula(step.formula, variables);
    variables[step.name] = amount;
    return { ...step, amount };
  });
}


export function validateCommissionSettings(settings) {
  return calculateEstimateCommission(normalizeEstimateCommission(settings), {
    salePrice: 10000, cost: 5000, total: 10500, discount: 100, financedAmount: 9000,
    subtotal: 10100, taxRate: 5, tax: 500,
  });
}
