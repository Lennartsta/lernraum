import { appendCardReceipt, firstCardReviewAt, flashcardIsDue, flashcardNeedsReview, normalizeCardReceipts } from "./flashcard-history.js";
import { voluntaryExamItems } from "./exam-scope.js";

import { displaySkillLevel, getRetrievability } from "./skill-evidence.js";
import { DEFAULT_CHARACTER_ID, isValidCharacterId } from "../content/catalog.js";
import { goalProgressOf } from "./lernziele.js";
import { EXAMS, examAppointment, examForCourse, examStudyDeadline, normalizeExamDates } from "./exam-schedule.js";
import { cardRetrievability, scheduleFsrsCard } from "./fsrs.js";
import { courses } from "../content/catalog.js";
import { topics, tasks, errors as legacyErrors } from "../content/catalog.js";
import { formulaDrills } from "../content/catalog.js";
import { getFormulaExplainerForCard } from "../content/catalog.js";
import { normalizeGuidedProgress, noteGuidedAttempt } from "./guided-progress.js";
import { caseFamily, caseIds } from "./case-identity.js";
import { EXTRA, alreadyRecalled, isOwnRecall, normalizeAttemptTrail, noteAttemptEvent } from "./attempt-trail.js";
import { takeStudySeconds } from "./study-clock.js";
import { DIAGNOSTIC_CODES } from "../content/catalog.js";
import { FALLBACK_COURSE_ID, MINUS_POINTS_COURSES } from "../content/catalog.js";
import { SKILL_GRAPH } from "../content/catalog.js";
import { berlinDayBounds, berlinTodayIso } from "./berlin-day.js";
import { rubricPoints } from "./numeric-answer.js";

// Ältere Aufrufer holen Zahlen, Kalendertage und Kursdaten noch hier ab. Neuer Code nimmt das Modul direkt.
export { DIAGNOSTIC_CODES, SKILL_GRAPH };
export * from "./numeric-answer.js";
export * from "./berlin-day.js";

const DAY_MS = 86400000;
const HOUR_MS = 3600000;

export const hasMinusPoints = (courseId) => MINUS_POINTS_COURSES.includes(courseId);

export const MASTERY_LEVELS = [
  { level: 0, key: "neu", label: "Neu", color: "neutral", description: "Noch nicht begonnen." },
  { level: 1, key: "begonnen", label: "Begonnen", color: "amber", description: "Erste Schritte oder Grundlagen abgeschlossen." },
  { level: 2, key: "vertraut", label: "Vertraut", color: "blue", description: "Erste Aufgaben richtig beantwortet. Ankreuzen allein belegt noch kein selbstständiges Können." },
  { level: 3, key: "sicher", label: "Sicher", color: "green", description: "Selbstständig ohne Hinweis gelöst — in mehreren Varianten, mit zeitlichem Abstand." },
  { level: 4, key: "gefestigt", label: "Gefestigt", color: "deep", description: "An mehreren Tagen und in mehreren Varianten bestätigt, auch gemischt/übertragen." }
];

export const CONFIDENCE_LEVELS = [
  { id: "guessed", label: "Geraten" },
  { id: "unsure", label: "Unsicher" },
  { id: "sure", label: "Sicher" }
];

const skillById = Object.fromEntries(SKILL_GRAPH.map((s) => [s.id, s]));

// Klausurgewicht eines Skills: 3 = fast in jeder Altklausur, 2 = Standard
// (alle Skills ohne Angabe), 1 = selten. Die Tageseinheit nimmt bei gleichem
// Lernstand zuerst die Themen mit hohem Gewicht dran.
export function skillExamWeight(skillId) {
  return skillById[skillId]?.examWeight ?? 2;
}

const topicById = Object.fromEntries(topics.map((t) => [t.id, t]));
const courseById = Object.fromEntries(courses.map((c) => [c.id, c]));
const taskById = Object.fromEntries(tasks.map((t) => [t.id, t]));

function daysUntilExam(courseId, now = Date.now(), state) {
  const iso = examAppointment(examForCourse(courseId), state?.examDates)?.date;
  if (!iso) return null;
  return (Date.parse(iso) - Date.parse(berlinTodayIso(now))) / DAY_MS;
}

function emptySkillState() {
  return {
    level: 0,
    stability: 1,
    difficulty: 5,
    reps: 0,
    lapses: 0,
    lastReview: null,
    nextReview: null,
    streakNoHint: 0,
    consecutiveErrors: 0,
    mixedSuccess: false,
    independentVariants: [],
    firstIndependentAt: null,
    retrievalDays: [],
    lastConfidence: null,
    lastAttemptKind: null,
    lastGapDays: null,
    hyperPending: false
  };
}

// Solutions a learner has just seen (worked example, model answer after a wrong
// try). A submission of the same numbers soon afterwards is copying, not recall,
// so it may count as practice but never as independent work.
const SEEN_SOLUTION_MS = 20 * HOUR_MS;

export function markSolutionSeen(state, key, now = Date.now()) {
  if (!key) return false;
  const seen = (state.seenSolutions ??= {});
  const fresh = !(seen[key] && now - seen[key] < SEEN_SOLUTION_MS);
  seen[key] = now;
  const keys = Object.keys(seen);
  if (keys.length > 400) {
    for (const old of keys.sort((a, b) => seen[a] - seen[b]).slice(0, keys.length - 400)) delete seen[old];
  }
  return fresh;
}

export function hasSeenSolution(state, key, now = Date.now()) {
  const recent = k => {
    const at = state?.seenSolutions?.[k];
    return Boolean(at && now - at < SEEN_SOLUTION_MS);
  };
  return typeof key === "string" && key.startsWith("rich:")
    ? caseIds(key.slice(5)).some(id => recent("rich:" + id)) : recent(key);
}

// Übungen mit beliebig vielen Versuchen (Lernwerkstatt) zählen als Übung mit Tipp. Nach einem Fehlversuch
// steht dort oft die Lösung: Was danach eingetragen wird, ist kein eigener Abruf mehr. `showsSolution: false`

export function recordOpenPractice(state, { itemId, courseId, skillId, correct, hintLevel = 1, showsSolution = true, now = Date.now() }) {
  const key = "practice:" + itemId;
  const seenSolution = hasSeenSolution(state, key, now);
  if (!correct && showsSolution) markSolutionSeen(state, key, now);
  return recordAttempt(state, { itemId, courseId, skillId, correct, partialRatio: correct ? 1 : 0, hintLevel, seenSolution, now });
}

export function normalizeFocusCourses(raw) {
  if (!Array.isArray(raw)) return null;
  const valid = [...new Set(raw.filter((id) => Boolean(courseById[id])))];
  return valid.length ? valid : null;
}

export function getActiveFocusCourses(state, now = Date.now()) {
  const custom = normalizeFocusCourses(state?.focusCourses);
  const agenda = getExamAgenda(state, now);
  // A deliberately pinned subject remains available for directed practice.
  if (custom) {
    const active = custom.filter(id => !agenda.some(e => e.appointment?.completed && e.courses.includes(id)));
    const open = active.filter(id => !agenda.some(e => e.planningClosed && e.courses.includes(id)));
    return open.length ? open : active;
  }
  const upcoming = agenda.filter((exam) => exam.daysLeft !== null && !exam.planningClosed);
  const nearest = upcoming[0];
  const currentPhase = nearest && courseById[nearest.courses[0]]?.phase;
  const focus = agenda.flatMap((exam) => {
    if (exam.daysLeft === null) {

      if (state?.focusSelected) return !nearest ? exam.courses : [];
      return exam.courses.filter((id) => !nearest || courseById[id]?.phase === currentPhase);
    }
    return nearest && !exam.planningClosed && exam.daysLeft <= nearest.daysLeft + 14 ? exam.courses : [];
  });
  return focus.length ? focus : agenda.filter(e => !e.appointment?.completed).flatMap(e => e.courses);
}

// Gemischte Kartenrunden gehören zum nächsten persönlichen Prüfungsblock.
export function getFlashcardFocusCourses(state, now = Date.now()) {
  const selected = getActiveFocusCourses(state, now);
  const agenda = getExamAgenda(state, now).filter(exam => exam.courses.some(id => selected.includes(id)));
  const upcoming = agenda.filter(exam => exam.daysLeft !== null && !exam.planningClosed);
  const block = upcoming.length
    ? upcoming.filter(exam => exam.daysLeft <= upcoming[0].daysLeft + 14)
    : agenda.filter(exam => exam.daysLeft === null);
  return block.length ? selected.filter(id => block.some(exam => exam.courses.includes(id))) : selected;
}

