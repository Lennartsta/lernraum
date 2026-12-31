import { PRAXISFAELLE, praxisVarianten } from "../content/catalog.js";
import { examStudyDeadline } from "./exam-schedule.js";
import { readyCards } from "./flashcard-day-goal.js";
import { protectedCase } from "../content/catalog.js";
import { dailyStudyPlan } from "./study-load.js";
import { studyPace } from "./study-pace.js";
import { caseFamily, caseIds, lastPractice, solved, solvedExact } from "./case-identity.js";
import { canRecommendRichTask } from "./study-connection.js";
import { frozenCard } from "../content/catalog.js";
import { voluntaryExamItems } from "./exam-scope.js";
import { cardById, getLearningBlock, getLearningStep, LEARNING_PATHS, LESSON_INDEX, learningPathById } from "../content/catalog.js";
import { examWarmups, formatNames } from "../content/catalog.js";
import { isOpenGap, isProductionTask, isReady, nextBlockedGapPredecessor, nextGap, quickById, richById } from "./practice-kind.js";
export { isProductionTask };
import { courses } from "../content/catalog.js";
import { WRITING_COURSES } from "../content/catalog.js";
import { getGenerator } from "../content/catalog.js";
import { berlinTodayIso, cardReviewDue, getActiveFocusCourses, getExamAgenda, getFlashcardFocusCourses, getFlashcardQueue, recommendFadingLevel, hasSeenSolution, skillExamWeight, studyAgenda } from "./learning-engine.js";
import { coachDrill, proposedCoach, getCoachPlacement } from "./guided-coach.js";
import { collectDiagnosticSignals, skillErrorPriority, taskErrorPriority, pickDailyCoachDrill } from "./error-priority.js";
import { finishGuidedReview, guidedRunHasWork, queueGuidedReview } from "./guided-progress.js";

import { comparisonTopic, comparisonStatus } from "./comparison-evidence.js";
import { goalById } from "../content/catalog.js";
import { freitextForPath, freitextPath, isFreitextId, writingForDay } from "./freitext-pilot.js";

const sourceIds = new Set(PRAXISFAELLE.map(item => item.id));

// One normal unit; the short one is for the bus. Other lengths in old links and runs stay valid.
export const unitMinutes = 20;
export const shortUnitMinutes = 10;
export const validSessionMinutes = value => Number.isInteger(value) && value >= 10 && value <= 60;
const courseIds = new Set(courses.map((course) => course.id));
const routes = { basics: "basics", scene: "verstehen", source: "verstehen", generator: "generator", rich: "richtask", quick: "aufgabe", builder: "baukasten", cards: "karten", recall: "lernabruf" };
const day = 86_400_000;
// Angefangene Einheiten, die zwei Tage liegen bleiben, blockieren „Heute“ nicht mehr.
export const staleAfter = 2 * day;

export const guidedHref = (mode, id) => "lernweg/" + mode + "/" + id;
export const guidedKey = (mode, id) => mode + ":" + id;
export const remainingIndex = (run) => run.steps.findIndex((step) => !step.done);
export const isStale = (run, now = Date.now()) => remainingIndex(run) >= 0 && now - run.updatedAt > staleAfter;

export function describeGuidedStep(pathId, step) {
  const path = step.path ?? pathId;
  const coach=coachDrill(step.coach);
  if (coach) return { ...step, path, kind:"coach", title:coach.title, minutes:2 };
  if (step.cards) return { ...step, kind: "cards", title: step.cards.length + (step.cards.length === 1 ? " Karte" : " Karten"), minutes: Math.max(1, Math.ceil(step.cards.length / 2)) };
  const entry = getLearningStep(path, step.id);
  const task = richById.get(step.id);
  const formatLabel = step.triage && step.examFormat ? task?.choiceList ? "Mehrfachauswahl" : formatNames[task?.type] : null;
  return entry && { ...entry, ...step, path, ...(formatLabel ? { formatLabel } : {}), ...(path && freitextPath(step.id) === path ? { freitext: true } : {}) };
}

export function guidedStepRoute(step) {
  if (step.kind === "cards") return ["karten", "tagesplan", step.cards.join(",")];
  if (step.kind === "coach") return ["lernabruf",step.id];
  const base = [routes[step.kind], step.id];
  if (step.kind === "source" && step.variant) return [...base, String(step.variant)];
  return step.kind === "generator" ? [...base, String(step.level ?? 3), String(step.seed)] : base;
}

export const hasFinishedLesson = (state, pathId) => Boolean(state.basicsDone[pathId]?.checkPassed || state.basicsDone[pathId]?.pathFinishedAt);

// Eine abgeschlossene Lektüre darf den nächsten Schritt öffnen, belegt aber kein Können.
export const STAGES = ["Neu", "Begonnen", "Richtig beantwortet", "Mit Abstand gelöst", "Verschiedene Aufgaben gelöst"];
const productive = new Map();
function hasProduction(path) {
  if (!productive.has(path.id)) productive.set(path.id, [...path.practice, ...path.pool].some(id =>
    (LESSON_INDEX.lessonOf.get(id) ?? path.id) === path.id && isProductionTask(id, path.id)));
  return productive.get(path.id);
}

// Ein voll gelöster Standortcheck zählt wie eine richtig gelöste Aufgabe zu seiner Lektion.
const passedPlacement = (state, pathId) => (state.runs ?? []).some(run => run.sim?.startsWith("standort-") && run.results?.some(row =>
  row.receipt?.lesson === pathId && row.answered === true && row.maxPoints > 0 && row.points === row.maxPoints));

const lessonCaseIdCache = new WeakMap();
export function lessonCaseIds(path) {
  let cached = lessonCaseIdCache.get(path);
  if (!cached) {
    cached = [];
    for (let i = 0; i < path.practice.length; i += 1) {
      const id = path.practice[i];
      const owner = LESSON_INDEX.lessonOf.get(id);
      if (!owner || owner === path.id) {
        const ids = caseIds(id);
        for (let j = 0; j < ids.length; j += 1) cached.push(ids[j]);
      }
    }
    for (let i = 0; i < path.pool.length; i += 1) {
      const id = path.pool[i];
      const owner = LESSON_INDEX.lessonOf.get(id);
      if (!owner || owner === path.id) {
        const ids = caseIds(id);
        for (let j = 0; j < ids.length; j += 1) cached.push(ids[j]);
      }
    }
    lessonCaseIdCache.set(path, cached);
  }
  return cached;
}

export function lessonStage(state, path) {
  const review = state.guided.reviews[path.id];
  // Alte Runden enthalten keine prüfbaren Angaben zu Aufgabe, Sicherheit oder Abstand.
  const checks = review?.retrievals ?? [];
  if (path.id === comparisonTopic) {
    const {proof,reapplied}=comparisonStatus(state);
    if (proof || reapplied) return 4;
  }
  // A generator seed changes numbers, not the method required.
  if (path.id !== comparisonTopic && checks.length >= 2 && checks.at(-1).at - checks[0].at >= day) {
    let firstFam = null;
    for (let i = 0; i < checks.length; i += 1) {
      const v = checks[i].variant;
      const colon = v.indexOf(":");
      const fam = caseFamily(colon >= 0 ? v.slice(0, colon) : v);
      if (firstFam === null) firstFam = fam;
      else if (fam !== firstFam) return 4;
    }
  }
  if (checks.length) return 3;
  if (review?.applied || passedPlacement(state, path.id)) return 2;
  const items = lessonCaseIds(path);
  const observations = state.guided?.observations;
  const records = state.records;
  let anyAttempt = Boolean(state.basicsDone[path.id] || review);
  let firstGuessableFamily = null;
  let checkProduction = null;
  // Ein Auswahltreffer ohne Sicherheitsangabe kann geraten sein. Er zählt erst zu zweit und nur,
  // wo es nichts zum Selbstlösen gibt.
  for (let i = 0; i < items.length; i += 1) {
    const id = items[i];
    if (!anyAttempt && (observations?.[id] || records?.[id]?.attempts)) anyAttempt = true;
    if (!solvedExact(state, id)) continue;
    const guessable = observations?.[id]?.unsaid && !isProductionTask(id, path.id);
    if (!guessable) return 2;
    if (checkProduction === null) checkProduction = hasProduction(path);
    if (!checkProduction) {
      const fam = caseFamily(id);
      if (firstGuessableFamily === null) firstGuessableFamily = fam;
      else if (fam !== firstGuessableFamily) return 2;
    }
  }
  return anyAttempt ? 1 : 0;
}

export function lessonNeedsRefresh(state,path) {
  const lessonReview = state.guided?.reviews?.[path.id];
  if (lessonReview?.refreshAt || (path.id===comparisonTopic && comparisonStatus(state).refresh)) return true;
  const hasProd = hasProduction(path);
  return Object.entries(state.guided?.observations || {}).some(([id,o]) => {
    if (o.pathId !== path.id || !["missed","helped","unsure","guessed"].includes(o.outcome)) return false;
    if (state.guided?.reviews?.[id]?.resolved) return false;
    if (hasProd && !isProductionTask(id, path.id) && lessonReview &&
        (lessonReview.resolved || lessonReview.retrievals?.some(r => r.at > o.at) ||
         (!lessonReview.refreshAt && lessonReview.updatedAt > o.at && lessonReview.rounds > 0))) return false;
    return true;
  });
}
export const stageLabelsFor = path => path.id===comparisonTopic ? [...STAGES.slice(0,4),"Verfahren selbst gewählt"] : STAGES;

const autoEligible = id => canRecommendRichTask(richById.get(id));
const isTransfer = id => richById.get(id)?.learningRole === "transfer";
export function isRecognition(id, pathId) {
  const item = richById.get(id);
  if (item) return item.choiceList || ["mc", "wf-block", "discrimination"].includes(item.type) ||
    (item.type === "cloze" && !isProductionTask(id, pathId));
  return quickById.has(id) ? !isProductionTask(id, pathId) : Boolean(getLearningBlock(pathId, id)?.check?.options);
}

function nextSeed(state, id, now) {
  const prior = state.generatorHistory[id]?.lastSeed;
  const seed = prior == null ? 100 + (Math.floor(now / 10) % 9900) : 100 + ((Math.trunc(prior) - 100 + 47 + 9900) % 9900);
  return Math.max(100, seed);
}

// Generatoren starten auf der Hilfsstufe, die zum Lernstand passt; beim Vertiefen ohne Hilfe.
function exerciseStep(state, pathId, id, now, { hard = false, extra = {} } = {}) {
  if (getLearningStep(pathId, id)?.kind !== "generator") return { id, ...extra };
  // Vor der Klausur zählt der Versuch ohne Hilfe, sobald einer mit Hilfe gelungen ist.
  const ready = (state.generatorHistory[id]?.solvedByLevel ?? []).some(count => count > 0) &&
    daysUntilCourse(state, now)(learningPathById.get(pathId)?.courseId) <= UNAIDED_WINDOW;
  const level = hard || ready ? 3 : recommendFadingLevel(state, getGenerator(id));
  return { id, seed: nextSeed(state, id, now), level, ...extra };
}

const cardsStep = (cards, extra = {}) => ({ id: "karten", cards, ...extra });

function isDueCard(state, id, now) {
  const record = state.flashcards[id];
  return record?.reps > 0 && cardReviewDue(state, cardById.get(id), now);
}

export function dueGuidedCards(state, course, now = Date.now()) {
  const focus = course ? [course] : getFlashcardFocusCourses(state, now);
  const voluntary=voluntaryExamItems(state,now);
  return [...cardById.values()].filter((card) => focus.includes(card.courseId) && !voluntary.has(card.id) && isDueCard(state, card.id, now));
}

export const minutesOf = (pathId, step) => step.cards ? Math.ceil(step.cards.length / 2) : coachDrill(step.coach) ? 2 : getLearningStep(pathId, step.id)?.minutes ?? 0;

// Only offer written exam cases once this learner has already seen the item.
const availableWriting = (state,id) => !protectedCase(id) ||
  state.runs?.some(run => run.results?.some(row => row.id === "rt:"+id));

