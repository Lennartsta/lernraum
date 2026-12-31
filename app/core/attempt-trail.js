// Every checked answer leaves one small receipt with a stable ID. Counters alone
// cannot tell "the same eighth attempt twice" from "two different attempts after
// seven shared ones"; the receipts can. Totals from before receipts stay as they are.
const WINDOW = 400;
const MAX_TIME = 8_640_000_000_000_000;
const KINDS = new Set(["attempt", "card", "block"]);
const text = (value, max) => typeof value === "string" && value.length > 0 && value.length <= max;
const time = value => Number.isSafeInteger(value) && value > 0 && value <= MAX_TIME;
const order = (a, b) => a.t - b.t || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function readEvent(raw) {
  if (!raw || typeof raw !== "object" || !text(raw.id, 600) || !time(raw.t) || !KINDS.has(raw.k)) return null;
  const event = { id: raw.id, t: raw.t, k: raw.k };
  if (Number.isInteger(raw.sec) && raw.sec > 0 && raw.sec <= 14_400) event.sec = raw.sec; // active seconds, see study-clock.js
  if (raw.k === "card" && text(raw.item, 200)) event.item = raw.item;
  if (raw.k !== "attempt") return event;
  for (const key of ["skill", "item", "variant", "course"]) if (text(raw[key], 200)) event[key] = raw[key];
  if (raw.ok === true) event.ok = true;
  if (Number.isFinite(raw.part) && raw.part > 0 && raw.part < 1) event.part = raw.part;
  if ([1, 2, 3, 4, 5].includes(raw.hint)) event.hint = raw.hint;
  if ([0, 1, 2, 3].includes(raw.fading)) event.fading = raw.fading;
  if (["guessed", "unsure", "sure"].includes(raw.sure)) event.sure = raw.sure;
  if (raw.mixed === true) event.mixed = true;
  if (raw.self === true) event.self = true; // selbst abgehakt statt geprüft
  if ([0, 1, 2, 3].includes(raw.gen)) event.gen = raw.gen;
  const codes = Array.isArray(raw.codes) ? raw.codes.filter(code => text(code, 80)).slice(0, 20) : [];
  if (codes.length) event.codes = codes;
  return event;
}

// Was als eigener Abruf zählt: richtig, höchstens mit einem Tipp, ohne vorher gesehene
// Lösung (sie setzt `hint` auf 2), nicht geraten und nicht nur selbst abgehakt. Karten
// zählen ab „Gut“. Dieselbe Regel gilt für Wochenrhythmus, Lernliga und den Abgleich.
// Originalaufgaben und Fehlerlabor stehen als "block" im Verlauf, weil ein noch offener
// Tab der alten Version unbekannte Arten verwirft, ihre Tagessumme aber behält.
export const EXTRA = "extra:";
export const isOwnRecall = event => event.k === "card" || (event.k === "block" && event.id?.startsWith(EXTRA)) ||
  (event.k === "attempt" && event.ok === true && (event.hint ?? 0) < 2 && event.sure !== "guessed" && !event.self);

// Dieselbe Aufgabe mit denselben Zahlen und dieselbe Karte bringen am selben Tag nur einmal etwas.
const recallKey = event => !event.item ? event.id
  : event.k === "card" ? "card|" + event.item : event.item + "|" + (event.variant || event.item);
export const countOwnRecall = events => new Set(events.filter(isOwnRecall).map(recallKey)).size;
export const alreadyRecalled = (state, event, sameDay) => {
  const key = recallKey(event);
  return normalizeAttemptTrail(state.attemptTrail).events.some(old => isOwnRecall(old) && recallKey(old) === key && sameDay(old.t));
};

// Receipts up to `cut` have left the window. They count as part of the older total.
function pack(events, cut) {
  let list = events.filter(event => event.t > cut).sort(order);
  if (list.length > WINDOW) {
    cut = list[list.length - WINDOW - 1].t;
    list = list.filter(event => event.t > cut);
  }
  return { cut, events: list };
}

export function normalizeAttemptTrail(raw) {
  const cut = time(raw?.cut) ? raw.cut : 0;
  const byId = new Map();
  for (const entry of Array.isArray(raw?.events) ? raw.events.slice(-WINDOW * 2) : []) {
    const event = readEvent(entry);
    if (event && !byId.has(event.id)) byId.set(event.id, event);
  }
  return pack([...byId.values()], cut);
}

const newId = () => (globalThis.crypto?.randomUUID?.() ?? Math.random().toString(16).slice(2) + Math.random().toString(16).slice(2))
  .replaceAll("-", "").slice(0, 20);

export function noteAttemptEvent(state, event) {
  const trail = normalizeAttemptTrail(state.attemptTrail);
  const next = readEvent({ ...event, id: event.id ?? newId() });
  if (!next || trail.events.some(entry => entry.id === next.id)) return;
  state.attemptTrail = pack([...trail.events, next], trail.cut);
}

export function joinAttemptTrails(left, right) {
  const a = normalizeAttemptTrail(left), b = normalizeAttemptTrail(right);
  const cut = Math.max(a.cut, b.cut);
  const mine = a.events.filter(event => event.t > cut), theirs = b.events.filter(event => event.t > cut);
  const byId = new Map(theirs.map(event => [event.id, event]));
  // An older tab drops fields it does not know (measured time, card) from a receipt it has copied.
  for (const event of mine) byId.set(event.id, { ...byId.get(event.id), ...event });
  const all = [...byId.values()].sort(order);
  return { mine, theirs, all, trail: pack(all, cut) };
}