const SPRINT_TTL_MS = 7 * DAY_MS;

export function normalizeSavedSprint(raw, now = Date.now()) {
  if (!raw || typeof raw !== "object") return null;
  if (!raw.mode || raw.mode === "single") return null;
  const queueIds = Array.isArray(raw.queueIds)
    ? raw.queueIds.filter((id) => typeof id === "string" && id.trim().length > 0).slice(0, 60)
    : [];
  const index = Math.max(0, Math.floor(Number(raw.index || 0)));
  const round = Number.isSafeInteger(raw.round) && raw.round > 0 ? raw.round : null;
  const updatedAt = Number(raw.updatedAt || 0);
  if (!queueIds.length || (index <= 0 && !(round > 1)) || index >= queueIds.length) return null;
  if (updatedAt > 0 && now - updatedAt > SPRINT_TTL_MS) return null;
  return {
    key: String(raw.key || ""),
    blockId: raw.blockId ? String(raw.blockId) : "",
    courseId: typeof raw.courseId === "string" ? raw.courseId : "",
    mode: String(raw.mode),
    limit: Math.max(1, Math.min(60, Math.floor(Number(raw.limit || queueIds.length)))),
    queueIds,
    index,
    round,
    // Der geführte Schritt ist eine feste Liste, keine freie Zehnerrunde.
    roundSize: raw.mode === "tagesplan" ? queueIds.length :
      Number.isSafeInteger(raw.roundSize) && raw.roundSize > 0 ? Math.min(10, raw.roundSize) : null,
    ...(raw.mode === "tagesplan" && typeof raw.origin?.key === "string" && raw.origin.key.length <= 130 &&
      Number.isSafeInteger(raw.origin.startedAt) && raw.origin.startedAt >= 0 &&
      Number.isSafeInteger(raw.origin.index) && raw.origin.index >= 0 && raw.origin.index < 14
      ? { origin: { key: raw.origin.key, startedAt: raw.origin.startedAt, index: raw.origin.index } } : {}),
    updatedAt: updatedAt || now
  };
}

// --- S4: Snapshot-/Backup-Validierung (Client) ---------------------------------
// Ein Lernstand aus localStorage, Sync oder Backup ist fremde Eingabe: Feldtypen
// und Obergrenzen werden geprüft, Ungültiges wird auf sichere Defaults gesetzt
// oder verworfen, statt still übernommen zu werden.
const MAX_SKILLS = 200;
const MAX_RECORDS = 5000;
const MAX_FLASHCARDS = 3000;
const MAX_DAILY_LOG_DAYS = 400;
const MAX_ERROR_CODES = 100;
const MAX_SEEN_SOLUTIONS = 400;

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function intIn(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function numIn(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function finiteOrNull(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function strArray(value, max) {
  if (!Array.isArray(value)) return [];
  return value.filter((v) => typeof v === "string" && v.length > 0).slice(0, max);
}

// Older snapshots can contain 0 from Number(null). Neither proves an
// independent attempt in 1970. Keep actual millisecond stamps, never guess.
function firstIndependentTime(raw) {
  const ms = typeof raw === "string" && /^[1-9]\d*$/.test(raw) ? Number(raw) : raw;
  return Number.isSafeInteger(ms) && ms > 0 && ms <= 8_640_000_000_000_000 ? ms : null;
}

function normalizeSkillState(raw) {
  const base = emptySkillState();
  if (!isPlainObject(raw)) return base;
  return {
    ...base,
    level: intIn(raw.level, 0, 0, 4),
    stability: numIn(raw.stability, 1, 0.25, 45),
    difficulty: numIn(raw.difficulty, 5, 1, 10),
    reps: intIn(raw.reps, 0, 0, 100000),
    lapses: intIn(raw.lapses, 0, 0, 100000),
    lastReview: finiteOrNull(raw.lastReview),
    nextReview: finiteOrNull(raw.nextReview),
    streakNoHint: intIn(raw.streakNoHint, 0, 0, 100),
    consecutiveErrors: intIn(raw.consecutiveErrors, 0, 0, 100),
    mixedSuccess: Boolean(raw.mixedSuccess),
    independentVariants: strArray(raw.independentVariants, 50),
    firstIndependentAt: firstIndependentTime(raw.firstIndependentAt),
    retrievalDays: strArray(raw.retrievalDays, 30).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)),
    lastGapDays: Number.isSafeInteger(raw.lastGapDays) && raw.lastGapDays >= 0 ? Math.min(36500, raw.lastGapDays) : null,
    lastAttemptKind: ["incorrect","assisted","independent","correct"].includes(raw.lastAttemptKind) ? raw.lastAttemptKind : null,
    lastConfidence: ["guessed", "unsure", "sure"].includes(raw.lastConfidence) ? raw.lastConfidence : null,
    hyperPending: Boolean(raw.hyperPending),
    recalledCards: strArray(raw.recalledCards, 500)
  };
}

// Schlüssel, die beim Zusammenführen Prototypen verbiegen könnten. Alle anderen
// Top-Level-Schlüssel bleiben erhalten: Werkstatt, Reparaturen und künftige
// Bereiche speichern dort ihren Stand.
const UNSAFE_STATE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const SAFE_ID_RE = /^[A-Za-z0-9._:-]{1,80}$/;
const isSafeId = (value) => typeof value === "string" && SAFE_ID_RE.test(value) && !UNSAFE_STATE_KEYS.has(value);

function normalizeRecord(raw) {
  if (!isPlainObject(raw)) return { attempts: 0, correct: 0, errors: {} };
  const errors = {};
  for (const [key, count] of Object.entries(isPlainObject(raw.errors) ? raw.errors : {})) {
    if (isSafeId(key)) errors[key] = intIn(count, 0, 0, 100000);
    if (Object.keys(errors).length >= 50) break;
  }
  return {
    attempts: intIn(raw.attempts, 0, 0, 100000),
    correct: intIn(raw.correct, 0, 0, 100000),
    errors,
    latestCorrect: Boolean(raw.latestCorrect),
    ...(raw.draftInProgress === true ? {draftInProgress:true} : {}),
    latestIndependent: Boolean(raw.latestIndependent),
    lastMissed: strArray(raw.lastMissed, 20).filter(isSafeId),
    reviewAt: finiteOrNull(raw.reviewAt),
    helpUntil: finiteOrNull(raw.helpUntil),
    lastAttempt: finiteOrNull(raw.lastAttempt)
  };
}

function normalizeFlashcardRecord(raw) {
  if (!isPlainObject(raw)) return null;
  const validStates = new Set(["new", "learning", "review", "relearning"]);
  const reps = intIn(raw.reps, 0, 0, 100000);
  const lastRating = [1, 2, 3, 4].includes(Number(raw.lastRating)) ? Number(raw.lastRating) : null;
  const reviewTrail = normalizeCardReceipts(raw.reviewTrail);
  const firstReviewAt = firstCardReviewAt({ firstReviewAt: raw.firstReviewAt, lastReview: raw.lastReview });
  // Fehlende Werte als 0/„unbekannt" lassen: normalizeFsrsCard leitet daraus die
  // FSRS-Migration ab (Stabilität/Schwierigkeit/Status). Ein erfundener Default
  // (z. B. state „new" oder difficulty 1) würde Altkarten zurücksetzen.
  return {
    stability: Number.isFinite(Number(raw.stability)) ? numIn(raw.stability, 0, 0.1, 365) : 0,
    difficulty: Number.isFinite(Number(raw.difficulty)) ? numIn(raw.difficulty, 0, 1, 10) : 0,
    reps,
    lapses: intIn(raw.lapses, 0, 0, 100000),
    state: validStates.has(raw.state)
      ? raw.state
      : (reps > 0 ? (lastRating === 1 ? "relearning" : "review") : "new"),
    lastRating,
    lastReview: intIn(raw.lastReview, 0, 0, Number.MAX_SAFE_INTEGER),
    ...(firstReviewAt ? { firstReviewAt } : {}),
    due: intIn(raw.due, 0, 0, Number.MAX_SAFE_INTEGER),
    ...(reviewTrail.length ? {reviewTrail} : {})
  };
}

function normalizeDailyLog(raw) {
  const out = {};
  if (!isPlainObject(raw)) return out;
  for (const [day, entry] of Object.entries(raw)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Object.keys(out).length >= MAX_DAILY_LOG_DAYS) continue;
    if (!isPlainObject(entry)) continue;
    const completed = {};
    for (const [key, value] of Object.entries(entry.completed || {})) {
      if (value === true && typeof key === "string") completed[key] = true;
      if (Object.keys(completed).length >= 500) break;
    }
    const plans = {};
    for (const [key, value] of Object.entries(entry.plans || {})) {
      if (Array.isArray(value)) plans[key] = value.slice(0, 20);
      if (Object.keys(plans).length >= 20) break;
    }
    out[day] = {
      itemsDone: intIn(entry.itemsDone, 0, 0, 10000),
      ...(Object.hasOwn(entry, "retrievalDone") ? { retrievalDone: intIn(entry.retrievalDone, 0, 0, 10000) } : {}),
      ...(Object.hasOwn(entry, "cards") ? { cards: intIn(entry.cards, 0, 0, 10000) } : {}),
      completed,
      ...(Object.keys(plans).length ? { plans } : {}),
      ...(entry.celebratedPlan ? { celebratedPlan: true } : {})
    };
  }
  return out;
}

