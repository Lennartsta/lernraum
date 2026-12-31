// How long this person needs compared with the planned minutes. Without measurements
// every factor is 1; each measured minute moves it further away from the estimate.
import { LESSON_INDEX, getLearningStep, learningPathById } from "../content/catalog.js";

const PRIOR = 40; // planned minutes the original estimate is worth
const CARD_MINUTES = .5;
const kindOf = row => ["learn", "basics"].includes(row.kind) ? "learn" : row.kind === "cards" ? "cards" : "practice";
// One forgotten open tab or a quick guess must not decide the forecast.
const within = (minutes, plan) => Math.min(plan * 4, Math.max(plan / 4, minutes));

// A wrong or guessed answer says nothing about how fast someone solves a task.
const guessed = (minutes, plan, ok) => minutes < plan / 10 || ok === false && minutes < plan;

// Estimate of one exercise; lessons and cards are timed by other rules.
export function plannedMinutes(id) {
  const path = learningPathById.has(id) ? null : LESSON_INDEX.lessonOf.get(id);
  return path ? getLearningStep(path, id)?.minutes ?? 0 : 0;
}

export function studyPace(state) {
  const sums = { learn: [0, 0], practice: [0, 0], cards: [0, 0] };
  const add = (kind, minutes, plan, ok) => {
    if (!plan || guessed(minutes, plan, ok)) return;
    sums[kind][0] += within(minutes, plan);
    sums[kind][1] += plan;
  };
  const lessons = new Map();
  for (const event of state.attemptTrail?.events ?? []) {
    if (!event.sec) continue;
    const minutes = event.sec / 60;
    if (event.k === "card") { add("cards", minutes, CARD_MINUTES); continue; }
    const [id, block = ""] = String(event.item ?? "").split(":");
    if (learningPathById.has(id)) {
      // Later recalls of the same block are not part of reading the lesson.
      const finished = state.basicsDone?.[id]?.pathFinishedAt;
      if (finished && event.t > finished) continue;
      const blocks = lessons.get(id) ?? lessons.set(id, new Map()).get(id);
      if (!blocks.has(block)) blocks.set(block, minutes);
      continue;
    }
    add("practice", minutes, plannedMinutes(id), event.ok === true);
  }
  for (const [id, blocks] of lessons) {
    // A lesson counts once all its checks are timed, not while it is half read.
    const done = state.basicsDone?.[id];
    const checks = Object.entries(done?.bausteine ?? {}).filter(([, b]) => typeof b?.correct === "boolean").map(([key]) => key);
    if (!done?.pathFinishedAt && !blocks.has("") || checks.some(key => !blocks.has(key))) continue;
    add("learn", [...blocks.values()].reduce((a, b) => a + b, 0), getLearningStep(id, id)?.minutes);
  }
  const mix = ([real, plan], start) => (real + PRIOR * start) / (plan + PRIOR);
  const total = Object.values(sums).reduce(([a, b], [c, d]) => [a + c, b + d], [0, 0]);
  const all = mix(total, 1);
  return { all, learn: mix(sums.learn, all), practice: mix(sums.practice, all), cards: mix(sums.cards, all),
    measured: total[1] >= PRIOR };
}

export const paceOf = (pace, row) => pace?.[kindOf(row)] ?? 1;
export const ownMinutes = (pace, row, minutes = row.minutes) => minutes ? Math.max(1, Math.round(minutes * paceOf(pace, row))) : 0;

// The plan packs in estimated minutes. What the learner reads is converted to their own pace.
export function ownDay({ pace, todayRows, minutes, goalMinutes, taskMinutes, cards, spent = 0 }) {
  const cardMinutes = Math.ceil((cards || 0) / 2);
  if (!pace) return { minutes, goalMinutes, taskMinutes, cardMinutes, spent };
  const tasks = todayRows.filter(row => row.kind !== "cards").reduce((n, row) => n + ownMinutes(pace, row), 0);
  const own = { taskMinutes: tasks, cardMinutes: ownMinutes(pace, { kind: "cards" }, cardMinutes), spent: Math.round(spent * pace.all) };
  own.minutes = own.taskMinutes + own.cardMinutes;
  return { ...own, goalMinutes: own.spent + own.minutes };
}