function topicSteps(state, path, budget, now, deepen, allowFreitext = true) {
  const timeFor = (id) => getLearningStep(path.id, id)?.minutes ?? 0;
  const steps = [];
  let left = budget;
  const candidates = [...new Set([...path.practice, ...path.pool])].filter(id => !protectedCase(id) && autoEligible(id) && !isFreitextId(id));
  const optional = (left) => allowFreitext && budget >= 20
    ? freitextForPath(state, path.id, id => availableWriting(state,id) && timeFor(id) > 0 && timeFor(id) <= left, { enrich: deepen, now }) : null;
  const add = (step) => {
    const cost = timeFor(step.id);
    if ((protectedCase(step.id) && !isFreitextId(step.id)) || !autoEligible(step.id) || !cost || cost > left || steps.some(s => s.id === step.id)) return false;
    steps.push(step);
    left -= cost;
    return true;
  };
  if (deepen) {
    const order = [...new Set([...path.pool, ...path.practice])].filter(id => autoEligible(id) && isReady(state, id) && !isFreitextId(id)).sort((a, b) =>
      Number(solved(state, a)) - Number(solved(state, b)) || Number(isOpenGap(state, b)) - Number(isOpenGap(state, a)) || Number(isTransfer(b)) - Number(isTransfer(a)) || Number(isRecognition(a, path.id)) - Number(isRecognition(b, path.id)));
    for (const id of order) {
      if (add(exerciseStep(state, path.id, id, now, { hard: true })) && steps.length === 1) {
        const free = optional(left);
        if (free) add({ id: free });
      }
      if (steps.length === 4) break;
    }
    return steps;
  }
  if (!hasFinishedLesson(state, path.id) && !add({ id: path.id })) return steps;
  // Was heute schon gelungen ist, kommt nicht noch einmal, solange es eine andere Aufgabe gibt.
  const solvedToday = id => solvedExact(state, id) && berlinTodayIso(state.guided.observations?.[id]?.at ?? 0) === berlinTodayIso(now);
  const possible = candidates.filter(id => !isTransfer(id) && isReady(state, id) && timeFor(id) <= left && getLearningStep(path.id,id)?.kind !== "recall");
  const starters = possible.some(id => !solvedToday(id)) ? possible.filter(id => !solvedToday(id)) : possible;
  // Gleich am ersten Tag selbst rechnen oder buchen, wenn es in die Zeit passt: Erst das zählt als eigener Nachweis.
  // Die Aufgabe für den freiwilligen Kurztest bleibt dafür frei, solange es eine andere gibt.
  const own = starters.filter(id => isProductionTask(id, path.id)).sort((a, b) => timeFor(a) - timeFor(b)), probe = diagnosticItem(state, path, new Set());
  const first = own.find(id => id !== probe) ?? own[0] ?? starters[0];
  if (path.scene && budget >= 20 && !state.explorablesDone[path.scene]?.exploredAt &&
      first && timeFor(path.scene) + timeFor(first) <= left) add({ id: path.scene });
  // Der Freitext füllt nur, was nach einer Minute für die Karten des Themas übrig bleibt.
  const cardsLeft = path.cards.some(id => !state.flashcards[id]?.reps || isDueCard(state, id, now)) ? 1 : 0;
  if (first && add(exerciseStep(state, path.id, first, now))) {
    const free = optional(left - cardsLeft);
    if (free) add({ id: free });
  }
  if (budget >= 35) for (const id of path.practice.filter(id => id !== first && !solvedToday(id)).slice(0, 2)) add(exerciseStep(state, path.id, id, now));
  const cards = path.cards.filter(id => !state.flashcards[id]?.reps || isDueCard(state, id, now)).slice(0, left * 2);
  if (cards.length) steps.push(cardsStep(cards));
  return steps;
}

// Die nächste Klausur bestimmt die Mischung: Lernen → Festigen (≤ 14 Tage) → Prüfen (≤ 7 Tage).
export function examPhase(state, focus, now = Date.now()) {
  const agenda = studyAgenda(state, now).filter(exam => exam.daysLeft !== null && !exam.planningClosed &&
    exam.courses.some(id => focus.includes(id)));
  const next = agenda[0];
  const finalExams = next && next.daysLeft <= 3 ? agenda.filter(exam => exam.daysLeft === next.daysLeft) : [];
  const finalCourses = [...new Set(finalExams.flatMap(exam => exam.courses).filter(id => focus.includes(id)))];
  return { phase: !next || next.daysLeft > 14 ? "lernen" : next.daysLeft <= 7 ? "pruefen" : "festigen",
    exam: next ?? null, finalExams, finalCourses };
}

// Ohne Termin oder nach der Klausur: weit weg.
const NO_EXAM = 120;
export function daysUntilCourse(state, now) {
  const agenda = studyAgenda(state, now);
  return (id) => agenda.find((exam) => exam.courses.includes(id) && exam.daysLeft !== null && !exam.planningClosed)?.daysLeft ?? NO_EXAM;
}

const prerequisitesMet = (state, path) => path.prerequisites.every((id) => hasFinishedLesson(state, id) || !learningPathById.has(id));

// In den letzten beiden Tagen vor einer Klausur beginnt für dieses Fach kein neues Kapitel.
export const FRESH_STOP = 2;
// So viele fällige Wiederholungen gelten als Stau.
const CROWDED = 5;
// Kartenzeit je Tageseinheit ab 20 Minuten (zwei Karten je Minute).
const CARD_MINUTES = 5;
// So viele Minuten vor dem Tagesziel besteht die nächste Einheit nur aus Karten.
const CARD_FINISH = 5;
// Wer zehn Minuten wählt, soll auch bei langsamem Tempo etwa zehn Minuten brauchen. Normale Einheiten
// bleiben gleich groß: Kleinere ließen in der Simulation Lektionen liegen und trieben den Tagesbedarf hoch.
const planCapacity = (budget, pace) => budget < 20 ? Math.round(budget / Math.min(2, Math.max(1, pace.all))) : budget;
export const isOpenLesson = (state, path) => !hasFinishedLesson(state, path.id) && lessonStage(state, path) < 2;
export const lessonMinutes = path => (getLearningStep(path.id, path.id)?.minutes ?? 0) +
  Math.min(8, Math.max(0, ...path.practice.slice(0, 1).map(id => getLearningStep(path.id, id)?.minutes ?? 0)));

// Wie viele Minuten neuer Stoff heute noch anstehen, damit jede offene Lektion vor ihrer
// Klausur drankommt. Ohne diesen Anteil verdrängen Wiederholungen ganze Kapitel.
function freshBacklogToday(state, courses, now) {
  const daysUntil = daysUntilCourse(state, now), today = berlinTodayIso(now);
  let open = 0, pace = 0;
  for (const {id, days} of courses.map(id => ({id, days:daysUntil(id)})).filter(c => c.days > FRESH_STOP).sort((a,b) => a.days-b.days)) {
    open += LEARNING_PATHS.filter(p => p.courseId === id && isOpenLesson(state, p)).reduce((n,p) => n + lessonMinutes(p), 0);
    pace = Math.max(pace, open / (days - FRESH_STOP));
  }
  const done = LEARNING_PATHS.filter(p => courses.includes(p.courseId)).reduce((n,p) => {
    const row = state.basicsDone[p.id], at = row?.completedAt ?? row?.pathFinishedAt;
    return n + (at && !row.skippedViaMastery && berlinTodayIso(at) === today ? lessonMinutes(p) : 0);
  }, 0);
  // Doppeltes Tempo, solange Zeit ist: Die letzten Tage vor jeder Klausur gehören dieser
  // Klausur, und falsche Antworten kosten später Zeit. Darunter blieben in
  // Simulationen einzelne Kapitel aus.
  return pace * 2 - done;
}

// Nächste neue Lektion: Fächer mit dem höchsten offenen Stoffanteil pro Tag kommen
// zuerst. So behalten auch kompakte Fächer ihren Platz.
export function nextNewLesson(state, focus, now = Date.now(), skip = new Set()) {
  // Ist in einem Fach sonst nichts mehr offen, kommen Lektionen dran, zu denen bisher nur Aufgaben gelöst wurden.
  // Auch wer sie später mit Abstand noch einmal löst, hat die Grundlagen und ihre Karten nie gesehen.
  const focusSet = new Set(focus);
  const openSet = new Set();
  const pending = new Set();
  for (let i = 0; i < LEARNING_PATHS.length; i += 1) {
    const path = LEARNING_PATHS[i];
    if (!focusSet.has(path.courseId)) continue;
    if (isOpenLesson(state, path)) {
      openSet.add(path.id);
      pending.add(path.courseId);
    }
  }
  const daysUntil = daysUntilCourse(state, now), learned = id => hasFinishedLesson(state, id);
  let earliestPendingDays = Infinity;
  for (const courseId of pending) {
    const days = daysUntil(courseId);
    if (days > FRESH_STOP && days < earliestPendingDays) earliestPendingDays = days;
  }
  const untouched = path => !hasFinishedLesson(state, path.id) && lessonStage(state, path) >= 2 && !passedShortcut(state, path);
  // Ein ganz offenes Thema geht vor, wenn seine Klausur früher liegt.
  const open = pickNewLesson(focus, daysUntil, path => !skip.has(path.id) && openSet.has(path.id), learned);
  return pickNewLesson(focus, daysUntil, path => !skip.has(path.id) && (pending.has(path.courseId) ? openSet.has(path.id)
    : untouched(path) && (!open || daysUntil(path.courseId) <= earliestPendingDays)), learned) ?? open;
}

// Kurztest vor der Lektion oder Standortcheck bestanden: Diese Einführung ist bewusst übersprungen.
const passedShortcut = (state, path) => passedPlacement(state, path.id) ||
  Object.values(state.guided.sessions).some(run => run.steps.some(step => step.probe && step.done && passedProbe(step, step.path ?? run.id) && (step.path ?? run.id) === path.id));

// Dieselbe Auswahl für heute und für die Vorausschau in lesson-forecast.js.
export function pickNewLesson(focus, daysUntil, isOpen, isLearned) {
  const candidates = focus.map((courseId) => {
    const paths = LEARNING_PATHS.filter((path) => path.courseId === courseId);
    const open = paths.filter(isOpen);
    const next = open.find((path) => path.prerequisites.every((id) => isLearned(id) || !learningPathById.has(id))) ?? open[0];
    const daysLeft = daysUntil(courseId);
    if (!next || !paths.length || daysLeft <= FRESH_STOP) return null;
    return { path: next, open: open.length, pace: (open.length / paths.length) / (daysLeft - FRESH_STOP), daysLeft };
  }).filter(Boolean).sort((a, b) => b.pace - a.pace || a.daysLeft - b.daysLeft);
  // Am Ende der Zeit für neuen Stoff geht dieses Fach vor. Allein nach dem Anteil bekam ein
  // späteres Fach mit mehr offenen Themen den Platz, und das letzte Thema blieb liegen.
  const last = candidates.filter(row => row.daysLeft - FRESH_STOP <= 2).sort((a, b) => a.daysLeft - b.daysLeft)[0];
  return (last ?? candidates[0])?.path ?? null;
}

// Gelesen, aber ohne einen einzigen Versuch und ohne geplante Wiederholung, etwa auf der Fachseite
// oder als „kann ich schon“ übersprungen: Die erste Aufgabe dazu gilt ab dem nächsten Tag als fällig.
function firstTries(state, focus) {
  const planned = new Set(Object.values(state.guided.reviews).map(entry => entry.pathId));
  return LEARNING_PATHS.filter(path => focus.includes(path.courseId) && !planned.has(path.id) && hasFinishedLesson(state, path.id) &&
    lessonStage(state, path) < 2 && ![...path.practice, ...path.pool].some(id => attempted(state, id)))
    .map(path => [path.id, firstTry(state, path)]);
}
function firstTry(state, path) {
  const done = state.basicsDone[path.id], at = done.completedAt ?? done.pathFinishedAt ?? 0;
  return { pathId: path.id, itemId: chooseReviewItem(state, path, []), dueAt: at + day, updatedAt: at, rounds: 0 };
}

function dueReviews(state, focus, now) {
  return [...Object.entries(state.guided.reviews), ...firstTries(state, focus)].filter(([, entry]) => !entry.resolved && entry.dueAt <= now &&
    focus.includes(learningPathById.get(entry.pathId)?.courseId) && getLearningStep(entry.pathId, entry.itemId))
    .sort(([, a], [, b]) => a.dueAt - b.dueAt);
}