// Quittungen alter Klausuren bleiben unverändert; nur ungültige Rubrikpunkte werden auf 1 gesetzt.
function cleanRunRubrics(run) {
  const broken = item => Array.isArray(item?.receipt?.manual?.rubric) &&
    item.receipt.manual.rubric.some(row => !isPlainObject(row) || (row.points != null && rubricPoints(row) !== row.points));
  if (!Array.isArray(run.results) || !run.results.some(broken)) return run;
  return { ...run, results: run.results.map(item => !broken(item) ? item : { ...item, receipt: { ...item.receipt, manual: {
    ...item.receipt.manual, rubric: item.receipt.manual.rubric.filter(isPlainObject).map(row => ({ ...row, points: rubricPoints(row) }))
  } } }) };
}

export const blockLessonId = path => path;
export const studyAgenda = getExamAgenda;
export function upgradeState(rawState) {
  const base = {
    records: {},
    drafts: {},
    own: [],
    notes: [],
    runs: [],
    exam: null,
    checklist: {},
    schemaVersion: 2,
    basicsDone: {},
    explorablesDone: {},
    skills: {},
    errorLog: {},
    generatorHistory: {},
    richDrafts: {},
    dailyLog: {},
    guided: { sessions: {}, reviews: {} },
    flashcards: {},
    flashcardSprint: null,
    sprintsDone: {},
    focusCourses: null,
    focusSelected: false,
    seenSolutions: {},
    avatar: DEFAULT_CHARACTER_ID,
    avatarChosen: false,
    bookmarks: [],
    blindMode: false,
    simMissions: {},
    simMissionsVerified: {}
  };
  const src = rawState && typeof rawState === "object" ? rawState : {};
  const next = {
    ...base,
    ...src,
    records: Object.fromEntries(
      Object.entries(isPlainObject(src.records) ? src.records : {}).slice(0, MAX_RECORDS)
        .map(([id, rec]) => [id, normalizeRecord(rec)])),
    drafts: isPlainObject(src.drafts) ? Object.fromEntries(Object.entries(src.drafts).slice(0, 1000)) : {},
    own: Array.isArray(src.own) ? src.own.filter((item) => isPlainObject(item) && isSafeId(item.id)).slice(0, 500) : [],
    notes: Array.isArray(src.notes) ? src.notes.filter((item) => isPlainObject(item) && isSafeId(item.id)).slice(0, 1000) : [],
    // A submitted exam is a permanent record, including attempts after the 200th.
    runs: Array.isArray(src.runs) ? src.runs.filter((item) => isPlainObject(item)).map(cleanRunRubrics) : [],
    exam: src.exam === null || typeof src.exam === "string" || isPlainObject(src.exam) ? (src.exam ?? null) : null,
    checklist: isPlainObject(src.checklist)
      ? Object.fromEntries(Object.entries(src.checklist).slice(0, 1000).map(([k, v]) => [k, Boolean(v)]))
      : {},
    schemaVersion: 2,
    basicsDone: isPlainObject(src.basicsDone) ? Object.fromEntries(Object.entries(src.basicsDone).slice(0, 1000)) : {},
    explorablesDone: isPlainObject(src.explorablesDone) ? Object.fromEntries(Object.entries(src.explorablesDone).slice(0, 500)) : {},
    // Nur Skills aus dem Skill-Graphen überleben die Migration; fremde Schlüssel
    // (z. B. aus einem manipulierten Backup) werden verworfen.
    skills: Object.fromEntries(
      Object.entries(isPlainObject(src.skills) ? src.skills : {}).slice(0, MAX_SKILLS)
        .filter(([id]) => skillById[id])
        .map(([id, raw]) => [id, normalizeSkillState(raw)])),
    errorLog: Object.fromEntries(
      Object.entries(isPlainObject(src.errorLog) ? src.errorLog : {}).slice(0, MAX_ERROR_CODES)
        .filter(([, entry]) => isPlainObject(entry))
        .map(([code, entry]) => [code, {
          count: intIn(entry.count, 0, 0, 100000),
          recent: Array.isArray(entry.recent) ? entry.recent.filter((ts) => Number.isFinite(Number(ts))).slice(-15) : [],
          taskIds: strArray(entry.taskIds, 12),
          courseIds: strArray(entry.courseIds, 12)
        }])),
    generatorHistory: Object.fromEntries(
      Object.entries(isPlainObject(src.generatorHistory) ? src.generatorHistory : {}).slice(0, 500)
        .filter(([, entry]) => isPlainObject(entry))
        .map(([id, entry]) => [id, {
          attempts: intIn(entry.attempts, 0, 0, 100000),
          solvedByLevel: Array.isArray(entry.solvedByLevel)
            ? [0, 1, 2, 3].map((i) => intIn(entry.solvedByLevel[i], 0, 0, 100000))
            : [0, 0, 0, 0],
          lastSeed: finiteOrNull(entry.lastSeed) ?? 101
        }])),
    richDrafts: isPlainObject(src.richDrafts) ? Object.fromEntries(Object.entries(src.richDrafts).slice(0, 3000)) : {},
    dailyLog: normalizeDailyLog(src.dailyLog),
    ...(Object.hasOwn(src, "attemptTrail") ? { attemptTrail: normalizeAttemptTrail(src.attemptTrail) } : {}),
    learningGoals: goalProgressOf(src),
    guided: normalizeGuidedProgress(src.guided, Number.isSafeInteger(src.guidedEpoch) && src.guidedEpoch>0 ? undefined : src.basicsDone),
    flashcards: Object.fromEntries(
      Object.entries(isPlainObject(src.flashcards) ? src.flashcards : {}).slice(0, MAX_FLASHCARDS)
        .map(([id, rec]) => [id, normalizeFlashcardRecord(rec)])
        .filter(([, rec]) => rec !== null)),
    flashcardSprint: normalizeSavedSprint(src.flashcardSprint),

    sprintsDone: { ...(src.sprintsDone || {}) },
    focusCourses: normalizeFocusCourses(src.focusCourses),
    focusSelected: Boolean(src.focusSelected),
    seenSolutions: isPlainObject(src.seenSolutions)
      ? Object.fromEntries(Object.entries(src.seenSolutions).slice(0, MAX_SEEN_SOLUTIONS)
          .filter(([, ts]) => Number.isFinite(Number(ts))))
      : {},
    examDates: normalizeExamDates(src.examDates),
    avatar: isValidCharacterId(src.avatar) ? src.avatar : DEFAULT_CHARACTER_ID,
    avatarChosen: isValidCharacterId(src.avatar) && src.avatarChosen === true,
    bookmarks: Array.isArray(src.bookmarks)
      ? src.bookmarks.filter((b) => b && typeof b.id === "string" && typeof b.href === "string").slice(0, 200)
      : [],
    blindMode: Boolean(src.blindMode),
    simMissions: src.simMissions && typeof src.simMissions === "object" ? structuredClone(src.simMissions) : {},
    simMissionsVerified: Object.fromEntries(Object.entries(isPlainObject(src.simMissionsVerified) ? src.simMissionsVerified : {})
      .filter(([, missions]) => isPlainObject(missions)).map(([id, missions]) => [id, structuredClone(missions)])),

  };

  // Backfill skills cleanly from legacy records if skills map is still empty
  if (Object.keys(next.skills).length === 0 && Object.keys(next.records).length > 0) {
    const bySkill = {};
    for (const [taskId, rec] of Object.entries(next.records)) {
      const task = taskById[taskId];
      if (!task || !skillById[task.topic]) continue;
      const bucket = (bySkill[task.topic] ??= { attempts: 0, correct: 0, independent: 0, latestReview: null });
      bucket.attempts += Number(rec.attempts || 0);
      bucket.correct += Number(rec.latestCorrect ? 1 : 0);
      bucket.independent += Number(rec.latestIndependent ? 1 : 0);
      if (rec.reviewAt && (!bucket.latestReview || rec.reviewAt < bucket.latestReview)) {
        bucket.latestReview = rec.reviewAt;
      }
    }
    const now = Date.now();
    for (const [skillId, agg] of Object.entries(bySkill)) {
      const s = emptySkillState();
      s.reps = agg.attempts;
      s.streakNoHint = agg.independent;
      // Migrations-Deckel: Aus Altdaten wird höchstens „Vertraut" (Level 2).
      // „Sicher" braucht einen verzögerten Abruf — den kann eine Migration nicht
      // belegen. Auch lastReview wird nicht erfunden: ohne echten Zeitstempel
      // bleibt der Skill fällig (nextReview = jetzt).
      if (agg.correct >= 1) {
        s.level = 2;
        s.stability = 3;
      } else if (agg.attempts >= 1) {
        s.level = 1;
        s.stability = 1;
      }
      s.lastReview = null;
      s.nextReview = agg.latestReview || now;
      next.skills[skillId] = s;
    }
  }
  // S4: Gefährliche Top-Level-Schlüssel aus Sync/Backup verwerfen.
  for (const key of Object.keys(next)) {
    if (UNSAFE_STATE_KEYS.has(key)) delete next[key];
  }
  // Ins Lernziel-Register übernommen (siehe goalProgressOf).

  // The train resume envelope belongs to this device, not the sync/exported learner state.
  for (const key of Object.keys(next)) if (key.startsWith("_device")) delete next[key];

  return next;
}

