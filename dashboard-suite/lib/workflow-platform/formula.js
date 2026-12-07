import { EXTRA_FORMULA_FUNCTIONS } from "./formula-functions";
const MAX_TOKENS = 500;
const MAX_DEPTH = 30;
const FUNCTIONS = new Set([...Object.keys(EXTRA_FORMULA_FUNCTIONS), "ABS", "ROUND", "ROUNDUP", "ROUNDDOWN", "MIN", "MAX", "SUM", "AVERAGE", "COUNT", "AND", "OR", "NOT", "XOR", "SWITCH", "IF", "COALESCE", "ISBLANK", "IFERROR", "CONCAT", "LEFT", "RIGHT", "LEN", "LOWER", "UPPER", "TRIM", "CONTAINS", "STARTSWITH", "ENDSWITH", "TODAY", "DATE", "YEAR", "MONTH", "DAY", "ADD_DAYS", "DAYS", "TO_TEXT", "TO_NUMBER", "TO_BOOLEAN"]);

function formulaError(code, message, details = {}) { return Object.assign(new Error(message), { code, status: 400, details }); }

function tokenize(source) {
  const tokens = []; let index = 0;
  while (index < source.length) {
    const rest = source.slice(index); const whitespace = rest.match(/^\s+/); if (whitespace) { index += whitespace[0].length; continue; }
    if (tokens.length >= MAX_TOKENS) throw formulaError("FORMULA_TOO_COMPLEX", `Formula cannot exceed ${MAX_TOKENS} tokens.`);
    const reference = rest.match(/^\{([^}]+)\}/); if (reference) { tokens.push({ type: "reference", value: reference[1].trim() }); index += reference[0].length; continue; }
    const string = rest.match(/^"((?:\\.|[^"\\])*)"/); if (string) { tokens.push({ type: "literal", value: JSON.parse(string[0]) }); index += string[0].length; continue; }
    const number = rest.match(/^(?:\d+\.\d+|\d+|\.\d+)/); if (number) { tokens.push({ type: "literal", value: Number(number[0]) }); index += number[0].length; continue; }
    const identifier = rest.match(/^[A-Za-z_][A-Za-z0-9_]*/); if (identifier) { tokens.push({ type: "identifier", value: identifier[0].toUpperCase() }); index += identifier[0].length; continue; }
    const operator = rest.match(/^(?:<=|>=|!=|<>|=|<|>|\+|-|\*|\/|\^|&|%|\(|\)|,)/); if (operator) { tokens.push({ type: operator[0] === "(" || operator[0] === ")" || operator[0] === "," ? operator[0] : "operator", value: operator[0] === "<>" ? "!=" : operator[0] }); index += operator[0].length; continue; }
    throw formulaError("FORMULA_PARSE_ERROR", `Unexpected token at character ${index + 1}.`, { index });
  }
  tokens.push({ type: "eof" }); return tokens;
}

const PRECEDENCE = { "&": 2, "=": 1, "!=": 1, "<": 1, "<=": 1, ">": 1, ">=": 1, "+": 2, "-": 2, "*": 3, "/": 3, "%": 3, "^": 4 };

export function compileWorkFlowFormula(source, columns = []) {
  const tokens = tokenize(String(source || "").trim().replace(/^=/, "")); let position = 0; const dependencies = new Set();
  const byName = new Map(columns.map((column) => [String(column.label).trim().toLowerCase(), column]));
  const peek = () => tokens[position]; const take = () => tokens[position++];
  const parsePrimary = (depth) => {
    if (depth > MAX_DEPTH) throw formulaError("FORMULA_TOO_COMPLEX", `Formula cannot exceed ${MAX_DEPTH} nested levels.`);
    const token = take();
    if (token.type === "literal") return { type: "literal", value: token.value };
    if (token.type === "reference") { const column = byName.get(token.value.toLowerCase()) || columns.find((entry) => entry.id === token.value); if (!column) throw formulaError("FORMULA_MISSING_REFERENCE", `Unknown column reference: ${token.value}.`, { reference: token.value }); dependencies.add(column.id); return { type: "column", columnId: column.id, valueType: column.type }; }
    if (token.type === "operator" && ["+", "-"].includes(token.value)) return { type: "unary", op: token.value, argument: parsePrimary(depth + 1) };
    if (token.type === "(") { const expression = parseExpression(0, depth + 1); if (take().type !== ")") throw formulaError("FORMULA_PARSE_ERROR", "Closing parenthesis is required."); return expression; }
    if (token.type === "identifier") {
      if (token.value === "TRUE" || token.value === "FALSE") return { type: "literal", value: token.value === "TRUE" };
      if (!FUNCTIONS.has(token.value)) throw formulaError("FORMULA_UNSUPPORTED_FUNCTION", `Unsupported function: ${token.value}.`);
      if (take().type !== "(") throw formulaError("FORMULA_PARSE_ERROR", `Function ${token.value} requires parentheses.`);
      const args = []; if (peek().type !== ")") { do { args.push(parseExpression(0, depth + 1)); if (peek().type !== ",") break; take(); } while (true); }
      if (take().type !== ")") throw formulaError("FORMULA_PARSE_ERROR", `Function ${token.value} is missing its closing parenthesis.`);
      return { type: "call", name: token.value, args };
    }
    throw formulaError("FORMULA_PARSE_ERROR", "Expected a value, column, or function.");
  };
  const parseExpression = (minimum, depth) => { let left = parsePrimary(depth); while (peek().type === "operator" && (PRECEDENCE[peek().value] || 0) >= minimum) { const operator = take().value; const precedence = PRECEDENCE[operator]; const right = parseExpression(precedence + (operator === "^" ? 0 : 1), depth + 1); left = { type: "binary", op: operator, left, right }; } return left; };
  const ast = parseExpression(0, 0); if (peek().type !== "eof") throw formulaError("FORMULA_PARSE_ERROR", "Unexpected formula content after the expression.");
  return { ast, dependencies: [...dependencies], canonical: JSON.stringify(ast) };
}