// Reihum aus verschiedenen Fächern ziehen, damit sich Themen abwechseln.
function interleave(list, courseOf) {
  const groups = new Map();
  for (const item of list) {
    const key = courseOf(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  const out = [];
  while ([...groups.values()].some((group) => group.length)) {
    for (const group of groups.values()) if (group.length) out.push(group.shift());
  }
  return out;
}

function lastUnitHadFresh(state, now) {
  const last = Object.values(state.guided.sessions).filter(run => run.mode === "tag" && run.startedAt <= now && run.steps.some(s => s.done))
    .sort((a,b) => b.startedAt - a.startedAt)[0];
  return Boolean(last?.steps.some(s => s.fresh));
}

function lastTwoUnitsHadFresh(state, now) {
  const recent = Object.values(state.guided.sessions)
    .filter(run => run.mode === "tag" && run.startedAt <= now && run.steps.some(s => s.done))
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, 2);
  return recent.length === 2 && recent.every(run => run.steps.some(s => s.fresh && s.done));
}

// Enthielt die direkt vorausgehende abgeschlossene Tageseinheit heute kein neues Thema?
function freshPostponed(state, now) {
  const today = berlinTodayIso(now);
  const last = Object.values(state.guided.sessions)
    .filter(run => run.mode === "tag" && run.startedAt <= now && berlinTodayIso(run.startedAt) === today && run.steps.some(s => s.done))
    .sort((a, b) => b.startedAt - a.startedAt)[0];
  return Boolean(last && !last.steps.some(s => s.fresh && s.done));
}

// Nur zu Themen mit eigener Anwendung und höchstens einmal in `every` Tagen.
// Eine Originalaufgabe, Quellenübung oder ein Lernlabor zu einem Thema, das schon sitzt.
// Zuerst, was noch nie dran war; danach wechseln die Fassungen mit eigenen Zahlen.
function dailySource(state, courses, daysUntil, now, every, limit) {
  const since = berlinTodayIso(now - (every - 1) * day);
  const runs = Object.values(state.guided.sessions);
  if (runs.some(run => run.mode === "tag" && run.id.slice(0, 10) >= since && run.steps.some(step => sourceIds.has(step.id)))) return null;
  const last = new Map();
  for (const run of runs) for (const step of run.steps) if (sourceIds.has(step.id)) last.set(step.id, Math.max(last.get(step.id) ?? 0, run.updatedAt));
  for (const event of state.attemptTrail?.events ?? []) {
    const id = /^extra:[\d-]+:([\w-]+)/.exec(event.id)?.[1];
    if (sourceIds.has(id)) last.set(id, Math.max(last.get(id) ?? 0, event.t));
  }
  const ready = new Map(LEARNING_PATHS.filter(path => courses.includes(path.courseId) && daysUntil(path.courseId) > 3 &&
    lessonStage(state, path) >= 2 && !lessonNeedsRefresh(state, path)).map(path => [path.id, path]));
  // Die Fächer wechseln sich ab, sonst käme bis zur ersten Klausur fast nur dieses eine Fach.
  const perCourse = {};
  for (const item of PRAXISFAELLE) if (last.has(item.id)) perCourse[item.courseId] = (perCourse[item.courseId] ?? 0) + 1;
  const item = PRAXISFAELLE.filter(item => !item.manualOnly && ready.has(item.lessonId) && item.minutes <= limit)
    .sort((a, b) => (last.get(a.id) ?? 0) - (last.get(b.id) ?? 0) || (perCourse[a.courseId] ?? 0) - (perCourse[b.courseId] ?? 0) || daysUntil(a.courseId) - daysUntil(b.courseId) || b.minutes - a.minutes)[0];
  if (!item) return null;
  const variants = praxisVarianten(item), variant = last.has(item.id) ? variants[Math.floor(now / day) % variants.length] : variants[0];
  return { id: item.id, path: item.lessonId, ...(variant ? { variant } : {}) };
}

function dailyWriting(state, courses, daysUntil, now, every, limit = Infinity) {
  const since = berlinTodayIso(now - (every - 1) * day);
  if (Object.values(state.guided.sessions).some(run => run.mode === "tag" && run.id.slice(0, 10) >= since &&
    run.steps.some(step => step.done && isFreitextId(step.id)))) return null;
  const paths = LEARNING_PATHS.filter(path => courses.includes(path.courseId) && daysUntil(path.courseId) > 0 && lessonStage(state, path) >= 2)
    .sort((a, b) => daysUntil(a.courseId) - daysUntil(b.courseId));
  return writingForDay(state, paths, (id, path) => availableWriting(state, id) && minutesOf(path, { id }) > 0 && minutesOf(path, { id }) <= limit, now);
}

// Begonnene Themen, die bis zur Klausur noch keinen selbstständigen Treffer an zwei Tagen
// haben. Heute bearbeitete ruhen bis morgen, sonst wäre der zweite Abruf keiner.
const RECALL_WINDOW = 14, UNAIDED_WINDOW = 10;
const independentEvent = event => event.k === "attempt" && event.ok && !event.hint && (event.fading ?? 1) >= 3 && !["guessed", "unsure"].includes(event.sure);
export function secondRecalls(state, courses, now = Date.now()) {
  const daysUntil = daysUntilCourse(state, now), today = berlinTodayIso(now);
  const near = LEARNING_PATHS.filter(path => courses.includes(path.courseId) && daysUntil(path.courseId) > 0 && daysUntil(path.courseId) <= RECALL_WINDOW);
  if (!near.length) return [];
  const solvedOn = new Map(), touched = new Map();
  const note = (path, at, independent) => {
    if (!path || !(at > 0 && at <= now)) return;
    const date = berlinTodayIso(at);
    if (!(touched.get(path) > date)) touched.set(path, date);
    if (independent) (solvedOn.get(path) ?? solvedOn.set(path, new Set()).get(path)).add(date);
  };
  for (const event of state.attemptTrail?.events ?? []) {
    // Eine Karte ist kein Bearbeiten des Themens, sonst fiele nach ihr der zweite Abruf weg.
    if (event.k === "attempt") note(LESSON_INDEX.lessonOf.get(event.item), event.t, independentEvent(event));
  }
  // Der Verlauf behält nur 400 Einträge, und Karten füllen ihn schnell. Diese Nachweise bleiben dauerhaft.
  for (const [id, seen] of Object.entries(state.guided?.observations ?? {})) {
    const path = LESSON_INDEX.lessonOf.get(id) ?? seen.pathId;
    note(path, seen.at, seen.outcome === "independent" && isProductionTask(id, path));
  }
  for (const entry of Object.values(state.guided?.reviews ?? {})) for (const row of entry.retrievals ?? []) note(entry.pathId, row.at, true);
  return near.filter(path => hasProduction(path) && (hasFinishedLesson(state, path.id) || touched.has(path.id)) &&
      touched.get(path.id) !== today && (solvedOn.get(path.id)?.size ?? 0) < 2)
    .map(path => ({ path, days: solvedOn.get(path.id)?.size ?? 0, last: touched.get(path.id) ?? "" }))
    .sort((a, b) => daysUntil(a.path.courseId) - daysUntil(b.path.courseId) || b.days - a.days ||
      skillExamWeight(b.path.skillId) - skillExamWeight(a.path.skillId) || (a.last < b.last ? -1 : 1));
}

const DAY_PLAN = {
  lernen: { reviews: [2, 3, 4], mix: [0, 1, 2], cards: [6, 10, 16], newCards: [3, 5, 8] },
  festigen: { reviews: [3, 4, 6], mix: [1, 2, 3], cards: [8, 12, 18], newCards: [2, 3, 5] },
  pruefen: { reviews: [3, 5, 7], mix: [1, 2, 4], cards: [8, 12, 20], newCards: [1, 2, 3] }
};
const tierOf = new Map([...LESSON_INDEX.lessons.values()].flatMap((lesson) => lesson.practice.map((entry) => [entry.id, entry.tier])));

// Nur offene Eingaben aus dem ersten geeigneten Grundlagenkapitel eines Fachs.
// Kein Ersatz durch Wiedererkennen, wenn es keine geeignete Kurzaufgabe gibt.
const firstChecks = new Map();
for (const path of LEARNING_PATHS) {
  if (path.prerequisites.length || firstChecks.has(path.courseId)) continue;
  const options = [...path.practice, ...path.pool].filter(id => quickById.get(id)?.topic === path.skillId &&
    isProductionTask(id, path.id) && LESSON_INDEX.lessonOf.get(id) === path.id);
  // Zwei zusammenhängende Größen statt bloßer Einzelzahl, sofern verfügbar.
  const id = options.find(id => quickById.get(id).fields.length > 1) ?? options[0];
  if (id) firstChecks.set(path.courseId, { id, path: path.id });
}
// Kontrollierter Fallback auf eigene, kurze Produktionsaufgaben aus RICH_TASKS (≤ 5 Min.),
// falls ein Fach in seinen voraussetzungsfreien Einstiegslektionen keine quick-Produktionsaufgabe besitzt.
for (const path of LEARNING_PATHS) {
  if (path.prerequisites.length || firstChecks.has(path.courseId)) continue;
  const id = [...path.practice, ...path.pool].find(id => {
    const step = getLearningStep(path.id, id);
    return richById.has(id) && !protectedCase(id) && autoEligible(id) && !isTransfer(id) &&
      step && step.minutes <= 5 && isProductionTask(id, path.id) &&
      LESSON_INDEX.lessonOf.get(id) === path.id;
  });
  if (id) firstChecks.set(path.courseId, { id, path: path.id });
}
export const firstCheckForCourse = (courseId) => firstChecks.get(courseId) ?? null;

const attempted = (state, id) => state.guided.observations?.[id] ||
  state.records[id]?.attempts || state.generatorHistory[id]?.attempts || state.workshop?.["baukasten/" + id]?.attempts;

// Wir ergänzen nur den fertigen Plan. Die Wahl einer alten Übung, die
// Fortschrittswertung und der Lernpfad nach der Antwort bleiben unverändert.
function addExamChecks(state, steps, focus, daysUntil, now, budget, voluntary) {
  const nearest = Math.min(...focus.map(daysUntil));
  if (nearest <= 7 || nearest > 42) return;
  const last = Math.max(...focus.map(daysUntil).filter(days => days <= nearest + 7));
  if (last <= nearest) return;
  let spare = budget - steps.reduce((sum, s) => sum + minutesOf(s.path, s), 0);
  const forCourse = (step, course) => learningPathById.get(step.path)?.courseId === course;
  const append = (when, consolidate) => {
    if (spare < (consolidate ? 8 : 4) || steps.length >= 14) return;
    for (const course of focus) {
      if (daysUntil(course) !== when || (consolidate && !steps.some(s => forCourse(s, course)))) continue;
      const check = firstChecks.get(course);
      const covers = (id, path) => !consolidate || isProductionTask(id, path);
      if (!check || voluntary.has(check.id) || state.drafts?.[check.id] || state.richDrafts?.[check.id] || state.guided.reviews[check.id] ||
          state.records[check.id]?.helpUntil > now || hasSeenSolution(state, (richById.has(check.id) ? "rt:" : "task:") + check.id, now) ||
          steps.some(s => s.id === check.id || (forCourse(s, course) && covers(s.id, s.path)))) continue;
      // Nicht die einzige direkte Einstiegsdiagnose eines bereits geplanten Themas verbrauchen.
      if (steps.some(s => s.id === check.path)) continue;
      // Gelesen, Karten wiederholt oder Hilfe angesehen ≠ selbst geantwortet.
      if (LEARNING_PATHS.some(p => p.courseId === course &&
          [...p.practice, ...p.pool].some(id => attempted(state, id) && covers(id, p.id)))) continue;
      if (Object.entries(state.learningGoals ?? {}).some(([id, rows]) => goalById(id)?.courseId === course &&
          Object.values(rows).some(row => row.missed || row.solved))) continue;
      const cost = minutesOf(check.path, check);
      if (cost <= 0 || cost > spare) continue;
      steps.push({ ...check });
      spare -= cost;
      break;
    }
  };
  // Bei zwei Prüfungen direkt nacheinander: das bereits im Plan behandelte
  // zweite Fach zuerst anwenden, wenn bisher nur Wiedererkennen gefragt war
  // und Platz für beide Aufgaben ist. Sonst nur das letzte, unberührte Fach.
  if (nearest <= 14 && last > nearest + 1) append(nearest + 1, true);
  append(last, false);
}

// A due date, a shared multiple-choice item or a failed attempt is not
// evidence that an advanced chapter has been learned. Follow hard edges only.
function missingFoundations(state, pathId, now) {
  const path = learningPathById.get(pathId);
  if (!path?.prerequisites.length) return [];
  const missing = new Set();
  function visit(topic) {
    if (!topic || hasFinishedLesson(state, topic.id) || missing.has(topic.id)) return;
    if (state.guided.reviews[topic.id]?.retrievals?.some(r => r.at <= now) ||
        [...topic.practice, ...topic.pool].some(id => {
          const obs = state.guided.observations?.[id];
          return obs?.pathId === topic.id && obs.at <= now && obs.outcome === "independent" &&
            isProductionTask(id, topic.id);
        })) return;
    for (const id of topic.prerequisites) visit(learningPathById.get(id));
    missing.add(topic.id);
  }
  visit(path);
  return [...missing];
}

// A saved day may already be fuller than today's pace suggests.
const dayCapacity = (state, run) => Math.max(planCapacity(run.budget ?? 20, studyPace(state)),
  run.steps.reduce((sum, step) => sum + minutesOf(step.path, step), 0));

// Applies to ordinary automatic suggestions, including a previously saved
// day. Leave explicit probes, exam warmups and work in progress intact.
function prepareDay(state, run, now, resuming) {
  const steps = [];
  const planned = new Set();
  let minutes = 0, changed = false;
  const budget = dayCapacity(state, run);
  const fits = step => steps.length < 14 && minutes + minutesOf(step.path, step) <= budget;
  function add(step) {
    steps.push(step);
    minutes += minutesOf(step.path, step);
    if (step.path === step.id) planned.add(step.id);
  }
  for (const [index, step] of run.steps.entries()) {
    if (!step.done && !step.coach && !step.probe && !step.triage && (step.review || step.mix || step.fresh)) {
      const needed = missingFoundations(state, step.path, now).filter(id => id !== step.id && !planned.has(id));
      if (needed.length) {
        // Never displace an answer, a partial card round or an explicit shortcut.
        if (resuming) {
          const tail = run.steps.slice(index);
          if (guidedRunHasWork({...run, steps:tail}, state) ||
              tail.some(s => s.reviewDraft || state.drafts?.[s.id] || s.probe)) return run;
        }
        changed = true;
        for (const id of needed) {
          const lesson = step.fresh ? {id, path:id, fresh:true} : {id, path:id};
          if (!fits(lesson)) break;
          add(lesson);
        }
        // Passt die Grundlage heute nicht mehr hinein, entfällt nur diese Aufgabe, nicht der Rest der Einheit.
        if (!needed.every(id => planned.has(id))) continue;
      }
    }
    if (changed && step.id === step.path && planned.has(step.id)) continue;
    if (changed && !fits(step)) continue;
    add(step);
  }
  if (!changed || !steps.length) return run;
  if (resuming && !guidedRunHasWork(run, state)) {
    // Use the same lineage as a budget change so a concurrent answer wins.
    const startedAt = Math.max(now, run.startedAt + 1);
    return {...run, steps, startedAt, updatedAt:startedAt, replannedFrom:run.replannedFrom ?? run.startedAt};
  }
  // Reordering a partially completed run is not learner activity. Keep its
  // timestamp so a newer answer on another device wins during sync.
  return {...run, steps};
}

// Gemischte Tageseinheit: fällige Wiederholungen, gemischte Übung aus gelernten Themen,
// ein neues Thema und Karten (fällige und neue aus gelernten Lektionen).

const allowsLaterFresh = (budget, exam) => budget >= 35 && (exam?.daysLeft ?? 0) >= 2;

function coreReviewExtra(state, row, now) {
  const reviews = state.guided?.reviews ?? {};
  const activeDue = key => {
    const entry = reviews[key];
    return Boolean(entry && !entry.resolved && entry.dueAt <= now);
  };
  const key = [row.id, row.pathId + ":" + row.id, row.pathId].find(activeDue);
  return key ? { mix: true, review: key } : { mix: true, recall: true };
}

function nextReadyContinuation(state, ids) {
  const open = ids.filter(id => isOpenGap(state, id) && Boolean((richById.get(id) ?? getGenerator(id))?.nach));
  if (!open.length) return undefined;
  return open.find(id => id.startsWith("rt-kl-")) ?? ids.find(id => id.startsWith("rt-kl-") && isOpenGap(state, id)) ?? open[0];
}

function pickGenerator(state, pathId, ids, { onlyUnpracticed = false } = {}) {
  const gens = ids.filter(id => getLearningStep(pathId, id)?.kind === "generator");
  if (!gens.length) return undefined;
  const unpracticed = gens.filter(id => !(state.generatorHistory?.[id]?.attempts > 0));
  if (unpracticed.length) return unpracticed[0];
  if (onlyUnpracticed) return undefined;
  return [...gens].sort((a, b) => lastPractice(state, a) - lastPractice(state, b))[0];
}

export function buildDay(state, courseFilter, unit, now, followup, dailyPlan = null) {
  const selected = courseFilter ? [courseFilter] : getActiveFocusCourses(state, now);
  const { phase, exam, finalCourses } = examPhase(state, selected, now);
  const daysUntil = daysUntilCourse(state, now);
  const focus = finalCourses.length ? finalCourses : phase === "pruefen" ? selected.filter(id => daysUntil(id) <= 7) : selected;
  const examFirst = (courseId) => phase !== "lernen" && (finalCourses.length ? finalCourses : exam.courses).includes(courseId) ? 0 : 1;
  const plan = DAY_PLAN[phase];
  const daily = !courseFilter ? (dailyPlan ?? dailyStudyPlan(state, now)) : null;
  // The first unit protects the nearest exam. A further unit may finish
  // the rest of today's plan, including reviews for consecutive exams.
  const allowed = followup ? selected : focus;
  const cardFocus = courseFilter ? [courseFilter] : followup ? selected : getFlashcardFocusCourses(state, now);
  const plannedCards = daily?.cardGoal.exams ? daily.cardGoal.nextIds.filter(id => {
    const course = cardById.get(id)?.courseId;
    return allowed.includes(course) && cardFocus.includes(course);
  }) : null;
  const pace = daily?.pace ?? studyPace(state);
  const slot = unit <= 12 ? 0 : unit < 35 ? 1 : 2;
  // Der letzte Rest des Tagesziels gehört den Karten. Vorher war der Kreis voll, obwohl fast alle offen waren.
  if (followup && unit >= 20 && plannedCards?.length >= 6 && !state.flashcardSprint &&
      daily.dayGoal.spent && !daily.dayGoal.cardLimit && daily.dayGoal.left > 0 && daily.dayGoal.left <= CARD_FINISH) {
    return [cardsStep(plannedCards.slice(0, Math.max(10, Math.min(20, Math.ceil(2 * daily.dayGoal.left / pace.cards)))))];
  }
  // Zuerst Platz für neuen Stoff sichern, dann wiederholen. In den letzten Tagen vor
  // einer Klausur gehört die erste Einheit diesem Fach; nur eine lange Einheit behält
  // Zeit für die Klausuren danach. Sehr kurze Einheiten wechseln zwischen neuem Thema
  // und Wiederholung ab.
  const share = !finalCourses.length || followup ? 0.6 : allowsLaterFresh(unit, exam) ? 0.4 : 0;
  const upcoming = share ? nextNewLesson(state, selected, now) : null;
  let budget = planCapacity(unit, pace);
  const steps = [];
  const used = new Set();
  let time = 0;
  const push = (pathId, step) => {
    const cost = minutesOf(pathId, step);
    if ((!step.review && (protectedCase(step.id) || !autoEligible(step.id))) || !cost || time + cost > budget || steps.length >= 14) return false;
    steps.push({ ...step, path: pathId });
    for (const id of caseIds(step.id)) used.add(id);
    time += cost;
    return true;
  };

  // If a review with its introduction won't fit even in an empty unit,
  // prefer a due exercise that can be finished in the chosen time.
  const fitsReview = ([, entry]) => minutesOf(entry.pathId, {id:entry.itemId}) +
    missingFoundations(state, entry.pathId, now).reduce((sum,id) => sum + minutesOf(id,{id}),0) <= budget;
  // Eine nachgeholte Lektion zählt nicht als offen. Ohne eigenen Platz käme sie nie dran.
  const backlog = !upcoming ? 0 : Math.max(freshBacklogToday(state, selected, now), isOpenLesson(state, upcoming) ? -Infinity : lessonMinutes(upcoming));
  // Stauen sich Wiederholungen, bekommt neuer Stoff in einer mittleren Einheit nur Platz für
  // seine Lektion und Fälliges bis zur Hälfte der Zeit. Lange Einheiten sind davon ausgenommen:
  // Dort fehlten sonst Lektionen. Kurz vor Schluss für neuen Stoff geht dieser vor.
  const dueList = dueReviews(state, allowed, now);
  const crowded = dueList.length >= CROWDED && unit >= 20 && unit < 35 && upcoming && daysUntil(upcoming.courseId) > FRESH_STOP + 4 && backlog < unit * 2;
  let reserve = backlog > 0 ? Math.min(unit, Math.max(lessonMinutes(upcoming), crowded ? 0 : Math.min(backlog, unit * share))) : 0;
  // Bei viel offenem Stoff wechseln kurze Einheiten nicht ab, sonst bleiben ganze Themen liegen.
  const alternateLimit = unit < 20 ? unitMinutes : unit * 4;
  if ((reserve > unit * 0.7 || (unit < 20 && reserve >= unit * 0.7)) && lastUnitHadFresh(state, now) && dueList.length && backlog < alternateLimit) reserve = 0;
  // Mit neuer Lektion bleibt eine kurze Einheit ungekürzt, sonst käme sie bei langsamem Tempo nie dran.
  if (reserve) budget = unit;
  // Einheiten ohne neues Thema halten einen kleinen Teil für die Tageskarten frei. Vorher bekamen
  // Karten nur Reste, und der Kreis war voll, obwohl fast alle Karten offen waren.
  const cardMinutes = unit >= 20 && !reserve && plannedCards?.length ? Math.min(CARD_MINUTES, Math.ceil(plannedCards.length / 2)) : 0;
  const taskBudget = budget - cardMinutes;
  // Fällige Karten gibt es an fast jedem Lerntag; ohne eigenen Platz käme die Klausurform
  // „selbst formulieren“ deshalb nie dran. Ein Fall pro Tag ab der zweiten
  // Einheit oder in einer langen; bei Rückstand mit neuem Stoff seltener, damit kein Kapitel ausfällt.
  // Im Endspurt eines anderen Fachs bleibt der Platz in Folgeeinheiten für Fächer, deren Klausur

  // In den Rechenfächern kommen Fälle erst, wenn dort kein neuer Stoff wartet.
  const mayWrite = id => daysUntil(id) > 3 && (!finalCourses.length || (daysUntil(id) < NO_EXAM && freshBacklogToday(state, [id], now) <= 0)) &&
    (WRITING_COURSES.includes(id) || !upcoming || (unit >= 35 && backlog <= 0));
  const writes = followup ? unit >= 20 || (unit >= shortUnitMinutes && !reserve)
    : !finalCourses.length && (unit >= 35 || (unit >= 20 && !upcoming));
  const writingEvery = unit < 20 && backlog > 0 ? 5 : backlog > budget * share ? (unit >= 35 ? 3 : 5) : 1;
  const pickWriting = limit => dailyWriting(state, selected.filter(mayWrite), daysUntil, now, writingEvery, limit);
  // Originalaufgaben, Quellenübungen und Labore teilen sich diesen Platz: An jedem vierten Tag gehört er ihnen.
  const applies = !finalCourses.length && phase !== "pruefen" && (
    (unit >= 20 && (backlog <= 0 || (followup && backlog <= unit * 2))) ||
    (followup && unit >= shortUnitMinutes && !reserve)
  );
  const pickSource = limit => applies ? dailySource(state, allowed, daysUntil, now, 2, limit) : null;
  // Eine längere Kursaufgabe kommt nur in freie Aufgabenzeit, nie auf den Platz eines neuen Themas oder der Karten.
  const source = Math.floor(now / day) % 4 === 0 ? pickSource(reserve ? Math.min(10, budget) : taskBudget) : null;
  const writing = source ? null : writes ? pickWriting(unit < 20 ? budget : taskBudget) ?? (unit < 20 ? pickWriting(unit) : null) : null;
  const writingMinutes = writing ?? source ? minutesOf((writing ?? source).path, writing ?? source) : 0;
  // Ein Zehn-Minuten-Fall füllt eine kurze Einheit ganz, auch bei langsamem Tempo.
  if (writingMinutes > budget) budget = unit;
  reserve = Math.min(reserve, budget - writingMinutes);
  const reviewLimit = Math.max(0, taskBudget - reserve - writingMinutes);

  const voluntary = voluntaryExamItems(state, now);
  const signals = collectDiagnosticSignals(state, { focus: allowed, now });
  const reviewPriority = ([key, entry]) => {
    const path = learningPathById.get(entry.pathId);
    const score = path ? taskErrorPriority(signals, entry.itemId, path.skillId) : 0;
    return score ? score + Number(reviewLimit > 0 && key !== entry.pathId) : 0;
  };
  const recalls = interleave(secondRecalls(state, allowed, now), ({ path }) => path.courseId);
  const prioritizedDue = dueList.sort((a, b) => reviewPriority(b) - reviewPriority(a));
  // Gelesene Themen ohne eigene Lösung zuerst, nach Klausurnähe. Danach folgt, was schon einmal
  // gelungen ist. Vorher gingen vier von fünf Wiederholungen an gelöste Themen, und andere
  // kamen ungelöst in die Klausur.
  const unsolved = pair => {
    const path = learningPathById.get(pair[1].pathId);
    return hasFinishedLesson(state, path.id) && lessonStage(state, path) < 2 && fitsReview(pair);
  };
  const deferredFresh = unit < 20 && reserve > 0 && freshPostponed(state, now);
  const byCourse = list => interleave(list, ([, entry]) => learningPathById.get(entry.pathId).courseId);
  const byBlockCourse = list => {
    if (list.length <= 1) return list;
    const sorted = [...list].sort((a, b) => daysOf(a) - daysOf(b));
    const blocks = [];
    for (const item of sorted) {
      const d = daysOf(item);
      const last = blocks.at(-1);
      if (!last || d - last.minDays > 3) blocks.push({ minDays: d, items: [item] });
      else last.items.push(item);
    }
    return blocks.flatMap(b => byCourse(b.items));
  };
  const firstTier = prioritizedDue.filter(unsolved).sort(([, a], [, b]) =>
    daysUntil(learningPathById.get(a.pathId).courseId) - daysUntil(learningPathById.get(b.pathId).courseId));
  // Dann der noch fehlende zweite Abruf für die nächste Klausur. Fächer im selben Klausurblock (<= 3 Tage Abstand)
  // wechseln sich ab. Zuletzt, was schon mit Abstand saß: Es nahm vorher fast jeden zweiten Platz.
  const rest = prioritizedDue.filter(pair => !firstTier.includes(pair));
  const daysOf = ([, entry]) => daysUntil(learningPathById.get(entry.pathId).courseId);
  const second = rest.filter(([, entry]) => lessonStage(state, learningPathById.get(entry.pathId)) === 2);
  const fitFirst = list => list.sort((a, b) => Number(fitsReview(b)) - Number(fitsReview(a)));
  const reviews = [...byCourse(firstTier), ...fitFirst(byBlockCourse(second)),
    ...fitFirst(byCourse(rest.filter(pair => !second.includes(pair))))];
  const dailyCoach = pickDailyCoachDrill(state, signals, { focus: allowed, voluntary, missingFoundations, now });
  const coachReserve = dailyCoach && reviewLimit >= 2 ? 2 : 0;
  const reviewBudget = (crowded ? Math.max(reviewLimit, Math.min(budget / 2, taskBudget - writingMinutes)) : reviewLimit) - coachReserve;
  // Nach einer 10-Minuten-Lektion ohne passende Einstiegsübung bekommt eine kompakte erste
  // Produktionsaufgabe dieses Themas in nachfolgenden Einheiten Vorrang im Wiederholungsbudget.
  if (unit < 20 && reviewBudget > 0) {
    const duePaths = new Set(dueList.map(([, entry]) => entry.pathId));
    const todayIso = berlinTodayIso(now);
    const unapplied = LEARNING_PATHS.filter(path => {
      if (!allowed.includes(path.courseId) || !hasFinishedLesson(state, path.id) || lessonStage(state, path) >= 2 ||
          duePaths.has(path.id) || state.guided.reviews[path.id]?.rounds > 0) return false;
      const done = state.basicsDone[path.id];
      const finishedAt = done?.completedAt ?? done?.pathFinishedAt ?? 0;
      return finishedAt > 0 && berlinTodayIso(finishedAt) === todayIso &&
        ![...path.practice, ...path.pool].some(id => attempted(state, id));
    }).sort((a, b) => daysUntil(a.courseId) - daysUntil(b.courseId));
    for (const path of unapplied) {
      if (steps.length >= plan.reviews[slot]) break;
      const own = [...path.practice, ...path.pool].filter(id => isProductionTask(id, path.id) && !protectedCase(id) &&
        autoEligible(id) && isReady(state, id) && !isFreitextId(id) && !used.has(id) && minutesOf(path.id, { id }) <= reviewBudget - time)
        .sort((a, b) => Number(isTransfer(a)) - Number(isTransfer(b)) || minutesOf(path.id, { id: a }) - minutesOf(path.id, { id: b }));
      const pick = own[0];
      if (pick) push(path.id, exerciseStep(state, path.id, pick, now, { extra: { mix: true } }));
    }
  }
  const freshMinCost = unit < 20 && reserve > 0 && upcoming && !lastTwoUnitsHadFresh(state, now)
    ? minutesOf(upcoming.id, { id: upcoming.id }) : 0;
  const protectShortFresh = freshMinCost > 0 && freshMinCost <= unit;
  for (const [key, entry] of reviews) {
    if (steps.length >= plan.reviews[slot]) break;
    const cost = minutesOf(entry.pathId, { id: entry.itemId });
    // Mindestens eine fällige Aufgabe bleibt im Plan, außer sie würde das neue Thema zum zweiten Mal verschieben
    // oder in einer Kurzrunde einen reservierten Fall bzw. reservierten Neustoff verdrängen.
    const wouldDisplaceFresh = protectShortFresh && time + cost + freshMinCost > budget &&
      !missingFoundations(state, entry.pathId, now).length;
    if (used.has(entry.itemId) || ((steps.length || deferredFresh || wouldDisplaceFresh || (unit < 20 && writingMinutes > 0)) && time + cost > reviewBudget)) continue;
    push(entry.pathId, exerciseStep(state, entry.pathId, entry.itemId, now, { extra: { review: key } }));
  }

  // Höchstens ein 2-Minuten-Coach pro Tageseinheit bei wiederkehrendem Fehlercode
  // mit passender Aufgabe, innerhalb des Wiederholungsbudgets und ohne fehlende Grundlagen.
  if (dailyCoach && !steps.some(s => s.coach) && steps.length < 14 && time + 2 <= reviewLimit) {
    const coachStep = { id: dailyCoach.taskId, path: dailyCoach.pathId, coach: dailyCoach.drillId, coachPhase: 0 };
    const matchIndex = steps.findIndex(s => s.review && s.id === dailyCoach.taskId);
    if (matchIndex >= 0) steps.splice(matchIndex, 0, coachStep);
    else steps.push(coachStep);
    time += 2;
  }

  // Danach ein zweiter Abruf für Themen, die sonst bis zur Klausur keinen bekämen.
  // Neuer Stoff geht vor: Solange eine Lektion offen ist, kommt in der ersten Einheit höchstens einer dazu;
  // in Folgeeinheiten (followup) dürfen mehrere Zweit-Abrufe den freien Wiederholungsplatz nutzen.
  const extra = recalls.length && nextNewLesson(state, selected, now) && !followup ? 1 : plan.reviews[slot];
  let added = 0;
  for (const { path, days } of recalls) {
    if (added >= extra) break;
    // Bei Rückstand nur echte Zweitabrufe innerhalb von RECALL_WINDOW, wenn das Fach selbst keinen offenen Neustoff hat.
    if (backlog > 0 && (days !== 1 || daysUntil(path.courseId) > RECALL_WINDOW ||
        freshBacklogToday(state, [path.courseId], now) > 0)) continue;
    if (steps.some(step => step.path === path.id)) continue;
    const allIds = [...path.practice, ...path.pool];
    const fits = allIds.filter(id => isProductionTask(id, path.id) && !protectedCase(id) && autoEligible(id) &&
      isReady(state, id) && !used.has(id) && minutesOf(path.id, { id }) <= reviewLimit - time);
    // Wer das Thema schon einmal selbst gelöst hat, wendet es jetzt auf einen neuen Fall an.
    const pick = nextReadyContinuation(state, fits)
      ?? (days ? fits.find(id => isTransfer(id) && !attempted(state, id)) : null)
      ?? nextGap(state, fits)
      ?? (days ? nextBlockedGapPredecessor(state, allIds, fits) : null)
      ?? pickGenerator(state, path.id, fits, { onlyUnpracticed: true })
      ?? fits.find(id => !attempted(state, id))
      ?? pickGenerator(state, path.id, fits)
      ?? fits.sort((a, b) => lastPractice(state, a) - lastPractice(state, b))[0];
    if (pick && push(path.id, exerciseStep(state, path.id, pick, now, { hard: true, extra: { mix: true, recall: true } }))) added++;
  }

  // Ungenutzten Wiederholungsplatz der ersten Einheit bei finalCourses für angrenzende Block-Klausuren (<= 3 Tage Abstand) öffnen,
  // sobald die finalCourses selbst keine offenen Lektionen mehr haben.
  const finalCoursesCovered = finalCourses.length > 0 &&
    !LEARNING_PATHS.some(p => finalCourses.includes(p.courseId) && isOpenLesson(state, p));
  if (!followup && finalCoursesCovered && reviewLimit - time >= 2) {
    const adjacentCourses = selected.filter(id => !finalCourses.includes(id) && daysUntil(id) > 0 && daysUntil(id) <= (exam?.daysLeft ?? 0) + 3);
    if (adjacentCourses.length) {
      const adjDue = byBlockCourse(dueReviews(state, adjacentCourses, now));
      for (const [key, entry] of adjDue) {
        if (steps.length >= plan.reviews[slot]) break;
        if (used.has(entry.itemId) || time + minutesOf(entry.pathId, { id: entry.itemId }) > reviewLimit) continue;
        push(entry.pathId, exerciseStep(state, entry.pathId, entry.itemId, now, { extra: { review: key } }));
      }
      const adjRecalls = interleave(secondRecalls(state, adjacentCourses, now), ({ path }) => path.courseId);
      for (const { path, days } of adjRecalls) {
        if (added >= extra || reviewLimit - time < 2) break;
        if (backlog > 0 && (days !== 1 || freshBacklogToday(state, [path.courseId], now) > 0)) continue;
        if (steps.some(step => step.path === path.id)) continue;
        const allIds = [...path.practice, ...path.pool];
        const fits = allIds.filter(id => isProductionTask(id, path.id) && !protectedCase(id) && autoEligible(id) &&
          isReady(state, id) && !used.has(id) && minutesOf(path.id, { id }) <= reviewLimit - time);
        const pick = nextReadyContinuation(state, fits)
          ?? (days ? fits.find(id => isTransfer(id) && !attempted(state, id)) : null)
          ?? nextGap(state, fits)
          ?? (days ? nextBlockedGapPredecessor(state, allIds, fits) : null)
          ?? pickGenerator(state, path.id, fits, { onlyUnpracticed: true })
          ?? fits.find(id => !attempted(state, id))
          ?? pickGenerator(state, path.id, fits)
          ?? fits.sort((a, b) => lastPractice(state, a) - lastPractice(state, b))[0];
        if (pick && push(path.id, exerciseStep(state, path.id, pick, now, { hard: true, extra: { mix: true, recall: true } }))) added++;
      }
    }
  }

  if (writing) push(writing.path, { id: writing.id });

  // Sonst kommt höchstens jeden zweiten Tag eine echte Kursaufgabe in den freien Rest.
  const practice = source ?? pickSource(reviewLimit - time);
  if (practice) push(practice.path, practice);

  // Außer einer fälligen Wiederholung kommt heute keine schon bearbeitete Aufgabe noch einmal.
  const today = berlinTodayIso(now);
  for (const [id, o] of Object.entries(state.guided.observations ?? {})) if (o.at <= now && berlinTodayIso(o.at) === today) used.add(id);

  // Use the same remaining work as the two overview pages. Keep an existing
  // repair queue, exam warmups and explicitly chosen subject practice intact.
  const needsMix = daily && !daily.spent && Object.values(state.guided.observations ?? {}).some(o =>
    o.outcome === "independent" && focus.includes(learningPathById.get(o.pathId)?.courseId) &&
    o.at <= now && now-o.at <= 2*day);
  const warmup = !followup && !daily?.spent && (needsMix || daily?.due || phase === "pruefen");
  if (daily?.coreMinutes && !steps.length && !warmup) {
    const rows = daily.coreTodayRows.filter(row => row.kind !== "cards" && allowed.includes(row.courseId));
    const reserve = plannedCards?.length && !(unit < 20 && rows[0]?.kind === "learn") ? Math.min(5, Math.ceil(plannedCards.length/2), Math.floor(budget/3)) : 0;
    for (const row of rows) {
      if (time && time + row.minutes > budget - reserve) break;
      const step = row.kind === "learn" ? { id:row.pathId, fresh:true }
        : exerciseStep(state,row.pathId,row.id,now,{ hard:true, extra:row.kind==="review" ? coreReviewExtra(state, row, now) : {fresh:true} });
      if (used.has(step.id) || !push(row.pathId,step)) break;
    }
    // Only attach new cards behind the introduction that teaches them.
    const starter = steps.filter(s => s.id === s.path).flatMap(s => learningPathById.get(s.path).cards);
    const optional = voluntaryExamItems(state,now);
    const ids = [...new Set([...(plannedCards ?? []), ...starter.filter(id =>
      !state.flashcards[id]?.reps && !optional.has(id) && cardFocus.includes(cardById.get(id)?.courseId))])]
      .slice(0, Math.min(10, (budget-time)*2));
    if (ids?.length && !state.flashcardSprint && steps.length<14) steps.push(cardsStep(ids));
    if (steps.length) {
      if (unit >= 20 && !daily.due && rows.length) addExamChecks(state,steps,focus,daysUntil,now,budget,voluntaryExamItems(state,now));
      return steps;
    }
  }

  // Three-day endgame: keep due repairs first; fill the first free station with a
  // compact course-format exercise rather than using production-only eligibility.
  if (finalCourses.length) {
    const resolve = id => {
      const t=richById.get(id), path=LESSON_INDEX.lessonOf.get(id);
      return t && learningPathById.get(path)?.courseId===t.courseId ? {type:t.type,path,course:t.courseId} : null;
    };
    const slots=Math.min(Math.floor((taskBudget-time-reserve)/5), finalCourses.length===1 && unit < 20 ? 1 : finalCourses.length===1 ? 2 : finalCourses.length);
    for(const pick of examWarmups(state, finalCourses, slots, resolve, used)) {
      push(pick.path,{id:pick.id,triage:true,examFormat:true});
    }
  }

  // Gemischt üben: gelernte Themen, die am längsten nicht dran waren und noch nicht gefestigt sind.
  const learned = LEARNING_PATHS.filter((path) => allowed.includes(path.courseId) && (hasFinishedLesson(state, path.id) || lessonStage(state, path) >= 2))
    .map((path) => ({ path, examGap: path.pool.some(id => id.startsWith("rt-kl-") && isOpenGap(state, id) && isReady(state, id)), errorScore: skillErrorPriority(signals, path.skillId), stage: lessonStage(state, path), last: Math.max(0, ...[...path.practice, ...path.pool].map((id) => lastPractice(state, id))) }))
    .filter(({ path }) => !steps.some((step) => step.path === path.id && !step.coach))
    .sort((a, b) => a.stage - b.stage || b.errorScore - a.errorScore || Number(b.examGap) - Number(a.examGap) || Math.floor(a.last / day) - Math.floor(b.last / day) ||
      skillExamWeight(b.path.skillId) - skillExamWeight(a.path.skillId));
  // Vor einer Klausur kommt deren Fach zuerst dran.
  const mixPaths = interleave(learned, ({ path }) => path.courseId)
    .sort((a, b) => examFirst(a.path.courseId) - examFirst(b.path.courseId)).slice(0, plan.mix[slot]);
  const produced = path => !hasProduction(path) || [...path.practice, ...path.pool].some(id => isProductionTask(id, path.id) && solved(state, id));
  for (const { path, stage } of mixPaths) {
    // Ab „geübt“ und vor der Klausur: Tabellen, Fälle und Fehlersuche statt Wiedererkennen.
    const harder = phase !== "lernen" || stage >= 2;
    const pool = harder ? [...path.pool, ...path.practice].sort((a, b) => (tierOf.get(b) ?? 1) - (tierOf.get(a) ?? 1))
      : [...path.practice, ...path.pool];
    const fits = pool.filter(id => !protectedCase(id) && autoEligible(id) && isReady(state, id) && !isFreitextId(id) && minutesOf(path.id, {id}) <= reviewLimit - time);
    const errorTasks = signals.errorTaskIdsBySkill.get(path.skillId);
    const availableMix = fits.filter(id => !used.has(id));
    const mixGapPool = availableMix.filter(id => produced(path) || isProductionTask(id, path.id));
    const pick = (errorTasks ? availableMix.find(id => errorTasks.has(id) && isProductionTask(id, path.id)) : null)
      ?? nextReadyContinuation(state, mixGapPool)
      ?? nextGap(state, mixGapPool)
      ?? (produced(path) ? nextBlockedGapPredecessor(state, pool, availableMix) : null)
      ?? pickGenerator(state, path.id, availableMix, { onlyUnpracticed: true })
      ?? (finalCourses.length ? availableMix.find(id => !solved(state,id) && isProductionTask(id,path.id)) : null)
      ?? availableMix.find((id) => !solved(state, id) && !isRecognition(id,path.id))
      ?? pickGenerator(state, path.id, availableMix)
      ?? availableMix[0];
    if (pick) {
      push(path.id, exerciseStep(state, path.id, pick, now, { hard: stage >= 2, extra: { mix: true } }));
    }
  }

  // Am Klausurvorabend (daysLeft === 1): offene priorisierte Kernlektionen (coreTodayRows)
  // auch in Folgeeinheiten vor triage-Stichproben laden (nach Klausurgewicht sortiert).
  const isExamEve = finalCourses.length > 0 && exam?.daysLeft === 1;
  if (isExamEve && followup && daily?.coreTodayRows?.length) {
    const coreRows = daily.coreTodayRows.filter(row => row.kind !== "cards" && allowed.includes(row.courseId) &&
      (row.kind === "learn" ? !hasFinishedLesson(state, row.pathId) : !used.has(row.id)));
    for (const row of coreRows) {
      if (time + row.minutes > taskBudget - reserve) continue;
      const step = row.kind === "learn" ? { id: row.pathId, fresh: true }
        : exerciseStep(state, row.pathId, row.id, now, { hard: true, extra: row.kind === "review" ? coreReviewExtra(state, row, now) : { fresh: true } });
      if (used.has(step.id)) continue;
      push(row.pathId, step);
    }
  }

  // Kurz vor der Prüfung kurze Anwendungen aus verschiedenen Themen des dringenden Fachs,
  // auch wenn noch kein Lernstand vorliegt. Sie füllen das Zeitbudget, statt nach einer Probe zu enden.
  let fresh = null;
  if (phase === "pruefen") {
    const candidates = LEARNING_PATHS.filter(p => focus.includes(p.courseId) && !steps.some(s => s.path === p.id))
      .sort((a,b) => Number(!prerequisitesMet(state,a)) - Number(!prerequisitesMet(state,b)) ||
        lessonStage(state,a) - lessonStage(state,b) || skillExamWeight(b.skillId) - skillExamWeight(a.skillId));
    let probes = plan.reviews[slot];
    const reserveCardMinute = Math.max(reserve, plannedCards?.length ? 1 : 0, budget - taskBudget);
    for (const path of (finalCourses.length ? interleave(candidates, p => p.courseId) : candidates)) {
      if (!probes || budget - time - reserveCardMinute < 2) break;
      const probe = diagnosticItem(state, path, used, Math.min(5, budget - time - reserveCardMinute));
      if (probe && push(path.id, exerciseStep(state, path.id, probe, now, { hard: Boolean(finalCourses.length), extra: { triage: true } }))) probes--;
    }
  }
  if (phase !== "pruefen" || reserve) {
    fresh = upcoming;
    const hasDueCards = dueGuidedCards(state, courseFilter, now).some(card => allowed.includes(card.courseId));
    const begun = new Set();
    let left = backlog;
    // Eine lange Einheit nimmt mehrere neue Themen auf, solange das Tagespensum offen ist.
    for (let topic = fresh; topic; topic = unit >= 35 && left > 0 ? nextNewLesson(state, selected, now, begun) : null) {
      // Stehen noch weitere Themen an, bekommt jedes nur Einführung und erste Aufgabe.
      const room = left > lessonMinutes(topic) ? Math.min(19, budget - time) : taskBudget - time;
      const added = topicSteps(state, topic, room, now, false, !hasDueCards && !writing).filter(s => !s.cards)
        .filter(step => push(topic.id, { ...step, fresh: true }));
      begun.add(topic.id);
      left -= lessonMinutes(topic);
      if (!added.length) break;
    }
  }

  // Karten: fällige zuerst, dann neue aus gelernten Lektionen und dem neuen Thema.
  const pool = dueGuidedCards(state, courseFilter, now).filter(c => allowed.includes(c.courseId));
  const due = getFlashcardQueue(state, pool, { courseId: courseFilter, mode: "wiederholen", limit: plan.cards[slot], now }).map((card) => card.id);
  const triaged = [...new Set(steps.filter(s => s.triage).map(s => s.path))].map(id => learningPathById.get(id));
  const introduce = [...learned.map(({ path }) => path), ...(fresh && steps.some(s => s.fresh) ? [fresh] : []), ...triaged]
    .flatMap((path) => path.allCards).filter(id=>!voluntary.has(id)).filter(id => cardFocus.includes(cardById.get(id)?.courseId)).filter((id) => !state.flashcards[id]?.reps && !due.includes(id))
    .slice(0, Math.min(plan.newCards[slot], plan.cards[slot] - due.length));
  const ready = readyCards(state, steps.some(s => s.triage) && !learned.length ? [] : steps.filter(s => s.id === s.path).map(s => s.path));
  const choices = [...new Set([...(plannedCards ?? due), ...introduce.filter(ready)])];
  const take = plannedCards ? Math.min(20, Math.max(due.length, plan.newCards[slot], cardMinutes * 2)) : choices.length;
  const cards = choices.slice(0, Math.min(take, Math.max(0, 2 * (budget - time))));
  if (cards.length) steps.push(cardsStep(cards));
  if (unit >= 20 && phase !== "pruefen" && due.length === 0 && steps.length < 14 &&
      !steps.some(step => isFreitextId(step.id))) {
    const spare = budget - time - (cards.length ? minutesOf(null, cardsStep(cards)) : 0);
    for (const [index, step] of steps.entries()) {
      if (!step.mix) continue;
      const free = freitextForPath(state, step.path, id => {
        const cost = minutesOf(step.path, { id });
        return availableWriting(state,id) && cost > 0 && cost <= spare;
      }, { now });
      if (free) { steps.splice(index + 1, 0, { id: free, path: step.path }); break; }
    }
  }

  if (!courseFilter && unit >= 20 && !due.length && steps.length && steps.length < 14) {
    addExamChecks(state, steps, focus, daysUntil, now, budget, voluntary);
  }
  return steps.slice(0, 14);
}

function buildRun(state, mode, id, budget, now, deepen, dailyPlan = null) {
  let steps = [];
  let plan = dailyPlan;
  if (mode === "pfad") {
    const path = learningPathById.get(id);
    if (!path?.practice.length) return null;
    steps = topicSteps(state, path, budget, now, deepen);
  } else if (mode === "wiederholen") {
    const review = state.guided.reviews[id];
    if (!review || review.resolved || review.dueAt > now || !getLearningStep(review.pathId, review.itemId)) return null;
    steps = [exerciseStep(state, review.pathId, review.itemId, now)];
  } else if (mode === "karten") {
    if (id !== "alle" && !courseIds.has(id)) return null;
    const pool = dueGuidedCards(state, id === "alle" ? "" : id, now);
    const cards = getFlashcardQueue(state, pool, { courseId: id === "alle" ? "" : id, mode: "wiederholen", limit: 12, now });
    if (cards.length) steps = [cardsStep(cards.map((card) => card.id))];
  } else if (mode === "tag") {
    const course = dayCourse(id);
    if (course === null) return null;
    const {exam} = examPhase(state, course ? [course] : getActiveFocusCourses(state, now), now);
    const deadline = exam?.daysLeft === 0 && examStudyDeadline(exam.appointment);
    if (deadline) budget = Math.min(budget, Math.floor((deadline-now)/60000));
    if (budget < 1) return null;
    if (!course && !plan) plan = dailyStudyPlan(state, now);
    steps = buildDay(state, course, budget, now, isFollowup(id, now), plan);
  }
  if (!steps.length) return null;
  const goal = mode === "tag" ? (plan ?? dailyStudyPlan(state, now)).dayGoal : null;
  return { mode, id, startedAt: now, updatedAt: now, budget, ...(goal?.minutes ? { goal: goal.minutes, goalBasis: goal.basis } : {}), steps };
}

export const dayId = (course = "", now = Date.now()) => berlinTodayIso(now) + (course ? "-" + course : "");
export function isFollowup(id, now = Date.now()) {
  const course = dayCourse(id);
  return course !== null && id.startsWith(dayId(course, now) + "-b");
}
function dayCourse(id) {
  const match = /^(\d{4}-\d{2}-\d{2})(?:-([a-z]+))?(?:-b([2-9]|[1-9]\d))?$/.exec(id);
  if (!match) return null;
  return match[2] && courseIds.has(match[2]) ? match[2] : match[2] ? null : "";
}

export function followingDayBlock(state, id, now = Date.now()) {
  const course = dayCourse(id);
  if (course === null) return null;
  const today = dayId(course, now);
  const runs=Object.values(state.guided?.sessions || {}).filter(r=>r.mode==="tag" && dayCourse(r.id)===course && r.id.slice(0,10)===today.slice(0,10));
  const open=runs.filter(r=>remainingIndex(r)>=0).sort((a,b)=>b.updatedAt-a.updatedAt)[0];
  if (open) return open.id;
  const numbered=runs.map(r=>Number(/-b(\d+)$/.exec(r.id)?.[1] || 1));
  const next=1+Math.max(0,...numbered);
  return next>99 ? null : today+(next===1?"":"-b"+next);
}

// A saved rating belongs to an exact block, not just a set of courses. Old
// versions without origin are identifiable only if that active block is unique.
function ownsPartialCardRound(state, run, step, index) {
  const saved = state.flashcardSprint;
  if (index !== remainingIndex(run) || saved?.mode !== "tagesplan" ||
      !(saved.index > 0 && saved.index < step.cards.length) ||
      !Array.isArray(saved.queueIds) || saved.queueIds.length !== step.cards.length ||
      !saved.queueIds.every((id,i) => id === step.cards[i]) ||
      saved.blockId !== "kartenblock:" + step.cards.join(",")) return false;
  const origin = saved.origin;
  if (origin) return origin.key === guidedKey(run.mode, run.id) && origin.startedAt === run.startedAt && origin.index === index;
  return !Object.values(state.guided.sessions).some(other => other !== run &&
    other.steps[remainingIndex(other)]?.cards?.join(",") === step.cards.join(","));
}

// The exam filter applies to future cards, not to an answer the learner has
// already given. Keep route identity and step indices stable for partial rounds.
function reconcileCardFocus(state, run, eligible, cardFocus, now, freshEligible = eligible, reviewEligible = eligible) {
  if (run.steps.some(step => !step.done && !step.cards &&
      !(step.fresh ? freshEligible : (step.review || step.recall) ? reviewEligible : eligible).includes(learningPathById.get(step.path)?.courseId))) return null;
  let changed = false;
  const steps = run.steps.map((step,index) => {
    if (!step.cards || step.done || typeof step.correct === "boolean" || ownsPartialCardRound(state, run, step, index)) return step;
    const ready = readyCards(state, run.steps.slice(0,index).filter(s=>s.id===s.path && !s.skipped).map(s=>s.id));
    const cards = step.cards.filter(id => {
      if (run.mode === "tag" && !state.flashcards[id]?.reps && !ready(id)) return false;
      const course = cardById.get(id)?.courseId;
      if (!eligible.includes(course) || !cardFocus.includes(course)) return false;
      const at = state.flashcards[id]?.lastReview;
      // A learner can finish planned cards independently in the Cards tab.
      return run.mode !== "tag" || dayCourse(run.id) || !at || at < run.startedAt || at > now ||
        berlinTodayIso(at) !== berlinTodayIso(now);
    });
    if (cards.length === step.cards.length) return step;
    changed = true;
    // A discarded, wholly out-of-focus block has no grade or FSRS event.
    return cards.length ? {...step, cards} : {...step, done:true, skipped:true};
  });
  // An untouched all-card run should still yield a useful new queue if one exists.
  if (changed && steps.every(s => s.done) && !run.steps.some(s => s.done || typeof s.correct === "boolean")) return null;
  return changed ? {...run, steps, updatedAt:Math.max(now,run.updatedAt)} : run;
}

// Crossing the exam clock must not silently overwrite evidence in a partially
// answered run. An explicit focus change still governs newly assembled steps.
function crossedExamDuringWork(state, run, now) {
  if (!run.steps.some((step,i) => step.done || typeof step.correct === "boolean" ||
    (step.cards && ownsPartialCardRound(state,run,step,i)))) return false;
  const before = getExamAgenda(state,run.startedAt), after = getExamAgenda(state,now);
  return before.some(exam => exam.appointment && !exam.planningClosed &&
    after.find(e => e.id === exam.id)?.planningClosed && run.steps.some(s =>
      exam.courses.includes(learningPathById.get(s.path)?.courseId) ||
      s.cards?.some(id => exam.courses.includes(frozenCard(id)?.courseId)))) &&
    (!Array.isArray(state.focusCourses) || run.steps.every(s => s.done || (s.cards
      ? s.cards.every(id => state.focusCourses.includes(frozenCard(id)?.courseId))
      : state.focusCourses.includes(learningPathById.get(s.path)?.courseId))));
}

// Am Folgetag geht eine kürzlich begonnene Einheit nicht verloren.
// Ein Fachfilter setzt nie ein fremdes Fach fort.
export function resumeDayId(state, course = "", now = Date.now()) {
  const today = dayId(course, now);
  const sameDay=Object.values(state.guided.sessions).filter(run=>run.mode==="tag" && dayCourse(run.id)===course && run.id.slice(0,10)===today.slice(0,10))
    .sort((a,b)=>Number(remainingIndex(b)>=0)-Number(remainingIndex(a)>=0) || b.updatedAt-a.updatedAt ||
      Number(/-b(\d+)$/.exec(b.id)?.[1] || 1)-Number(/-b(\d+)$/.exec(a.id)?.[1] || 1));
  if (sameDay.length) return sameDay[0].id;
  const selected = course ? [course] : getActiveFocusCourses(state, now);
  const { finalCourses, exam } = examPhase(state, selected, now);
  const daysUntil = daysUntilCourse(state, now);
  const eligible = finalCourses.length ? finalCourses : selected;
  const reviewEligible = finalCourses.length && !LEARNING_PATHS.some(p => finalCourses.includes(p.courseId) && isOpenLesson(state, p))
    ? [...new Set([...finalCourses, ...selected.filter(id => daysUntil(id) > 0 && daysUntil(id) <= (exam?.daysLeft ?? 0) + 3)])]
    : eligible;
  const cardFocus = course ? [course] : getFlashcardFocusCourses(state, now);
  const recent = Object.values(state.guided.sessions).filter(run => run.mode === "tag" && dayCourse(run.id) === course &&
    run.id.slice(0,10) < today.slice(0,10) && remainingIndex(run) >= 0 && !isStale(run, now) &&
    (crossedExamDuringWork(state,run,now) || reconcileCardFocus(state, run, eligible, cardFocus, now,
      finalCourses.length && allowsLaterFresh(run.budget, exam) ? selected : eligible, reviewEligible))).sort((a,b) => b.updatedAt - a.updatedAt);
  return recent[0]?.id ?? today;
}

const pathOfRun = (state, run, step) => learningPathById.get(
  step?.path ?? (run.mode === "pfad" ? run.id : run.mode === "wiederholen" ? state.guided.reviews[run.id]?.pathId : null));

export function getGuidedContext(state, mode, id, { budget = unitMinutes, now = Date.now(), restart = false, deepen = false, resize = false, dailyPlan = null } = {}) {
  const key = guidedKey(mode, id);
  const old = Object.hasOwn(state.guided.sessions, key) ? state.guided.sessions[key] : null;
  const dueAgain = mode === "wiederholen" && old && remainingIndex(old) === -1
    && state.guided.reviews[id]?.updatedAt >= old.startedAt && state.guided.reviews[id]?.dueAt <= now;
  let resumable = old;
  if (old && mode === "tag") {
    const manual = dayCourse(id);
    const selected = manual ? [manual] : getActiveFocusCourses(state, now);
    const { finalCourses, exam } = examPhase(state, selected, now);
    const daysUntil = daysUntilCourse(state, now);
    const eligible = finalCourses.length && !isFollowup(id, now) ? finalCourses : selected;
    const reviewEligible = finalCourses.length && !isFollowup(id, now) && !LEARNING_PATHS.some(p => finalCourses.includes(p.courseId) && isOpenLesson(state, p))
      ? [...new Set([...finalCourses, ...selected.filter(id => daysUntil(id) > 0 && daysUntil(id) <= (exam?.daysLeft ?? 0) + 3)])]
      : eligible;
    const freshEligible = finalCourses.length && !isFollowup(id, now) && allowsLaterFresh(old.budget, exam) ? selected : eligible;
    const cardFocus = manual || isFollowup(id, now) ? selected : getFlashcardFocusCourses(state, now);
    resumable = crossedExamDuringWork(state, old, now) ? old : reconcileCardFocus(state, old, eligible, cardFocus, now, freshEligible, reviewEligible);
    const deadline = exam?.daysLeft === 0 && examStudyDeadline(exam.appointment);
    if (deadline && resumable && !guidedRunHasWork(old,state) &&
        resumable.steps.reduce((n,s)=>n+(s.done ? 0 : minutesOf(s.path,s)),0) > (deadline-now)/60000) resumable = null;
  } else if (old && mode === "karten" && id === "alle") {
    const focus = getFlashcardFocusCourses(state, now);
    resumable = reconcileCardFocus(state, old, focus, focus, now);
  }
  const canResume = !restart && !dueAgain && resumable && !isStale(old, now);
  const adjustable = mode === "tag" && canResume && !guidedRunHasWork(old, state) && !guidedRunHasWork(resumable, state);
  const resized = adjustable && resize && validSessionMinutes(budget) && budget !== old.budget
    ? buildRun(state, mode, id, budget, now, deepen, dailyPlan) : null;
  if (resized) {
    resized.startedAt = resized.updatedAt = Math.max(now, old.startedAt + 1, old.updatedAt + 1);
    resized.replannedFrom = old.replannedFrom ?? old.startedAt;
  }
  const candidate = resized ?? (canResume ? resumable : buildRun(state, mode, id, budget, now, deepen, dailyPlan));
  if (!candidate) return null;
  const run = mode === "tag" ? prepareDay(state, candidate, now, candidate === resumable) : candidate;

  const index = remainingIndex(run);
  const steps = run.steps.map((raw) => describeGuidedStep(pathOfRun(state, run, raw)?.id, raw));
  if (!steps.length || steps.some((step) => !step || step.cards?.some((card) => !cardById.has(card) && !(candidate === resumable && frozenCard(card))))) {
    return old && !restart ? getGuidedContext(state, mode, id, { budget, now, restart: true, dailyPlan }) : null;
  }
  const path = pathOfRun(state, run, run.steps[index] ?? run.steps.at(-1));
  const next = index >= 0 && run.steps[index + 1];
  const nextHasWork = Boolean(next && guidedRunHasWork({...run, steps:[next]}, state));
  return { key, run, path, steps, index, nextHasWork, step: steps[index], isNew: candidate !== resumable, needsSave: run !== old, resized: Boolean(resized), adjustable: Boolean(adjustable) };
}

export function stepCanAdvance(state, ctx, now = Date.now()) {
  const step = ctx.step;
  if (!step) return false;
  if (step.kind === "coach") return step.coachPhase === 2;
  if (step.freitext) return typeof state.richDrafts[step.id]?.caseText === "string" && Boolean(state.richDrafts[step.id].caseText.trim());
  if (step.kind === "scene" || step.kind === "source") return true;
  if (step.kind === "basics") {
    const lesson = state.basicsDone[step.id];
    return hasFinishedLesson(state, step.id) || lesson?.attemptDay === berlinTodayIso(now);
  }
  return typeof step.correct === "boolean";
}

export function chooseReviewItem(state, path, used) {
  const allIds = [...path.practice, ...path.pool].filter((id) => !protectedCase(id) && getLearningStep(path.id, id)?.kind !== "builder" && !isFreitextId(id));
  const usable = allIds.filter((id) => isReady(state, id));
  // Auswahlformate belegen kein selbstständiges Können. Sie wechseln sich deshalb mit Rechenaufgaben ab.
  const productive = usable.filter(id => isProductionTask(id, path.id));
  // Bis zum ersten Treffer mit Abstand kommt deshalb eine eigene Rechnung, danach auch jede offene Klausurlücke.
  const produced = !productive.length || Boolean(state.guided.reviews[path.id]?.retrievals?.length);
  // Eine kurze, noch nicht gelöste Rechenaufgabe zuerst: So passen mehr Themen in eine Einheit.
  // Ist alles gelöst, kommt die Aufgabe, die am längsten zurückliegt.
  const own = usable.filter(id => !used.includes(id) && isProductionTask(id, path.id));
  const open = own.filter(id => !solved(state, id)).sort((a, b) => minutesOf(path.id, { id: a }) - minutesOf(path.id, { id: b }));
  const available = usable.filter(id => !used.includes(id) && (produced || isProductionTask(id, path.id)));
  return nextReadyContinuation(state, available) ??
    nextGap(state, available) ??
    (produced ? nextBlockedGapPredecessor(state, allIds, available) : null) ??
    (produced && state.guided.reviews[path.id]?.retrievals?.length ? open.find(isTransfer) : null) ??
    (produced ? pickGenerator(state, path.id, open, { onlyUnpracticed: true }) : null) ??
    open.find(id => !isTransfer(id)) ?? open[0] ??
    pickGenerator(state, path.id, own) ??
    own.sort((a, b) => lastPractice(state, a) - lastPractice(state, b))[0] ??
    pickGenerator(state, path.id, usable) ??
    usable[0] ?? path.practice[0];
}

function diagnosticItem(state, path, used, limit = 5) {
  return [...path.practice, ...path.pool].find(id => {
    const step = getLearningStep(path.id, id);
    return !protectedCase(id) && autoEligible(id) && isReady(state, id) && !used.has(id) && !isTransfer(id) && step && step.minutes <= limit && isProductionTask(id, path.id);
  });
}

// Ein Kurztest darf bei wenig Zeit eine spätere Übung im selben Thema ersetzen,
// aber keine erarbeitete Antwort, fällige Wiederholung oder Erklärung.
function withProbe(state, ctx, id) {
  const budget = ctx.run.mode === "tag" ? dayCapacity(state, ctx.run) : ctx.run.budget;
  const inserted = { id, probe: true, ...(ctx.run.mode === "tag" ? { path: ctx.path.id, fresh: true } : {}) };
  const steps = [...ctx.run.steps];
  steps.splice(ctx.index, 0, inserted);
  let cost = steps.reduce((sum, s) => sum + minutesOf(s.path ?? ctx.path.id, s), 0);
  for (let i = steps.length - 1; i > ctx.index && (cost > budget || steps.length > 14); --i) {
    const step = steps[i];
    // Ein unangetasteter Zeitpuffer weicht dem ausdrücklich gewählten Kurztest zuerst.
    const bonus = ctx.run.mode === "tag" && !step.fresh && !step.mix && !step.triage &&
      firstChecks.get(learningPathById.get(step.path)?.courseId)?.id === step.id;
    if (step.done || step.correct !== undefined || step.review || step.id === ctx.path.id ||
        (!bonus && !step.cards && (step.path ?? ctx.path.id) !== ctx.path.id)) continue;
    cost -= minutesOf(step.path ?? ctx.path.id, step);
    steps.splice(i, 1);
  }
  return cost <= budget && steps.length <= 14 ? steps : null;
}

export function getGuidedProbe(state, ctx) {
  if (ctx.step?.kind !== "basics" || state.basicsDone[ctx.path.id] || ctx.run.steps.some(step => step.probe)) return null;
  const used = new Set(ctx.run.steps.map(step => step.id));
  const id = diagnosticItem(state, ctx.path, used);
  return id && withProbe(state, ctx, id) ? id : null;
}

// If a path has no independent diagnostic, offer its actual first task. A
// learner can skip the introduction without receiving credit for it or a test.
export function directPracticeIndex(ctx) {
  if (ctx?.step?.kind !== "basics" || typeof ctx.step.correct === "boolean") return -1;
  for (let i=ctx.index+1; i<ctx.steps.length; i++) {
    const s=ctx.steps[i];
    if (s.path !== ctx.path.id || s.done || s.review || s.triage || s.freitext || typeof s.correct === "boolean") return -1;
    if (["quick","rich","generator","builder"].includes(s.kind)) return i;
    if (s.kind !== "scene") return -1;
  }
  return -1;
}

export function startDirectPractice(state,ctx,now=Date.now()) {
  const end=directPracticeIndex(ctx);
  if (end<0 || getGuidedProbe(state,ctx) || state.guided.sessions[ctx.key]!==ctx.run || remainingIndex(ctx.run)!==ctx.index) return false;
  for(let i=ctx.index;i<end;i++) Object.assign(ctx.run.steps[i],{done:true,skipped:true});
  ctx.run.updatedAt=now;
  return true;
}

export function shouldOfferBriefRefresher(state,ctx) {
  return !state.blindMode && ctx?.step?.correct===false && !ctx.step.freitext &&
    ["quick","rich","generator","builder"].includes(ctx.step.kind) &&
    (state.skills?.[ctx.path?.skillId]?.consecutiveErrors ?? 0)>=3;
}

export function startGuidedProbe(state, ctx, now = Date.now()) {
  const id = getGuidedProbe(state, ctx);
  if (!id || state.guided.sessions[ctx.key] !== ctx.run) return false;
  ctx.run.steps = withProbe(state, ctx, id);
  ctx.run.updatedAt = now;
  return true;
}

export const passedProbe = (step, pathId = step?.path) => Boolean(
  step && step.correct === true && !step.assisted &&
  (step.confidence === "sure" || (!step.probe && step.confidence == null && step.id && isProductionTask(step.id, pathId)))
);

const freshNumbers = (state, path) => [...path.practice, ...path.pool].find(id =>
  getLearningStep(path.id, id)?.kind === "generator" && !protectedCase(id) && isReady(state, id));

// Eine Wiederholung zählt, wenn sie ohne Hilfe gelöst wurde.
export function settleReview(state, key, step, now, spaced = false) {
  const success = Boolean(!step.skipped && step.correct && !step.assisted && !["unsure", "guessed"].includes(step.confidence));
  const readOnly = !state.guided.reviews[key] && hasFinishedLesson(state, key) && learningPathById.get(key);
  if (readOnly) state.guided.reviews[key] = { ...firstTry(state, readOnly), itemId: step.id, dueAt: now };
  const before = state.guided.reviews[key];
  const unaidedCheck = success && isProductionTask(step.id, before?.pathId);
  // Nach einem Fehler sind die Zahlen dieser Aufgabe bekannt. Behalten belegt erst eine andere Aufgabe oder neue Zahlen.
  const knownNumbers = Boolean(before?.refreshAt && !step.seed && learningPathById.get(before.pathId) &&
    chooseReviewItem(state, learningPathById.get(before.pathId), [step.id]) !== step.id);
  finishGuidedReview(state, key, success, now, {
    independent: unaidedCheck && passedProbe(step, before?.pathId) && !knownNumbers, unaidedCheck,
    variant: step.seed ? step.id + ":" + step.seed : step.id, dueAt: step.retryAt, spaced
  });
  const entry = state.guided.reviews[key];
  const path = learningPathById.get(entry?.pathId);
  if (entry && path && key !== entry.pathId && !isProductionTask(step.id, entry.pathId) && hasProduction(path)) {
    // Rückwärtskompatible Umlenkung gespeicherter Alt-Einträge auf Nicht-Produktionsaufgaben:
    // Folgeversuch auf eine Produktionsaufgabe derselben Lektion umstellen.
    if (!entry.resolved) entry.itemId = chooseReviewItem(state, path, [step.id]);
    if (!success && !step.skipped && !state.guided.reviews[entry.pathId]) {
      queueGuidedReview(state, entry.pathId, entry.pathId, chooseReviewItem(state, path, [step.id]), now, step.retryAt);
    }
    return;
  }
  if (entry && path && success && !entry.resolved && key === entry.pathId) entry.itemId = chooseReviewItem(state, path, [step.id]);
  // Nach einem Fehler hilft derselbe Rechenweg mit neuen Zahlen mehr als dieselbe Aufgabe, deren Lösung schon bekannt ist.
  if (entry && path && !success && !step.skipped && !step.seed && key === entry.pathId) entry.itemId = freshNumbers(state, path) ?? entry.itemId;
}

// Ein selbst gelöster zweiter Abruf belegt Behalten wie eine fällige Wiederholung, auch wenn deren
// Termin erst nach der Klausur läge. Geht er daneben, plant advanceGuidedStep() die Aufgabe neu ein.
function settleRecall(state, path, step, now) {
  if (!passedProbe(step, path.id) || step.skipped) return;
  if (!state.guided.reviews[path.id]) queueGuidedReview(state, path.id, path.id, step.id, now - day);
  const entry = state.guided.reviews[path.id];
  if (entry.resolved) return;
  entry.dueAt = Math.min(entry.dueAt, now);
  settleReview(state, path.id, step, now, true);
}

export function advanceGuidedStep(state, ctx, now = Date.now(), action = "next") {
  if (!ctx.step || state.guided.sessions[ctx.key] !== ctx.run || remainingIndex(ctx.run) !== ctx.index ||
      (!stepCanAdvance(state, ctx, now) && !(ctx.step?.probe && action === "explain") && !(action === "skip" && ["quick", "rich", "generator", "builder", "recall","coach"].includes(ctx.step?.kind)))) return false;
  const step = ctx.run.steps[ctx.index];
  const coach = action === "next" ? proposedCoach(ctx) : null;
  const extra = coach && getCoachPlacement(ctx) === "extra";
  if (coach && !extra) {
    // Replace one unstarted same-topic slot, never stretch the promised budget.
    // Keep its ID for concurrent clients; the coach has its own phase and is
    // never credited as an answer to the displaced exercise.
    const slot = ctx.run.steps[ctx.index+1];
    slot.coach = coach;
    slot.coachPhase = 0;
  }
  if (!extra) { step.done = true; step.doneAt = now; }
  delete step.reviewDraft; // Closed or redirected to a coach; progress stays on the station.
  if ((action === "skip" && !(ctx.step.kind === "coach" && step.correct === false)) || (action === "explain" && ctx.step.probe && step.correct === undefined) ||
      (ctx.step.kind === "scene" && !state.explorablesDone[step.id]?.exploredAt) || (ctx.step.kind === "source" && !step.worked)) step.skipped = true;
  if (step.probe && passedProbe(step, ctx.path?.id) && action === "next") {
    for (let index = ctx.index + 1; ["basics", "scene"].includes(ctx.steps[index]?.kind) && ctx.steps[index].path === ctx.step.path; index++) {
      Object.assign(ctx.run.steps[index], { done: true, skipped: true });
    }
  }
  ctx.run.updatedAt = now;

  const isExercise = !ctx.step.freitext && ["quick", "rich", "generator", "builder", "recall"].includes(ctx.step.kind);
  // Die konkrete Schwierigkeit wiederholen, nicht nur das Kapitel.
  // Bei Nicht-Produktionsaufgaben in Lektionen mit Produktionsaufgaben auf Lektions-Wiederholung umlenken (6.4).
  if (ctx.path && isExercise && !step.review && ctx.run.mode !== "wiederholen" &&
      (step.correct === false || step.assisted || step.skipped || ["guessed","unsure"].includes(step.confidence))) {
    if (isProductionTask(step.id, ctx.path.id) || !hasProduction(ctx.path)) {
      const exact = ctx.step.kind === "recall" ? ctx.path.id + ":" + step.id : step.id;
      queueGuidedReview(state, exact, ctx.path.id, step.id, now, step.retryAt);
    } else {
      queueGuidedReview(state, ctx.path.id, ctx.path.id, chooseReviewItem(state, ctx.path, [step.id]), now, step.retryAt);
    }
  }
  if (extra) {
    // Keep the failed answer (including its seed, evidence and exact review)
    // at its original index. An opt-in detour is not a second graded answer.
    step.coach = coach;
    step.coachPhase = 0;
    return true;
  }
  if (ctx.run.mode === "tag") {
    if (step.review) settleReview(state, step.review, step, now);
    else if (step.recall && ctx.path) settleRecall(state, ctx.path, step, now);
    // Letzter Schritt des neuen Themas: Thema kommt morgen in die Wiederholung.
    const freshLeft = ctx.run.steps.some((other) => other.fresh && !other.done && other.path === step.path);
    if (step.fresh && !freshLeft && ctx.path) {
      queueGuidedReview(state, ctx.path.id, ctx.path.id, chooseReviewItem(state, ctx.path, ctx.steps.filter((s) => s.path === ctx.path.id).map(({ id }) => id)), now);
    }
    // Eine vorangestellte Grundlage bekommt morgen ihre eigene Aufgabe. Vorher blieb sie nur gelesen.
    if (ctx.step.kind === "basics" && !step.fresh && ctx.path && !state.guided.reviews[ctx.path.id] && lessonStage(state, ctx.path) < 2) {
      queueGuidedReview(state, ctx.path.id, ctx.path.id, chooseReviewItem(state, ctx.path, [step.id]), now);
    }
    // Gemischte Übung bringt ein gelerntes Thema ohne Wiederholungsplan in den Rhythmus.
    if ((step.mix || step.triage) && ctx.path && !state.guided.reviews[ctx.path.id]) {
      queueGuidedReview(state, ctx.path.id, ctx.path.id, chooseReviewItem(state, ctx.path, [step.id]), now);
    }
  }
  if (remainingIndex(ctx.run) >= 0) return true;

  if (ctx.run.mode === "pfad") {
    queueGuidedReview(state, ctx.path.id, ctx.path.id, chooseReviewItem(state, ctx.path, ctx.steps.map(({ id }) => id)), now);
  } else if (ctx.run.mode === "wiederholen") {
    settleReview(state, ctx.run.id, step, now);
  }
  for (const raw of ctx.run.steps) {
    const path = pathOfRun(state, ctx.run, raw);
    if (raw.correct && !raw.skipped && !raw.assisted && !["guessed","unsure"].includes(raw.confidence) && path && !raw.cards && (raw.confidence || isProductionTask(raw.id, path.id))) {
      const entry = state.guided.reviews[path.id];
      if (entry && !entry.applied) { entry.applied = true; entry.updatedAt = now; }
    }
  }
  return true;
}

export function trackMissedBlock(state, pathId, blockId, now = Date.now()) {
  queueGuidedReview(state, pathId + ":" + blockId, pathId, blockId, now, justAttemptedReview(state, learningPathById.get(pathId)?.skillId, now));
}

function justAttemptedReview(state, skillId, now) {
  const skill = state.skills?.[skillId];
  return skill && now >= skill.lastReview && now - skill.lastReview < 1000 ? skill.nextReview : null;
}

export function trackMissedQuestion(state, task, now = Date.now()) {
  const pathId = task.learningPathId || LESSON_INDEX.lessonOf.get(task.id);
  if (learningPathById.has(pathId)) queueGuidedReview(state, task.id, pathId, task.id, now, justAttemptedReview(state, task.skillId, now));
}

export function guidedRecommendations(state, course = "", now = Date.now()) {
  const selected = course ? [course] : getActiveFocusCourses(state, now);
  const { phase, exam, finalExams, finalCourses } = examPhase(state, selected, now);
  const focus = finalCourses.length ? finalCourses : selected;
  const eligible = (pathId) => focus.includes(learningPathById.get(pathId)?.courseId);
  const open = Object.values(state.guided.sessions).filter((run) => {
    if (remainingIndex(run) < 0 || isStale(run, now) || run.mode === "tag") return false;
    if (run.mode === "karten" && finalCourses.length && !run.steps.every(s => s.cards?.every(id => focus.includes(frozenCard(id)?.courseId)))) return false;
    if (run.mode === "karten") return course ? run.id === course : run.id === "alle" || focus.includes(run.id);
    const pathId = run.mode === "pfad" ? run.id : state.guided.reviews[run.id]?.pathId;
    if (!eligible(pathId)) return false;
    if (guidedRunHasWork(run, state)) return true;
    // Merely opening a link does not qualify as starting an advanced task.
    // A topic route can teach its own lesson, a single review cannot.
    return missingFoundations(state, pathId, now).every(id =>
      run.mode === "pfad" && pathId === id && run.steps[0]?.id === id);
  }).sort((a, b) => b.updatedAt - a.updatedAt);
  const reviews = Object.entries(state.guided.reviews).filter(([, entry]) => !entry.resolved &&
    eligible(entry.pathId) && autoEligible(entry.itemId) && getLearningStep(entry.pathId, entry.itemId))
    .sort(([, a], [, b]) => a.dueAt - b.dueAt);
  // Both the direct review link and the preview bypass the day's introductions.
  const ready = reviews.filter(([, entry]) => !missingFoundations(state, entry.pathId, now).length);
  const due = ready.filter(([, entry]) => entry.dueAt <= now);
  const upcoming = ready.find(([, entry]) => entry.dueAt > now);
  const nextPath = nextNewLesson(state, focus, now);
  const examCourse = phase !== "lernen" ? exam.courses.find((id) => focus.includes(id)) : null;
  const cards = dueGuidedCards(state, course, now).filter(card => focus.includes(card.courseId)).length;
  return { open, due, upcoming, nextPath, cards, examCourse, phase, exam, finalExams, finalCourses };
}

export function upcomingReviewLabel(entry, now = Date.now()) {
  const date = berlinTodayIso(entry.dueAt);
  if (date === berlinTodayIso(now)) return "Heute";
  if (date === berlinTodayIso(now + day)) return "Morgen";
  return new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "short", timeZone: "Europe/Berlin" }).format(entry.dueAt);
}
