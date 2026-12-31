// Anzeige, nie zum Auswerten oder Zurücklesen von Antworten.
// „exceptZero“ entscheidet erst nach dem Runden: kein −0 oder +0,00.
const formats = new Map();
function germanFormat(decimals, fixed) {
  const min = fixed ? decimals : 0;
  const key = min + ":" + decimals;
  if (!formats.has(key)) {
    formats.set(key, new Intl.NumberFormat("de-DE", {
      minimumFractionDigits: min, maximumFractionDigits: decimals, signDisplay: "exceptZero"
    }));
  }
  return formats.get(key);
}

// Wie value.toLocaleString("de-DE", options), nur mit wiederverwendetem Formatierer: Aufgabenpakete
// formatieren beim Laden Tausende Zahlen, und jeder neue Formatierer kostet auf dem Handy spürbar Zeit.
const locales = new Map();
export function deutsch(value, options) {
  const key = options ? JSON.stringify(options) : "";
  if (!locales.has(key)) locales.set(key, new Intl.NumberFormat("de-DE", options));
  return locales.get(key).format(value);
}

export function formatNumber(value, { decimals = 2, fixed = false, unit = "", sign = false } = {}) {
  if (!Number.isFinite(value)) return "–";
  const number = germanFormat(decimals, fixed).format(value).replace(/^-/, "−");
  return (sign ? number : number.replace(/^\+/, "")) + (unit ? "\u00a0" + unit : "");
}

export const formatEuro = (value, options = {}) => formatNumber(value, { ...options, unit: "€" });

// Verhältnis, keine Prozentpunkte: 0,125 → 12,5 %. Für Prozentpunkte formatNumber mit unit: "%".
export const formatPercent = (ratio, options = {}) => formatNumber(
  Number.isFinite(ratio) ? ratio * 100 : NaN, { decimals: 1, ...options, unit: "%" }
);

// Ab zwei Stunden in Stunden: 135 → 2 Std. 15 Min.
export const formatMinutes = minutes => (minutes < 120 ? minutes + " Min."
  : Math.floor(minutes / 60) + " Std." + (minutes % 60 ? " " + minutes % 60 + " Min." : "")).replaceAll(" ", "\u00a0");