function clampReviewBeforeExam(now, intervalDays, courseId, state) {
  const daysLeft = daysUntilExam(courseId, now, state);
  const appt = examAppointment(examForCourse(courseId), state?.examDates);
  const deadline = examStudyDeadline(appt);
  if (daysLeft === null || deadline === null || appt?.completed || deadline <= now) return now + intervalDays * DAY_MS;
  if (daysLeft <= 1) {
    const regular = now + intervalDays * DAY_MS;
    const target = Math.min(regular, now + 0.5 * DAY_MS, now + Math.floor((deadline - now) / 2));
    if (regular === target) return regular; // Never delay an ordinary 2-/10-minute step.
    const date = berlinTodayIso(target);
    const morning = examStudyDeadline({date, time:"07:00"});
    const evening = examStudyDeadline({date, time:"21:00"});
    const nextDate = new Date(Date.parse(date) + DAY_MS).toISOString().slice(0,10);
    const nextMorning = examStudyDeadline({date:nextDate, time:"07:00"});
    const candidate = target < morning ? morning : target > evening ? nextMorning : target;
    // A very early exam may leave no sensible wake window. Save the normal
    // interval rather than scheduling an invented middle-of-the-night deadline.
    return candidate > now && candidate < deadline ? Math.min(candidate, regular) : regular;
  }
  // Cap interval so learner sees at least one more pass before the exam.
  // Kein Mindestintervall von 1 Tag: Nach einem Fehler kann die Stabilität bei
  // 0,4 liegen — dann muss die Wiederholung in Stunden, nicht erst morgen, kommen.
  const maxSafeDays = Math.max(0, Math.min(intervalDays, Math.floor(daysLeft * 0.55)));
  return now + maxSafeDays * DAY_MS;
}

// Even a mixed task must require a constructed answer, not only recognition.
export const quickEvidenceLevel = task => task?.fields?.some(f => f.type === "number" || f.type === "text") ? 3 : 1;

export const methodOf = id => caseFamily(String(id).replace(/^(gen-[^:]+):(?:[a-z][a-z0-9-]*:)?[0-9]+$/, "$1"));

export function requiredLevel3Breadth(skillId) {
  const pool = skillById[skillId]?.productionFamilies;
  return Number.isInteger(pool) && pool > 0 && pool < 3 ? pool : 3;
}
// Für „Gefestigt“ braucht es vier verschiedene Aufgaben, höchstens aber so viele, wie das Thema hat.
export function requiredLevel4Breadth(skillId) {
  const pool = skillById[skillId]?.productionFamilies;
  return Number.isInteger(pool) && pool > 0 ? Math.min(4, pool) : 4;
}

// One checked answer applied to one competence. Also used to replay an answer from
// another device, so it may only depend on its arguments and the exam dates in `state`.
export function advanceSkill(previous, { skillId, variantId, courseId, correct, partialRatio, hintLevel, confidence, isMixed, fadingLevel, now }, state) {
  const skill = { ...emptySkillState(), ...(previous || {}) };
  skill.firstIndependentAt = firstIndependentTime(skill.firstIndependentAt);
  const previousLevel = skill.level;
  const variants = Array.isArray(skill.independentVariants) ? skill.independentVariants : [];
  const methods = new Set(variants.map(methodOf));
  const newVariant = Boolean(variantId && !methods.has(methodOf(variantId)));
  const laterRetrieval = Boolean(skill.firstIndependentAt != null && now - skill.firstIndependentAt >= 0.75 * DAY_MS &&
    berlinTodayIso(now) !== berlinTodayIso(skill.firstIndependentAt));
  const hypercorrection = confidence === "sure" && !correct;
  // Das Antwortformat und tatsächlich verwendete Hilfe bestimmen den Nachweis.
  // Keine optionale Selbstauskunft ist keine falsche Lösung; erklärtes Raten bleibt Übung.
  const independent = correct && hintLevel === 0 && fadingLevel >= 3 && confidence !== "guessed";

  // Spacing: stability only grows when some time has passed since the last try.
  // Repeating a task minutes later shows short-term memory, not durable learning.
  const spaced = !skill.lastReview || now - skill.lastReview >= 12 * HOUR_MS;

  skill.reps += 1;
  skill.lastGapDays = skill.lastReview ? Math.max(0, Math.floor((now - skill.lastReview) / DAY_MS)) : null;
  skill.lastConfidence = confidence;
  skill.lastAttemptKind = !correct ? "incorrect" : hintLevel > 0 ? "assisted" : independent ? "independent" : "correct";

  if (correct) {
    skill.hyperPending = false;
    skill.consecutiveErrors = 0;
    // FSRS-inspired stability growth & difficulty easing
    const retrievability = skill.lastReview ? getRetrievability(skill, now) : 0.7;
    const hintFactor = hintLevel === 0 ? 1 : hintLevel === 1 ? 0.65 : 0.4;
    const fadingFactor = fadingLevel >= 3 ? 1 : fadingLevel === 2 ? 0.75 : 0.5;
    const confFactor = confidence === "sure" ? 1.15 : confidence === "guessed" ? 0.6 : confidence === "unsure" ? 0.85 : 0.75;
    const growth = 1 + (2.4 - 0.14 * skill.difficulty) * (1.2 - 0.5 * retrievability) * hintFactor * fadingFactor * confFactor;

    if (spaced) skill.stability = Math.min(45, Math.max(0.75, skill.stability * Math.max(1.08, growth)));
    skill.difficulty = Math.max(1, Number((skill.difficulty - (independent ? 0.35 : 0.1)).toFixed(2)));

    // Ein späterer Abruf stärkt die Serie, aber ist weder neue Methode noch Transfer.
    const day = berlinTodayIso(now);
    const days = Array.isArray(skill.retrievalDays) ? skill.retrievalDays : [];
    const repeat = laterRetrieval && skill.lastReview > 0 && now - skill.lastReview >= 0.75 * DAY_MS && !days.includes(day);
    const credited = independent && variantId && (newVariant || repeat);
    if (independent && variantId) skill.firstIndependentAt ??= now;
    if (credited) {
      if (newVariant) {
        skill.independentVariants = [...variants, variantId];
      }
      // Wer die nötige Breite schon hat, braucht kein neues Verfahren mehr. Dann zählt der spätere gemischte Abruf.
      if (isMixed && (newVariant || methods.size >= requiredLevel4Breadth(skillId))) skill.mixedSuccess = true;
      skill.streakNoHint += 1;
      if (!days.includes(day)) skill.retrievalDays = [...days, day].slice(-30);
    }

    const breadth = methods.size + Number(newVariant);
    const delayedDays = Array.isArray(skill.retrievalDays) ? skill.retrievalDays.length : 0;
    if (skill.level === 0) {
      skill.level = independent ? 2 : 1;
    } else if (skill.level === 1) {
      skill.level = hintLevel <= 1 ? 2 : 1;
    } else if (skill.level === 2) {
      if (credited && laterRetrieval
          && breadth >= requiredLevel3Breadth(skillId) && skill.streakNoHint >= 3 && delayedDays >= 2) {
        skill.level = 3;
      }
    } else if (skill.level === 3) {
      if (credited && laterRetrieval
          && breadth >= requiredLevel4Breadth(skillId) && skill.streakNoHint >= 4
          && delayedDays >= 3 && skill.mixedSuccess) {
        skill.level = 4;
      }
    }
    // Hint penalty cap: cannot exceed Vertraut (2) on a hinted attempt
    if (hintLevel > 0 && skill.level > 2) skill.level = 2;

    const targetDays = hintLevel > 0
      ? Math.min(1.5, skill.stability)
      : confidence === "guessed"
        ? Math.min(1, skill.stability)
        : skill.stability;
    skill.nextReview = clampReviewBeforeExam(now, targetDays, courseId, state);
  } else {
    // Error handling & hypercorrection priority
    skill.lapses += 1;
    skill.consecutiveErrors = (skill.consecutiveErrors || 0) + 1;
    skill.hyperPending = hypercorrection;
    skill.streakNoHint = 0;
    const decayMultiplier = hypercorrection ? 0.25 : partialRatio >= 0.5 ? 0.55 : 0.4;
    skill.stability = Math.max(0.25, Number((skill.stability * decayMultiplier).toFixed(2)));
    skill.difficulty = Math.min(10, Number((skill.difficulty + (hypercorrection ? 1.0 : 0.55)).toFixed(2)));

    if (skill.level === 0) {
      skill.level = 1;
    } else if (hypercorrection || partialRatio < 0.5) {
      skill.level = Math.max(1, skill.level - 1);
    }

    skill.nextReview = clampReviewBeforeExam(now, hypercorrection ? 4 / 24 : partialRatio >= 0.5 ? 1 : 0.5, courseId, state);
  }

  skill.lastReview = now;
  return { skill, previousLevel, hypercorrection };
}

