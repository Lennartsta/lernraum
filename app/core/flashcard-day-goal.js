import { LEARNING_PATHS } from "../content/catalog.js";
// Projection only: dates, the active exam deck and saved FSRS ratings are read,
// never changed. A full ring covers today's card work, not exam readiness.
import { berlinDayBounds, getActiveFocusCourses, studyAgenda, getFlashcardQueue } from "./learning-engine.js";
import { firstCardReviewAt } from "./flashcard-history.js";
import { voluntaryExamItems } from "./exam-scope.js";
import { examStudyDeadline } from "./exam-schedule.js";
import { scheduleFsrsCard } from "./fsrs.js";
import { isProductionTask } from "./practice-kind.js";

// Reserve time for solving problems even if a late start would put the
// entire deck on today's list. Extra practice remains available separately.
export const dailyCardLimit = 96;
const DAY = 86_400_000;

// Two recalls on later days, under the scheduler's normal "Good" intervals.
// The exam deadline must not shorten these intervals for the introduction plan.
const anchor = 1_700_000_000_000;
const firstGood = scheduleFsrsCard(null, { now: anchor })[3];
const secondGood = scheduleFsrsCard({ ...firstGood, lastReview: anchor, lastRating: 3 },
  { now: anchor + firstGood.ms })[3];
const reviewWindow = Math.ceil((firstGood.ms + secondGood.ms) / DAY);

const mapped = new Set(LEARNING_PATHS.flatMap(p => p.allCards));
export function readyCards(state, planned = []) {
  const ready = new Set(planned);
  const independentProduction = (pathId, id) => {
    const obs = state.guided?.observations?.[id];
    return obs?.pathId === pathId && obs.outcome === "independent" && isProductionTask(id, pathId);
  };
  for (const path of LEARNING_PATHS) {
    const lesson = state.basicsDone?.[path.id];
    if (lesson?.checkPassed || lesson?.pathFinishedAt ||
        path.practice.some(id => independentProduction(path.id, id)) ||
        path.pool.some(id => independentProduction(path.id, id))) ready.add(path.id);
  }
  const ids = new Set(LEARNING_PATHS.filter(p => ready.has(p.id)).flatMap(p => p.allCards));
  return id => !mapped.has(id) || ids.has(id);
}

function interleave(groups, limit = Infinity) {
  const result = [];
  for (let i = 0; result.length < limit && groups.some(group => i < group.length); i++) {
    for (const group of groups) {
      if (i < group.length && result.length < limit) result.push(group[i]);
    }
  }
  return result;
}

// Nach einer Pause füllte die erste Klausur die ganze Liste, spätere bekamen keine fällige Karte.
// Jetzt kommt jedes Fach dran. Fächer mit naher Klausur sind dreimal so oft an der Reihe.
function shareDue(groups) {
  const mixed = groups.some(group => group.urgent) && groups.some(group => !group.urgent);
  const near = interleave(groups.filter(group => group.urgent).map(group => group.ids));
  const later = interleave(groups.filter(group => !group.urgent).map(group => group.ids));
  if (!mixed) return near.length ? near : later;
  const result = [];
  for (let i = 0, j = 0; i < near.length || j < later.length;) {
    result.push(...near.slice(i, i += 3));
    if (j < later.length) result.push(later[j++]);
  }
  return result;
}

function weaveDueAndFresh(due, fresh, duePerFresh = 2) {
  const result = [];
  for (let i = 0, j = 0; i < due.length || j < fresh.length;) {
    if (i < due.length) result.push(...due.slice(i, i += duePerFresh));
    if (j < fresh.length) result.push(fresh[j++]);
  }
  return result;
}