function number(value) { const result = Number(value); if (!Number.isFinite(result)) throw formulaError("FORMULA_TYPE_ERROR", "A numeric value is required."); return result; }
function date(value) { const raw = value?.start || value?.date || value; const result = new Date(typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00.000Z` : raw); if (Number.isNaN(result.getTime())) throw formulaError("FORMULA_TYPE_ERROR", "A date value is required."); return result; }

export function evaluateWorkFlowFormula(ast, values = {}, context = {}) {
  const evaluateNode = (node, depth = 0) => {
    if (depth > MAX_DEPTH) throw formulaError("FORMULA_TOO_COMPLEX", "Formula evaluation depth exceeded.");
    if (node.type === "literal") return node.value;
    if (node.type === "column") {
      const value = values[node.columnId] ?? null;
      // Money is stored as { amount, currency }; arithmetic consumes its numeric amount.
      if (node.valueType === "time_tracking" && value !== null) return number(value?.totalSeconds || 0);
      if (node.valueType === "status" && value !== null) return context.columnOptions?.[node.columnId]?.find(option => option.id === value)?.label || value;
      return node.valueType === "money" && value !== null ? number(typeof value === "object" ? value.amount : value) : value;
    }
    if (node.type === "unary") return node.op === "-" ? -number(run(node.argument, depth + 1)) : number(run(node.argument, depth + 1));
    if (node.type === "binary") { const left = run(node.left, depth + 1); const right = run(node.right, depth + 1); if (node.op === "&") return String(left ?? "") + String(right ?? ""); if (node.op === "+") return number(left) + number(right); if (node.op === "-") return number(left) - number(right); if (node.op === "*") return number(left) * number(right); if (node.op === "/") { if (number(right) === 0) throw formulaError("FORMULA_DIVISION_BY_ZERO", "Cannot divide by zero."); return number(left) / number(right); } if (node.op === "%") return number(left) % number(right); if (node.op === "^") return number(left) ** number(right); if (node.op === "=") return left === right; if (node.op === "!=") return left !== right; if (node.op === "<") return left < right; if (node.op === "<=") return left <= right; if (node.op === ">") return left > right; if (node.op === ">=") return left >= right; }
    if (node.type === "call") {
      const name = node.name;
      if (name === "IF") return run(node.args[0], depth + 1) ? (node.args[1] ? run(node.args[1], depth + 1) : true) : (node.args[2] ? run(node.args[2], depth + 1) : false);
      if (name === "SWITCH") { const value = run(node.args[0], depth + 1); for (let i = 1; i + 1 < node.args.length; i += 2) if (value === run(node.args[i], depth + 1)) return run(node.args[i + 1], depth + 1); return node.args.length % 2 === 0 ? run(node.args.at(-1), depth + 1) : null; }
      if (name === "IFERROR") { try { return run(node.args[0], depth + 1); } catch { return node.args[1] ? run(node.args[1], depth + 1) : null; } }
      if (name === "AND") return node.args.every(arg => Boolean(run(arg, depth + 1)));
      if (name === "OR") return node.args.some(arg => Boolean(run(arg, depth + 1)));
      if (name === "COALESCE") { for (const arg of node.args) { const value = run(arg, depth + 1); if (value !== null && value !== "") return value; } return null; }
      const args = node.args.map((arg) => run(arg, depth + 1));
      if (EXTRA_FORMULA_FUNCTIONS[name]) { const value = EXTRA_FORMULA_FUNCTIONS[name].run(args, context); if (typeof value === 'number' && !Number.isFinite(value)) throw formulaError('FORMULA_TYPE_ERROR', 'The calculation did not produce a finite number.'); return value; }
      if (name === "IF") return args[0] ? args[1] : args[2]; if (name === "COALESCE") return args.find((value) => value !== null && value !== "") ?? null; if (name === "ISBLANK") return args[0] === null || args[0] === "";
      if (name === "AND") return args.every(Boolean); if (name === "OR") return args.some(Boolean); if (name === "NOT") return !args[0]; if (name === "XOR") return args.filter(Boolean).length % 2 === 1;
      if (name === "ABS") return Math.abs(number(args[0])); if (name === "ROUND") return Number(number(args[0]).toFixed(Number(args[1] || 0))); if (name === "ROUNDUP") { const scale = 10 ** Number(args[1] || 0); return Math.sign(number(args[0])) * Math.ceil(Math.abs(number(args[0])) * scale) / scale; } if (name === "ROUNDDOWN") { const scale = 10 ** Number(args[1] || 0); return Math.trunc(number(args[0]) * scale) / scale; }
      if (["MIN", "MAX", "SUM", "AVERAGE"].includes(name)) { const numbers = args.flat().map(number); if (name === "MIN") return Math.min(...numbers); if (name === "MAX") return Math.max(...numbers); if (name === "SUM") return numbers.reduce((sum, value) => sum + value, 0); return numbers.reduce((sum, value) => sum + value, 0) / numbers.length; }
      if (name === "COUNT") return args.flat().filter((value) => typeof value === "number" && Number.isFinite(value)).length; if (name === "CONCAT") return args.join(""); if (name === "LEN") return String(args[0] ?? "").length; if (name === "LOWER") return String(args[0] ?? "").toLowerCase(); if (name === "UPPER") return String(args[0] ?? "").toUpperCase(); if (name === "TRIM") return String(args[0] ?? "").trim(); if (name === "LEFT") return String(args[0] ?? "").slice(0, number(args[1])); if (name === "RIGHT") return String(args[0] ?? "").slice(-number(args[1]));
      if (name === "CONTAINS") return String(args[0] ?? "").includes(String(args[1] ?? "")); if (name === "STARTSWITH") return String(args[0] ?? "").startsWith(String(args[1] ?? "")); if (name === "ENDSWITH") return String(args[0] ?? "").endsWith(String(args[1] ?? ""));
      if (name === "TODAY") { if (context.today) return String(context.today); const parts = new Intl.DateTimeFormat('en-US', { timeZone: context.timezone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(context.now ? new Date(context.now) : new Date()); return ['year', 'month', 'day'].map(type => parts.find(p => p.type === type).value).join('-'); } if (name === "DATE") return `${String(args[0]).padStart(4, "0")}-${String(args[1]).padStart(2, "0")}-${String(args[2]).padStart(2, "0")}`; if (name === "YEAR") return date(args[0]).getUTCFullYear(); if (name === "MONTH") return date(args[0]).getUTCMonth() + 1; if (name === "DAY") return date(args[0]).getUTCDate(); if (name === "ADD_DAYS") { const result = date(args[0]); result.setUTCDate(result.getUTCDate() + number(args[1])); return result.toISOString().slice(0, 10); } if (name === "DAYS") return Math.round((date(args[0]) - date(args[1])) / 86400000);
      if (name === "TO_TEXT") return String(args[0] ?? ""); if (name === "TO_NUMBER") return number(args[0]); if (name === "TO_BOOLEAN") return Boolean(args[0]);
      throw formulaError("FORMULA_UNSUPPORTED_FUNCTION", `Function ${name} is not implemented.`);
    }
    throw formulaError("FORMULA_EVALUATION_ERROR", "Invalid expression node.");
  };
  const run = (node, depth = 0) => { if (!node) throw formulaError("FORMULA_ARGUMENT_ERROR", "A required function argument is missing."); const value = evaluateNode(node, depth); if (typeof value === "string" && value.length > 100000) throw formulaError("FORMULA_TOO_COMPLEX", "The formula result is too large."); if (typeof value === "number" && !Number.isFinite(value)) throw formulaError("FORMULA_TYPE_ERROR", "The calculation did not produce a finite number."); return value; };
  try { const value = run(ast); if (typeof value === "number" && !Number.isFinite(value)) throw formulaError("FORMULA_TYPE_ERROR", "The calculation did not produce a finite number."); return { ok: true, value, valueType: value === null ? "empty" : Array.isArray(value) ? "collection" : typeof value }; }
  catch (error) { return { ok: false, value: null, error: { code: error.code || "FORMULA_EVALUATION_ERROR", message: error.message } }; }
}

export const WORK_FLOW_FORMULA_CATALOG = [...FUNCTIONS].sort().map(name => ({ name, group: EXTRA_FORMULA_FUNCTIONS[name]?.group || (["IF", "IFERROR", "AND", "OR", "NOT", "XOR", "COALESCE", "ISBLANK"].includes(name) ? "Logic" : ["SUM", "AVERAGE", "MIN", "MAX", "ABS", "ROUND", "ROUNDUP", "ROUNDDOWN", "COUNT", "TO_NUMBER"].includes(name) ? "Numeric" : ["DATE", "TODAY", "YEAR", "MONTH", "DAY", "ADD_DAYS", "DAYS"].includes(name) ? "Date" : "Text"), example: EXTRA_FORMULA_FUNCTIONS[name]?.example || ({ IF: 'IF({Amount} > 0, "Yes", "No")', IFERROR: 'IFERROR({Amount} / {Quantity}, 0)', SUM: 'SUM({Amount}, {Tax})', ROUND: 'ROUND({Amount}, 2)' }[name] || `${name}()`), description: EXTRA_FORMULA_FUNCTIONS[name]?.description || `${name.toLowerCase().replaceAll('_', ' ')} values in this row.` }));
