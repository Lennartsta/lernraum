// Kalendertage in deutscher Zeit, auch über die Zeitumstellung. Nie mit 24 Stunden rechnen, sondern mit shiftIsoDay().
const DAY_MS = 86400000;

const berlinDayIso = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit"
});
const berlinDateTimeParts = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Berlin",
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit",
  hourCycle: "h23"
});

const MAX_DATE_MS = 8.64e15;
const BERLIN_DAY_CACHE_LIMIT = 64;
const berlinDayCache = [];
let lastBerlinDay = null;

function berlinOffsetMs(utcMs) {
  let year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0;
  for (const part of berlinDateTimeParts.formatToParts(utcMs)) {
    if (part.type === "year") year = Number(part.value);
    else if (part.type === "month") month = Number(part.value);
    else if (part.type === "day") day = Number(part.value);
    else if (part.type === "hour") hour = Number(part.value);
    else if (part.type === "minute") minute = Number(part.value);
    else if (part.type === "second") second = Number(part.value);
  }
  return Date.UTC(year, month - 1, day, hour, minute, second) - utcMs;
}

function berlinMidnightUtcMs(utcMidnightGuess) {
  let utc = utcMidnightGuess - berlinOffsetMs(utcMidnightGuess);
  const refined = utcMidnightGuess - berlinOffsetMs(utc);
  if (refined !== utc) utc = refined;
  return utc;
}

function lookupBerlinDay(ms) {
  if (lastBerlinDay && ms >= lastBerlinDay.startMs && ms < lastBerlinDay.endMs) {
    return lastBerlinDay;
  }
  for (let i = berlinDayCache.length - 1; i >= 0; i--) {
    const entry = berlinDayCache[i];
    if (ms >= entry.startMs && ms < entry.endMs) {
      lastBerlinDay = entry;
      return entry;
    }
  }
  const iso = berlinDayIso.format(ms);
  const year = Number(iso.slice(0, 4));
  const month = Number(iso.slice(5, 7));
  const day = Number(iso.slice(8, 10));
  const utcMidnight = Date.UTC(year, month - 1, day);
  const startMs = berlinMidnightUtcMs(utcMidnight);
  const endMs = berlinMidnightUtcMs(utcMidnight + DAY_MS);
  const entry = Object.freeze({ iso, startMs, endMs });
  if (berlinDayCache.length >= BERLIN_DAY_CACHE_LIMIT) berlinDayCache.shift();
  berlinDayCache.push(entry);
  lastBerlinDay = entry;
  return entry;
}

export function berlinDayBounds(now = Date.now()) {
  const ms = typeof now === "number" ? now : new Date(now).getTime();
  if (!Number.isFinite(ms) || Math.abs(ms) > MAX_DATE_MS) {
    berlinDayIso.format(new Date(now));
  }
  return lookupBerlinDay(ms);
}

export function berlinTodayIso(now = Date.now()) {
  if (typeof now !== "number" || !Number.isFinite(now) || Math.abs(now) > MAX_DATE_MS) {
    return berlinDayIso.format(new Date(now));
  }
  return lookupBerlinDay(now).iso;
}

// Kalendertage zählen: Bei der Zeitumstellung hat ein Tag 23 oder 25 Stunden, „minus 24 Stunden“ träfe dann den falschen.
export function shiftIsoDay(iso, days) {
  return new Date(Date.parse(iso + "T12:00:00Z") + days * DAY_MS).toISOString().slice(0, 10);
}
