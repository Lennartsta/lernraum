import { parseGermanNumber } from "./numeric-answer.js";

const normalized = v => String(v).trim().normalize("NFC").replace(/\s+/g," ").toLocaleLowerCase("de");
export function grade(f, raw) {
  if (raw == null || (Array.isArray(raw) ? !raw.length : !String(raw).trim())) return "empty";
  if (f.type === "essay") return "manual";
  let correct;
  if (f.type === "multi") {
    const selected = new Set(raw.map(Number));
    correct = selected.size === f.answer.length && f.answer.every(i=>selected.has(i));
  } else if (f.type === "number") {
    const value = parseGermanNumber(raw);
    if (!Number.isFinite(value)) return "invalid";
    correct = value === f.answer || (f.tolerance > 0 && Math.abs(value - f.answer) <=
      f.tolerance + Number.EPSILON * Math.max(1,Math.abs(value),Math.abs(f.answer)));
  } else if (f.type === "choice") correct = String(raw) === String(f.answer);
  else correct = f.answer.some(v=>normalized(v)===normalized(raw));
  return correct ? "correct" : "wrong";
}

export function keyFor(f) {
  if (f.type === "multi") return f.answer.map(i=>f.options[i]).join(", ");
  if (f.type === "choice") return f.options[f.answer];
  if (f.type === "number") return String(f.answer).replace(".",",") + (f.unit ? " "+f.unit : "");
  return f.answer.join(f.type === "essay" ? " · " : " / ");
}