// Tageszähler: `itemsDone` zählt jeden Versuch, `retrievalDone` nur eigenen Abruf
// (isOwnRecall) und `cards` den Kartenanteil davon.
const dayLogOf = (state, now) => (state.dailyLog ??= {})[berlinTodayIso(now)] ??= { itemsDone: 0, retrievalDone: 0, cards: 0 };

function noteRecall(state, event) {
  const log = dayLogOf(state, event.t), day = berlinTodayIso(event.t);
  const own = isOwnRecall(event);
  if (own && !alreadyRecalled(state, event, t => berlinTodayIso(t) === day)) log.retrievalDone = (log.retrievalDone || 0) + 1;
  noteAttemptEvent(state, event);
  return own;
}

// Richtig gelöste Aufgaben ohne eigenes Lernthema (Originalaufgabe, Fehlerlabor):
// zählen für Tag und Lernliga, ändern aber keinen Kompetenzstand.
export function recordExtraSolved(state, item, now = Date.now()) {
  const event = { id: EXTRA + berlinTodayIso(now) + ":" + item, t: now, k: "block" };
  if (alreadyRecalled(state, event, t => berlinTodayIso(t) === berlinTodayIso(now))) return false;
  dayLogOf(state, now).itemsDone += 1;
  return noteRecall(state, event);
}

export function recordAttempt(state, payload) {
  const {
    itemId = "",
    variantId = itemId,
    completionId = itemId, // A short train block is not the complete exam exercise.
    courseId: rawCourseId,
    skillId,
    correct = false,
    partialRatio = correct ? 1 : 0,
    hintLevel: rawHintLevel = 0,
    confidence = null,
    diagnosticCodes = [],
    isMixed = false,
    // A2: Default ist Wiedererkennen (Fading 1), nicht selbstständiges Rechnen.
    // Wer echtes Fading-3-Arbeiten belegen will, muss es explizit übergeben
    // (Generatoren tun das; MC/Rich Tasks und Zugmodus werten mit 1).
    fadingLevel = 1,
    seenSolution = false,
    selfRated = false, // selbst abgehakt: ändert die Kompetenz, zählt aber nicht als eigener Abruf
    generatorLevel = null, // set only when the caller has just raised generatorHistory
    eventId, // only when several devices can record the very same answer
    now = Date.now()
  } = payload || {};
  // Copying a solution just seen is practice with full help, never independent work.
  const hintLevel = seenSolution ? Math.max(2, rawHintLevel) : rawHintLevel;

  const skillMeta = skillById[skillId];
  const courseId = rawCourseId || skillMeta?.courseId || topicById[skillId]?.area || FALLBACK_COURSE_ID;

  if (!state.skills) state.skills = {};
  if (!state.errorLog) state.errorLog = {};
  if (!state.dailyLog) state.dailyLog = {};

  const { skill, previousLevel, hypercorrection } = advanceSkill(state.skills[skillId],
    { skillId, variantId, courseId, correct, partialRatio, hintLevel, confidence, isMixed, fadingLevel, now }, state);
  if (skillId) {
    state.skills[skillId] = skill;
  }
  // Record diagnostic misconception codes
  const uniqueCodes = [...new Set((diagnosticCodes || []).filter(Boolean))];
  for (const code of uniqueCodes) {
    const entry = state.errorLog[code] ?? { count: 0, recent: [], taskIds: [], courseIds: [] };
    entry.count += 1;
    entry.recent = [...(entry.recent || []), now].slice(-15);
    if (itemId && !entry.taskIds.includes(itemId)) entry.taskIds = [itemId, ...entry.taskIds].slice(0, 12);
    if (courseId && !entry.courseIds.includes(courseId)) entry.courseIds = [...entry.courseIds, courseId];
    state.errorLog[code] = entry;
  }

  const dayLog = dayLogOf(state, now);
  dayLog.itemsDone = (dayLog.itemsDone || 0) + 1;
  if (correct && completionId) (dayLog.completed ??= {})[completionId] = true;
  const own = noteRecall(state, { id: eventId, t: now, k: "attempt", skill: skillId, item: itemId, variant: variantId, course: courseId, ok: Boolean(correct),
    part: partialRatio, hint: hintLevel, fading: fadingLevel, sure: confidence, mixed: Boolean(isMixed), self: Boolean(selfRated), codes: uniqueCodes, gen: generatorLevel, sec: takeStudySeconds(now) });
  noteGuidedAttempt(state, { itemId: completionId, correct, hintLevel, fadingLevel, confidence, diagnosticCodes:uniqueCodes, nextReview: skill.nextReview, now });

  const nextReviewDays = skill.nextReview ? Math.max(0, Number(((skill.nextReview - now) / DAY_MS).toFixed(1))) : 0;
  return { skill, previousLevel, newLevel: skill.level, nextReviewDays, hypercorrection, seenSolution, correct, own };
}

export function getSkillMastery(state, skillId, now = Date.now()) {
  const meta = skillById[skillId] || {
    id: skillId,
    courseId: topicById[skillId]?.area || FALLBACK_COURSE_ID,
    title: topicById[skillId]?.title || skillId,
    prereqs: [],
    order: 99
  };
  const raw = state?.skills?.[skillId] || emptySkillState();
  const retrievability = getRetrievability(raw, now);

  const effectiveLevel = displaySkillLevel(raw, now);
  const levelInfo = MASTERY_LEVELS[effectiveLevel] || MASTERY_LEVELS[0];
  const dueNow = Boolean(raw.nextReview && raw.nextReview <= now);

  const missingPrereqs = (meta.prereqs || []).filter((pId) => {
    const pLevel = state?.skills?.[pId]?.level ?? 0;
    return pLevel < 1;
  });

  return {
    id: meta.id,
    courseId: meta.courseId,
    title: meta.title,
    order: meta.order,
    level: raw.level,
    effectiveLevel,
    label: effectiveLevel >= 3 && unsicherGeloest(raw) ? "Stufe " + effectiveLevel + " · nachprüfen" : levelInfo.label,
    color: levelInfo.color,
    retrievability: Number(retrievability.toFixed(2)),
    dueNow,
    nextReview: raw.nextReview,
    reps: raw.reps,
    lapses: raw.lapses,
    streakNoHint: raw.streakNoHint,
    consecutiveErrors: Number(raw.consecutiveErrors || 0),
    mixedSuccess: Boolean(raw.mixedSuccess),
    retrievalDays: Array.isArray(raw.retrievalDays) ? raw.retrievalDays.length : 0,
    lastConfidence: raw.lastConfidence,
    lastAttemptKind: raw.lastAttemptKind ?? null,
    lastGapDays: raw.lastGapDays ?? null,
    lastReview: raw.lastReview,
    hyperPending: Boolean(raw.hyperPending),
    prereqs: meta.prereqs || [],
    prereqsMet: missingPrereqs.length === 0,
    missingPrereqs
  };
}

