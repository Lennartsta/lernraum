import { EXAMS } from "../content/catalog.js";

export { EXAMS };

const examByCourse = Object.fromEntries(EXAMS.flatMap(exam => exam.courses.map(id => [id, exam])));

export function examForCourse(courseId) {
  return examByCourse[courseId];
}

export function examAppointment(exam, savedDates) {
  if (!exam) return null;
  if (savedDates && Object.hasOwn(savedDates, exam.id)) return savedDates[exam.id];
  return exam.defaultSuggestion ? exam.suggestion : null;
}

const berlinClock = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const deadlineCache = new Map();

export function examStudyDeadline(appointment) {
  if (!appointment?.date) return null;
  const key = appointment.date + "T" + (appointment.keepToday ? "day-end" : appointment.time || "");
  if (deadlineCache.has(key)) return deadlineCache.get(key);
  const localMidnight = Date.parse(appointment.date + "T00:00:00Z");
  if (!Number.isFinite(localMidnight)) return null;
  const resolve = (date, time) => {
    const target = date + "T" + time;
    const wall = Date.parse(target + ":00Z");
    // Match the wall clock, not the browser timezone; prefer the later instant
    // for an ambiguous autumn time. A nonexistent spring time is not guessed.
    for (const offsetHours of [1, 2]) {
      const ms = wall - offsetHours * 3600000;
      if (!Number.isFinite(ms)) continue;
      const p = Object.fromEntries(berlinClock.formatToParts(ms).map(({type,value}) => [type,value]));
      if (p.year+"-"+p.month+"-"+p.day+"T"+p.hour+":"+p.minute === target) return ms;
    }
    return null;
  };
  const end = (!appointment.keepToday && appointment.time && resolve(appointment.date, appointment.time)) ||
    resolve(new Date(localMidnight + 86400000).toISOString().slice(0,10), "00:00");
  if (deadlineCache.size >= 128) deadlineCache.clear();
  deadlineCache.set(key, end);
  return end;
}

export function normalizeExamDates(dates) {
  const clean = {};
  for (const exam of EXAMS) {
    const value = dates?.[exam.id];

    if (value === null && exam.defaultSuggestion) {
      clean[exam.id] = null;
      continue;
    }
    const date = typeof value === "string" ? value : value?.date;
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const parsed = Date.parse(date);
    if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== date) continue;
    const time = typeof value?.time === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value.time) ? value.time : "";
    if (value?.completed !== true && value?.keepToday !== true && exam.defaultSuggestion && date === exam.suggestion.date && time === exam.suggestion.time) continue;
    clean[exam.id] = { date, time, ...(value?.completed === true ? { completed:true } : value?.keepToday === true ? {keepToday:true} : {}) };
  }
  return clean;
}