export function flashcardDayGoal(state, cards, { now = Date.now(), limit = 10 } = {}) {
  const ready = readyCards(state);
  const focus = new Set(getActiveFocusCourses(state, now));
  const { startMs, endMs } = berlinDayBounds(now);
  const optional = voluntaryExamItems(state, now);
  const records = state?.flashcards ?? {};
  const ratedToday = record => record?.lastReview > 0 && record.lastReview <= now &&
    record.lastReview >= startMs && record.lastReview < endMs;
  const dueGroups = [], batches = [];
  let urgent = false, reviewed = 0, introduced = 0, done = 0, exams = 0, examsWithNew = 0, limited = false;

  for (const exam of studyAgenda(state, now)) {
    if (exam.planningClosed || !Number.isInteger(exam.daysLeft) || exam.daysLeft < 0 || exam.daysLeft > 366) continue;
    const subjects = exam.courses.filter(id => focus.has(id));
    const pool = cards.filter(card => subjects.includes(card.courseId) && !card.retired && !optional.has(card.id));
    const deadline = examStudyDeadline(exam.appointment);
    if (!pool.length || (!exam.provisional && (!deadline || deadline <= now))) continue;
    exams++;
    if (exam.daysLeft <= 7) urgent = true;
    const newDoneByCourse = new Map(subjects.map(id => [id, 0]));
    const reviewDoneByCourse = new Map(subjects.map(id => [id, 0]));
    const unseenByCourse = new Map(subjects.map(id => [id, []]));
    let unseenCount = 0, waiting = 0, newDone = 0, reviewDone = 0;
    for (const card of pool) {
      const record = records[card.id];
      if (ratedToday(record)) {
        const first = firstCardReviewAt(record);
        if (first && first >= startMs && first < endMs) {
          newDone++;
          newDoneByCourse.set(card.courseId, (newDoneByCourse.get(card.courseId) ?? 0) + 1);
        } else {
          reviewDone++;
          reviewDoneByCourse.set(card.courseId, (reviewDoneByCourse.get(card.courseId) ?? 0) + 1);
        }
      } else if (!record?.reps) {
        if (ready(card.id)) {
          unseenByCourse.get(card.courseId).push(card);
          unseenCount++;
        } else waiting++;
      }
    }
    const dueOrder = [...subjects].sort((a, b) =>
      (reviewDoneByCourse.get(a) ?? 0) - (reviewDoneByCourse.get(b) ?? 0)
    );
    const due = interleave(dueOrder.map(courseId =>
      getFlashcardQueue(state, pool, { courseId, mode: "wiederholen", now, limit: pool.length })
        .filter(card => !ratedToday(records[card.id]))
    ));
    const learningDays = Math.max(1, exam.daysLeft - reviewWindow);
    const pace = Math.ceil((unseenCount + waiting + newDone) / learningDays);
    // Sanfte fachbezogene Abstufung kurz vor der Klausur statt abrupter Blockade.
    const allowance = exam.daysLeft <= 1 ? 0
      : exam.daysLeft === 2 ? 6 * subjects.length
      : exam.daysLeft === 3 ? 8 * subjects.length
      : dailyCardLimit;
    const newTarget = Math.max(newDone, Math.min(allowance, pace));
    if (pace > newTarget) limited = true;
    const room = exam.daysLeft ? due.length : Math.max(0, Math.floor((deadline - now) / 60000) * 2);
    const planned = due.slice(0, room);
    for (const courseId of dueOrder) {
      const ids = planned.filter(card => card.courseId === courseId).map(card => card.id);
      if (ids.length) dueGroups.push({ urgent: exam.daysLeft <= 7, ids });
    }
    const opensToday = newTarget - newDone;
    const unseenOrder = [...subjects].sort((a, b) =>
      (newDoneByCourse.get(a) ?? 0) - (newDoneByCourse.get(b) ?? 0)
    );
    const batch = [];
    for (const high of [true, false]) {
      const tierGroups = unseenOrder.map(courseId =>
        unseenByCourse.get(courseId).filter(card => (card.priority === "A") === high)
      );
      batch.push(...interleave(tierGroups, opensToday - batch.length));
      if (batch.length >= opensToday) break;
    }
    // Getrennte Reihen pro Fach verhindern, dass ein großes Fach alle Plätze belegt.
    if (batch.length) examsWithNew++;
    for (const courseId of unseenOrder) {
      const own = batch.filter(card => card.courseId === courseId);
      if (own.length) {
        const unseenA = unseenByCourse.get(courseId).filter(card => card.priority === "A").length;
        batches.push({
          urgent: exam.daysLeft <= 7,
          daysLeft: exam.daysLeft,
          pressureA: unseenA / Math.max(1, exam.daysLeft),
          cards: own,
          cardsA: own.filter(card => card.priority === "A"),
          cardsB: own.filter(card => card.priority !== "A")
        });
      }
    }
    introduced += newDone;
    reviewed += reviewDone;
    done += newDone + reviewDone;
  }
  // Alternate subjects within a priority, with urgent exams (<= 7 days) before later exams.
  // Reserve the same daily allowance across multiple rounds and reloads.
  const dueIds = shareDue(dueGroups);
  const freshCap = urgent ? (examsWithNew > 1 ? 38 : 30) : 45;
  const available = Math.max(0, Math.min(dailyCardLimit, freshCap + dueIds.length + reviewed) - done);
  // Synchronized FSRS intervals can fill the entire day with reviews for
  // several days running. Protect enough fresh slots for overlapping deadlines across
  // all visits, while showing the earliest due reviews first.
  const fresh = batches.reduce((n, batch) => n + batch.cards.length, 0);
  const reserve = Math.min(available, fresh, Math.max(0, (urgent && examsWithNew > 1 ? Math.min(28, Math.max(18, examsWithNew * 5)) : 10) - introduced));
  const due = dueIds.slice(0, available - reserve);
  const freshLimit = available - due.length;
  const freshIds = [];
  const pushRoundRobin = (groups, maxTotal) => {
    for (let i = 0; freshIds.length < maxTotal && groups.some(group => group[i]); i++) {
      for (const group of groups) {
        if (group[i] && freshIds.length < maxTotal) freshIds.push(group[i].id);
      }
    }
  };
  const urgentBatches = batches.filter(batch => batch.urgent);
  const laterBatches = batches.filter(batch => !batch.urgent).sort((a, b) => b.pressureA - a.pressureA || a.daysLeft - b.daysLeft);
  const urgentABatches = urgentBatches.filter(batch => batch.cardsA.length);
  const laterABatches = laterBatches.filter(batch => batch.cardsA.length);
  if (laterABatches.length > 0) {
    // Strikte Prio-A-vor-B-Vorfahrt über alle Blöcke mit proportionaler Quote (unseenA / daysLeft)
    // für nachfolgende Klausurblöcke, ohne frühe Klausuren zu verdrängen.
    const urgentPressure = urgentABatches.reduce((sum, b) => sum + b.pressureA, 0);
    const laterPressure = laterABatches.reduce((sum, b) => sum + b.pressureA, 0);
    const laterATotal = laterABatches.reduce((sum, b) => sum + b.cardsA.length, 0);
    const urgentATotal = urgentABatches.reduce((sum, b) => sum + b.cardsA.length, 0);
    const laterQuota = urgentATotal > 0
      ? Math.min(laterATotal, Math.max(2, Math.min(Math.floor(freshLimit * 0.45),
          Math.round(freshLimit * laterPressure / Math.max(0.001, urgentPressure + laterPressure)))))
      : Math.min(laterATotal, freshLimit);
    const urgentTarget = Math.max(0, freshLimit - laterQuota);
    const urgentAGroups = urgentABatches.map(b => b.cardsA);
    const laterAGroups = laterABatches.map(b => b.cardsA);
    pushRoundRobin(urgentAGroups, urgentTarget);
    const takenUrgentA = new Set(freshIds);
    pushRoundRobin(laterAGroups, Math.min(freshLimit, freshIds.length + laterQuota));
    const takenLaterA = new Set(freshIds);
    pushRoundRobin(urgentAGroups.map(g => g.filter(c => !takenUrgentA.has(c.id))), freshLimit);
    pushRoundRobin(laterAGroups.map(g => g.filter(c => !takenLaterA.has(c.id))), freshLimit);
    pushRoundRobin(urgentBatches.map(b => b.cardsB), freshLimit);
    pushRoundRobin(laterBatches.map(b => b.cardsB), freshLimit);
  } else {
    for (const near of [true, false]) {
      const scope = batches.filter(batch => batch.urgent === near);
      for (const high of [true, false]) {
        pushRoundRobin(scope.map(batch => high ? batch.cardsA : batch.cardsB), freshLimit);
      }
    }
  }
  const ids = weaveDueAndFresh(due, freshIds, 2);
  limited ||= dueIds.length + fresh > ids.length;
  return { exams, done, target: done + ids.length, remaining: ids.length, due: due.length, fresh: freshIds.length,
    ...(limited ? { limited } : {}), nextIds: ids.slice(0, limit) };
}