// Only report observed evidence. The forgetting curve starts at 1 even immediately
// after a mistake; it is a scheduling heuristic, not a measured success probability.
export const unsicherGeloest = s => s?.lastAttemptKind === "independent" && s.lastConfidence === "unsure";
export function skillEvidenceLabel(skill) {
  if (unsicherGeloest(skill)) return "Ohne Hilfe richtig, noch unsicher. Später erneut prüfen.";
  const labels = { incorrect: "Zuletzt falsch beantwortet", assisted: "Zuletzt mit Hilfe gelöst",
    independent: "Zuletzt selbstständig gelöst", correct: "Zuletzt richtig beantwortet" };
  if (skill.lastAttemptKind === "independent" && skill.lastGapDays >= 1) return "Nach " + skill.lastGapDays + (skill.lastGapDays === 1 ? " Tag" : " Tagen") + " ohne Hilfe gelöst";
  if (labels[skill.lastAttemptKind]) return labels[skill.lastAttemptKind];
  if (skill.reps) return skill.reps === 1 ? "1 Versuch dokumentiert" : skill.reps + " Versuche dokumentiert";
  return !skill.prereqsMet ? "Vorwissen empfohlen" : skill.effectiveLevel ? "Begonnen" : "Noch offen";
}

export function getCourseMasterySummary(state, courseId, registries = {}, now = Date.now(), options = {}) {
  const courseSkills = SKILL_GRAPH.filter((s) => s.courseId === courseId).sort((a, b) => a.order - b.order);
  const masteryList = courseSkills.map((s) => getSkillMastery(state, s.id, now));
  const basicsList = (registries.basics || []).filter((b) => b.courseId === courseId);
  const basicsDone = basicsList.filter((b) => state?.basicsDone?.[b.id]?.checkPassed).length;
  const masteredSkills = masteryList.filter((m) => m.effectiveLevel >= 4).length;
  const dueCount = masteryList.filter((m) => m.dueNow).length;
  const avgLevel = masteryList.length
    ? Number((masteryList.reduce((acc, m) => acc + m.effectiveLevel, 0) / masteryList.length).toFixed(2))
    : 0;

  const topError = options?.includeErrorAnalytics
    ? (getErrorAnalytics(state, registries, 20).find((e) => e.courses.includes(courseId)) || null)
    : null;
  return {
    courseId,
    period: state?.examDates?.[examForCourse(courseId)?.id]?.period,
    appointment: examAppointment(examForCourse(courseId), state?.examDates),
    daysLeft: daysUntilExam(courseId, now, state),
    hasMinusPoints: hasMinusPoints(courseId),
    basicsDone,
    basicsTotal: basicsList.length,
    masteredSkills,
    totalSkills: masteryList.length,
    avgLevel,
    dueCount,
    topError,
    skills: masteryList
  };
}

export function getErrorAnalytics(state, registriesOrLimit = {}, maybeLimit = 10) {
  const limit = typeof registriesOrLimit === "number" ? registriesOrLimit : maybeLimit;
  const registries = typeof registriesOrLimit === "object" && registriesOrLimit !== null ? registriesOrLimit : {};
  const now = Date.now();
  const weekAgo = now - 7 * DAY_MS;
  const merged = new Map();

  // 1. Structured diagnostic errors
  for (const [code, entry] of Object.entries(state?.errorLog || {})) {
    const meta = DIAGNOSTIC_CODES[code];
    const recentCount = (entry.recent || []).filter((ts) => ts >= weekAgo).length;
    const drillCourse = entry.courseIds?.[0] || meta?.courses?.[0] || FALLBACK_COURSE_ID;
    const matchingGen = (registries.generators || []).find((g) => meta?.drillSkillIds?.includes(g.skillId) && g.courseId === drillCourse)
      || (registries.generators || []).find((g) => meta?.drillSkillIds?.includes(g.skillId));
    const drillHref = matchingGen ? `#generator/${matchingGen.id}` : `#faecher/${drillCourse}/generator`;
    merged.set(code, {
      code,
      label: meta?.label || legacyErrors[code] || code,
      short: meta?.short || code,
      count: entry.count || 0,
      recentCount,
      courses: entry.courseIds?.length ? entry.courseIds : (meta?.courses || []),
      remediation: meta?.remediation || "Wiederhole zuerst die Grundlagen-Lektion und übe danach eine neue Variante mit Fading.",
      drillHref,
      structured: Boolean(meta)
    });
  }

  // 2. Legacy errors from state.records[*].errors
  for (const [taskId, rec] of Object.entries(state?.records || {})) {
    const task = taskById[taskId];
    const courseId = task ? topicById[task.topic]?.area : null;
    for (const [errKey, count] of Object.entries(rec?.errors || {})) {
      if (!count || errKey === "eigen") continue;
      if (merged.has(errKey)) {
        const cur = merged.get(errKey);
        cur.count += count;
        if (courseId && !cur.courses.includes(courseId)) cur.courses.push(courseId);
      } else {
        merged.set(errKey, {
          code: errKey,
          label: legacyErrors[errKey] || errKey,
          short: legacyErrors[errKey] || errKey,
          count,
          recentCount: rec.lastMissed?.includes(errKey) ? 1 : 0,
          courses: courseId ? [courseId] : [],
          remediation: "Prüfe den Fehler an einer ähnlichen Variante ohne Hinweis erneut.",
          drillHref: `#fehler/${errKey}`,
          structured: false
        });
      }
    }
  }

  return [...merged.values()]
    .filter((item) => item.count > 0)
    .sort((a, b) => (b.recentCount - a.recentCount) || (b.count - a.count))
    .slice(0, limit);
}

export function getExamAgenda(state, now = Date.now()) {
  const today = Date.parse(berlinTodayIso(now));
  return EXAMS.map(exam => {
    const appointment = examAppointment(exam, state?.examDates);
    const daysLeft = appointment ? (Date.parse(appointment.date) - today) / DAY_MS : null;
    const deadline = examStudyDeadline(appointment);
    const planningClosed = appointment?.completed === true || (deadline !== null && now >= deadline);
    return { ...exam, period: state?.examDates?.[exam.id]?.period, appointment, daysLeft, planningClosed };
  }).sort((a, b) => {
    const group = exam => exam.daysLeft === null ? 1 : exam.planningClosed ? 2 : 0;
    return (group(a) - group(b)) || (a.daysLeft - b.daysLeft) ||
      (a.appointment?.time || "23:59").localeCompare(b.appointment?.time || "23:59");
  });
}

export function recommendFadingLevel(state, generator) {
  const masteryLevel = generator?.skillId ? getSkillMastery(state, generator.skillId).effectiveLevel : 0;
  if (masteryLevel >= 3) return 3;
  const hist = generator ? state?.generatorHistory?.[generator.id] : null;
  if (!hist) return masteryLevel >= 2 ? 2 : 1;
  const [l0, l1, l2] = hist.solvedByLevel || [0, 0, 0, 0];
  if (l2 >= 1) return 3;
  if (l1 >= 1 || l0 >= 1 || masteryLevel >= 2) return 2;
  return 1;
}

// Eine schwer erinnerte Formelkarte bekommt eine passende Rechenübung mit neuen Zahlen.
// Die Übung landet über trackMissedQuestion in den fälligen Wiederholungen.
export function queueFormulaCardDrill(state, card, generators = []) {
  if (!state || !card || !["formula", "formula-read"].includes(card.kind)) return null;
  const wanted = formulaDrills.get(card.id);
  const gen = wanted && generators.find((g) => g.id === wanted && g.courseId === card.courseId && g.skillId === card.skillId);
  return gen ? { cardId: card.id, generatorId: gen.id, skillId: gen.skillId, courseId: gen.courseId, title: gen.title } : null;
}

