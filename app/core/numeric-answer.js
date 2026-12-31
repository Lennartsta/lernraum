// Zahlen aus Eingaben lesen und mit der Lösung vergleichen. Für alle Aufgabenarten gilt genau diese
// Auswertung: keine zweite Toleranz und keine zweite Rundungsregel an anderer Stelle bauen.
export function parseGermanNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
  const raw = String(value ?? "").trim();
  if (!raw) return NaN;
  const cleaned = raw

    .replace(/\s+/g, "")
    .replaceAll("−", "-")
    .replaceAll("–", "-");
  // „1.234“ ist ein Tausenderpunkt, „0.882“ kann keiner sein.
  if (/^[+-]?[1-9]\d{0,2}(?:\.\d{3})+(?:,\d*)?$/.test(cleaned)) {
    return Number(cleaned.replaceAll(".", "").replace(",", "."));
  }
  if (/^[+-]?(?:\d+[,.]?\d*|[,.]\d+)$/.test(cleaned)) {
    return Number(cleaned.replace(",", "."));
  }
  return NaN;
}

export function isRoundingOf(value, expected, { maxRelativeError = 0.01 } = {}) {
  if (!Number.isFinite(value) || !Number.isFinite(expected)) return false;
  if (Number.isFinite(maxRelativeError) && Math.abs(value - expected) > Math.abs(expected) * maxRelativeError) return false;
  for (let factor = 1; factor <= 1e4; factor *= 10) {
    if (Math.abs(value * factor - Math.round(value * factor)) < 1e-7) return Math.abs(value - expected) * factor <= 0.5 + 1e-7;
  }
  return false;
}

// "exactAmount" lehnt Nachbarwerte wie 632,45 ab, eine richtige Rundung wie 632 zählt trotzdem.
export const matchesExactAmount = (value, expected) => value === expected || isRoundingOf(value, expected);

// Alternative Rechenwege zählen nur für genau diesen Abruf. Kein Toleranzband
// zwischen den Ergebnissen, keine Ausweitung auf Folgefälle oder Fehlertipps.
export function matchesCheckAmount(value, check) {
  if (!check.exactAmount) return numbersMatch(value, check.answer, check);
  return matchesExactAmount(value, check.answer) ||
    (check.acceptAmounts ?? []).some(amount => matchesExactAmount(value, amount));
}

// Punkte einer Rubrikzeile. Ein importierter Stand kann hier beliebigen Text tragen.
export const rubricPoints = row => {
  const points = row?.points ?? 1;
  return typeof points === "number" && Number.isFinite(points) && points >= 0 ? points : 1;
};

export const differentRoundAmounts = (value, expected) =>
  value !== expected && Number.isInteger(value / 10) && Number.isInteger(expected / 10);

export function numbersMatch(value, expected, { tolerance, unit, exact = false } = {}) {
  if (!Number.isFinite(value) || !Number.isFinite(expected)) return false;
  if (exact) return value === expected;

  const diff = Math.abs(value - expected);
  if (typeof tolerance === "number" && diff <= tolerance) return true;
  if (differentRoundAmounts(value, expected)) return false;
  return diff <= (/%/.test(unit ?? "") ? 0.05 : Math.max(0.005000001, Math.abs(expected) * 0.0005)) || isRoundingOf(value, expected);
}

export function formatGermanNumber(num, decimals = 2) {
  if (!Number.isFinite(num)) return "–";
  const rounded = Math.abs(num - Math.round(num)) < 1e-9 ? Math.round(num) : num;
  return new Intl.NumberFormat("de-DE", {
    maximumFractionDigits: Number.isInteger(rounded) ? 0 : decimals
  }).format(rounded).replace("-", "−");
}