// Nur Karten: Ein künstlicher Zusatzabruf braucht noch Platz. Keine immer
// kürzeren Halbierungen vor der Prüfung; echte kurze FSRS-Termine bleiben.
function cardInterval(now, ms, courseId, state) {
  if (ms < HOUR_MS / 2) return ms;
  const capped = clampReviewBeforeExam(now, ms / DAY_MS, courseId, state) - now;
  return capped < HOUR_MS / 2 ? ms : Math.min(capped, ms);
}

// Wann eine Karte je Bewertung wiederkommt (FSRS-5 + Lernstufen + Klausurtermin-Grenze).
// „Nochmal“ kommt nach 2 Minuten (im Sprint drei Karten später), „Schwer“ in Lernstufen nach 10 Minuten,
// sonst nach Tagen gemäß Stabilität (S) und Schwierigkeit (D) — mit Vorziehen, wenn noch Zeit ist.
export function flashcardIntervals(state, cardId, courseId = "", now = Date.now()) {
  const options = scheduleFsrsCard(state?.flashcards?.[cardId], { now });
  if (!courseId) return options;
  // Apply the cap to the final milliseconds, after FSRS has calculated the
  // grade and stability. Its minimum one-day review step must not undo the cutoff.
  for (const option of Object.values(options)) {
    const capped = cardInterval(now, option.ms, courseId, state);
    if (capped < option.ms) { option.ms = capped; option.days = capped / DAY_MS; }
  }
  return options;
}

export function rateFlashcard(state, cardId, rating, courseId = "", now = Date.now(), {trackReceipt = false, eventId} = {}) {
  state.flashcards ??= {};
  const r = [1, 2, 3, 4].includes(Number(rating)) ? Number(rating) : 3;
  const previous = state.flashcards[cardId];
  const knownFirst = trackReceipt || previous?.firstReviewAt ? firstCardReviewAt(previous) : 0;
  const firstReviewAt = knownFirst && knownFirst <= now ? knownFirst : trackReceipt && !previous?.reps ? now : 0;
  const oldTrail=previous?.reviewTrail;
  const reviewTrail=trackReceipt ? appendCardReceipt(oldTrail,r) : normalizeCardReceipts(oldTrail);
  const scheduled = flashcardIntervals(state, cardId, courseId, now)[r];
  const due = now + scheduled.ms;
  const sec = takeStudySeconds(now);
  // A6: Eine mit „Gut"/„Leicht" bewertete Karte ist ein richtiger Abruf und
  // zählt für den Wochen-Streak; „Nochmal"/„Schwer" nicht. Dieselbe Karte zählt am Tag einmal.
  if (r >= 3) {
    const log = dayLogOf(state, now), before = log.retrievalDone || 0;
    noteRecall(state, { id: eventId, t: now, k: "card", item: cardId, sec });
    if (log.cards != null && log.retrievalDone > before) log.cards += 1; // Tage von vor der Trennung bleiben ohne Kartenanteil.
  }

  state.flashcards[cardId] = {
    stability: scheduled.stability,
    difficulty: scheduled.difficulty,
    reps: scheduled.reps,
    lapses: scheduled.lapses,
    state: scheduled.state,
    lastRating: r,
    lastReview: now,
    ...(firstReviewAt ? { firstReviewAt } : {}),
    due,
    ...(reviewTrail.length ? {reviewTrail} : {})
  };

  return state.flashcards[cardId];
}

// Card ratings are self-assessed factual recall. They contribute familiarity only.
export function recordCardRecall(state, card, rating) {
  const meta = skillById[card?.skillId];
  if (card?.retired || !meta || meta.courseId !== card.courseId) return;
  state.skills ??= {};
  const skill = (state.skills[card.skillId] ??= emptySkillState());
  const recalled = new Set(skill.recalledCards ?? []);
  if (rating >= 3) recalled.add(card.id);
  else recalled.delete(card.id);
  skill.recalledCards = [...recalled];
  // Self-rated fact cards show familiarity only: they can start a skill, not raise
  // it to "Vertraut" — that needs a solved task.
  skill.level = Math.max(skill.level, Math.min(1, recalled.size));
}

export function completeCardBlock(state, blockId, now = Date.now(), { known = true } = {}) {
  if (!blockId) return;
  noteGuidedAttempt(state, { itemId: blockId, correct: Boolean(known), hintLevel: 0, now });
  if (!known) return;
  const log = dayLogOf(state, now);
  const completed = (log.completed ??= {});
  if (completed[blockId]) return;
  completed[blockId] = true;
  log.itemsDone = (log.itemsDone || 0) + 1;
  noteAttemptEvent(state, { id: "block:" + berlinTodayIso(now) + ":" + blockId, t: now, k: "block" });
}

// Eine Terminänderung darf den Abruf vorziehen, nie den gespeicherten FSRS-Stand umschreiben.
export function cardReviewDue(state, card, now = Date.now()) {
  const rec = state?.flashcards?.[card?.id];
  if (flashcardIsDue(rec, now)) return true;
  const last = rec?.lastReview;
  if (!last || last >= now || !Number.isFinite(rec.due)) return false;
  const exam = examAppointment(examForCourse(card.courseId), state.examDates);
  if (!exam || exam.completed || examStudyDeadline(exam) <= now) return false;
  return last + cardInterval(last, rec.due - last, card.courseId, state) <= now;
}

function emptyFlashcardStats() {
  return { total: 0, due: 0, dueReview: 0, newCount: 0, seen: 0, mastered: 0, ratedToday: 0 };
}

export function getFlashcardStats(state, allCards, courseId = "", now = Date.now()) {
  const focus = !courseId ? getFlashcardFocusCourses(state, now) : null;
  const voluntary=voluntaryExamItems(state,now);
  const pool = allCards.filter((card) => !card.retired && !voluntary.has(card.id) && (courseId ? card.courseId === courseId : focus.includes(card.courseId)));
  const map = state?.flashcards || {};
  const { startMs, endMs } = berlinDayBounds(now);
  let dueReview = 0;
  let newCount = 0;
  let seen = 0;
  let mastered = 0;
  let ratedToday = 0;
  for (const c of pool) {
    const rec = map[c.id];
    if (!rec) {
      newCount += 1;
    } else {
      seen += 1;
      if (cardReviewDue(state,c,now)) dueReview += 1;
      if (!flashcardNeedsReview(rec) && (rec.stability || 0) >= 7 && rec.lastRating >= 3) mastered += 1;
      if (rec.lastReview && rec.lastReview >= startMs && rec.lastReview < endMs) ratedToday += 1;
    }
  }
  return { total: pool.length, due: dueReview + newCount, dueReview, newCount, seen, mastered, ratedToday };
}

export function getFlashcardStatsByCourse(state, allCards, now = Date.now()) {
  const focus = new Set(getFlashcardFocusCourses(state, now));
  const voluntary = voluntaryExamItems(state, now);
  const map = state?.flashcards || {};
  const { startMs, endMs } = berlinDayBounds(now);
  const all = emptyFlashcardStats();
  const byCourse = new Map();

  for (const c of allCards) {
    if (c.retired || voluntary.has(c.id)) continue;
    let bucket = byCourse.get(c.courseId);
    if (!bucket) {
      bucket = emptyFlashcardStats();
      byCourse.set(c.courseId, bucket);
    }
    const inFocus = focus.has(c.courseId);
    bucket.total += 1;
    if (inFocus) all.total += 1;

    const rec = map[c.id];
    if (!rec) {
      bucket.newCount += 1;
      bucket.due += 1;
      if (inFocus) {
        all.newCount += 1;
        all.due += 1;
      }
    } else {
      bucket.seen += 1;
      if (inFocus) all.seen += 1;
      if (cardReviewDue(state, c, now)) {
        bucket.dueReview += 1;
        bucket.due += 1;
        if (inFocus) {
          all.dueReview += 1;
          all.due += 1;
        }
      }
      if (!flashcardNeedsReview(rec) && (rec.stability || 0) >= 7 && rec.lastRating >= 3) {
        bucket.mastered += 1;
        if (inFocus) all.mastered += 1;
      }
      if (rec.lastReview && rec.lastReview >= startMs && rec.lastReview < endMs) {
        bucket.ratedToday += 1;
        if (inFocus) all.ratedToday += 1;
      }
    }
  }
  return { all, byCourse };
}

export function getFlashcardQueue(state, allCards, { courseId = "", mode = "faellig", limit = 10, now = Date.now(), automatic = ["lernen","wiederholen","offline"].includes(mode), lessonReady } = {}) {
  const map = state?.flashcards || {};
  const focus = !courseId ? getFlashcardFocusCourses(state, now) : null;
  const voluntary=automatic ? voluntaryExamItems(state,now) : null;
  let pool = allCards.filter((card) => !card.retired && !voluntary?.has(card.id) && (courseId ? card.courseId === courseId : focus.includes(card.courseId)));

  if (mode === "wiederholen") {
    pool = pool.filter((card) => map[card.id]?.reps > 0 && cardReviewDue(state,card,now));
  } else if (mode === "lernen") {
    pool = pool.filter((card) => !map[card.id] || cardReviewDue(state,card,now));

  } else if (mode === "prio-a") {
    pool = pool.filter((c) => c.priority === "A");
  } else if (mode === "svg") {
    pool = pool.filter((c) => Boolean(c.visualSvg || getFormulaExplainerForCard(c)));
  } else if (mode === "formel-lesen") {
    pool = pool.filter((c) => c.kind === "formula-read");
  } else if (mode === "formel") {
    pool = pool.filter((c) => c.kind === "formula" || c.kind === "formula-read" || c.kind === "trap");
  } else if (mode === "fehler") {
    const weakSkills = new Set(
      Object.entries(state?.skills || {})
        .filter(([, s]) => (s.lapses || 0) > 0)
        .map(([id]) => id)
    );
    for (const [code, entry] of Object.entries(state?.errorLog || {})) {
      if ((entry?.count || 0) > 0 && DIAGNOSTIC_CODES[code]) {
        for (const sid of DIAGNOSTIC_CODES[code].drillSkillIds || []) {
          if (!entry.courseIds?.length || entry.courseIds.includes(skillById[sid]?.courseId)) weakSkills.add(sid);
        }
      }
    }
    pool = pool.filter((c) => (c.skillId && weakSkills.has(c.skillId)) || [1, 2].includes(map[c.id]?.lastRating));
  }

  // Slightly prioritize cards whose skill has already been touched or learned
  const startedSkills = new Set(
    Object.entries(state?.skills || {})
      .filter(([, s]) => (s.level || 0) >= 1)
      .map(([id]) => id)
  );

  // Gleicher Lernbedarf: zuerst der nächste Termin, dann die anderen Fächer im Block.
  const order = getExamAgenda(state,now).filter(e => !e.planningClosed && e.appointment);
  const deadlineByCourse = new Map();
  for (let i = 0; i < order.length; i++) {
    for (const c of order[i].courses) {
      if (!deadlineByCourse.has(c)) deadlineByCourse.set(c, i);
    }
  }
  const duePreverified = mode === "wiederholen" || mode === "lernen";
  const turns = new Map();
  const scored = pool.sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).map((card) => {
    const rec = map[card.id];
    let score = 0;
    if (!rec) {
      score = card.priority === "A" ? 80 : 40;
      if (card.skillId && startedSkills.has(card.skillId)) score += 18;
      // In der Lernrunde kommt bekannter Stoff vor neuen Themen, fälliger Abruf vor beidem.
      if (mode === "lernen" && lessonReady?.(card)) score = card.priority === "A" ? 110 : 100;
    } else if (flashcardNeedsReview(rec)) {
      score = 200; // An explicit retry is safer than calculating from two clocks.
    } else if (duePreverified || cardReviewDue(state,card,now)) {
      const forgetRisk = Math.round((1 - cardRetrievability(rec, now)) * 25);
      const difficultyBoost = rec.difficulty ? Math.round((rec.difficulty - 5) * 2) : 0;
      score = 120 + forgetRisk + difficultyBoost + (rec.lapses || 0) * 15 + (card.priority === "A" ? 20 : 0);
    } else {
      score = 10 - Math.min(9, rec.stability || 0);
    }
    const deadline = deadlineByCourse.get(card.courseId) ?? Infinity;
    const key = card.courseId + ":" + score;
    const turn = turns.get(key) || 0;
    if (!rec) turns.set(key, turn + 1);
    return { card, score, turn, deadline };
  });

  scored.sort((a, b) => b.score - a.score || a.turn - b.turn || a.deadline - b.deadline);
  const selected = scored.slice(0, limit);
  // Kurz vor der Prüfung darf der Startbonus eines anderen Fachs nicht alle
  // neuen A-Karten verdrängen. Nur einen neuen Platz tauschen, nie Fälliges.
  if (focus && automatic && ["lernen","offline","faellig"].includes(mode) && selected.length && !map[selected.at(-1).card.id]) {
    const next = order.findIndex(e => e.daysLeft <= 1 && e.courses.some(c => focus.includes(c)));
    const slot = scored.findIndex(x => x.deadline === next && x.card.priority === "A" && !map[x.card.id]);
    if (slot >= selected.length) selected[selected.length - 1] = scored[slot];
  }
  return selected.map((x) => x.card);
}

export function exportBackup(state) {
  return JSON.stringify({
    app: "lernraum",
    exportedAt: new Date().toISOString(),
    schemaVersion: 2,
    data: state
  }, null, 2);
}

// S4: Backups über 3 MB werden abgelehnt (Ballast-Schutz); der Inhalt läuft
// danach durch dieselbe upgradeState-Validierung wie jeder Sync-Stand.
export const MAX_BACKUP_JSON_BYTES = 3000000;

const SCHEMA_VERSION = 2;
const BACKUP_MAPS = ["records", "skills", "basicsDone", "dailyLog", "errorLog", "generatorHistory", "flashcards", "drafts", "richDrafts",
  "guided", "examDates", "checklist", "sprintsDone", "simMissions", "simMissionsVerified", "explorablesDone", "seenSolutions", "learningGoals", "attemptTrail", "workshop"];
const BACKUP_LISTS = ["own", "notes", "runs", "bookmarks", "focusCourses"];
// Der Lernweg: Einheiten mit ihren Schritten, Wiederholungstermine und letzte Antworten.
const guidedIntact = guided => guided == null ||
  ["sessions", "reviews", "observations", "comparisonChecks"].every(key => guided[key] == null ||
    isPlainObject(guided[key]) && Object.values(guided[key]).every(isPlainObject)) &&
  Object.values(guided.sessions ?? {}).every(run => Array.isArray(run.steps) && run.steps.every(isPlainObject));

export function importBackup(jsonText) {
  const text = String(jsonText ?? "");
  if (text.length > MAX_BACKUP_JSON_BYTES) {
    return { ok: false, error: "Die Backup-Datei ist zu groß (max. 3 MB)." };
  }
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: "Ungültiges JSON-Format." };
    }
    const payload = parsed.app === "lernraum" && parsed.data && typeof parsed.data === "object"
      ? parsed.data
      : parsed;
    if (!payload.records && !payload.skills && !payload.basicsDone && !payload.own && !payload.notes) {
      return { ok: false, error: "Die Datei enthält keinen gültigen Lernstand." };
    }
    // A damaged file must not be offered as a replacement: upgradeState would
    // silently turn its broken fields into an empty learning history.
    if (Number(payload.schemaVersion ?? 0) > SCHEMA_VERSION) {
      return { ok: false, error: "Die Sicherung stammt aus einer neueren Version des Lernraums. Lade die Seite neu und versuche es noch einmal." };
    }
    if (BACKUP_MAPS.some(key => payload[key] != null && !isPlainObject(payload[key])) ||
        BACKUP_LISTS.some(key => payload[key] != null && !Array.isArray(payload[key])) ||
        ["records", "skills"].some(key => Object.values(payload[key] ?? {}).some(entry => !isPlainObject(entry))) ||
        !guidedIntact(payload.guided) || (payload.attemptTrail?.events != null && !Array.isArray(payload.attemptTrail.events)) ||
        Object.values(payload.examDates ?? {}).some(date => date !== null && typeof date !== "string" && !isPlainObject(date))) {
      return { ok: false, error: "Die Sicherung ist beschädigt. Dein aktueller Lernstand bleibt unverändert." };
    }
    return { ok: true, state: upgradeState(payload) };
  } catch {
    return { ok: false, error: "Die Backup-Datei konnte nicht als JSON gelesen werden." };
  }
}
