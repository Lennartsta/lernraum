// Joins what two devices recorded about the same learner. Each counter is
// "older total + known receipts": shared receipts count once, separate ones both.
import { advanceSkill, berlinTodayIso, methodOf } from "./learning-engine.js";
import { countOwnRecall, joinAttemptTrails } from "./attempt-trail.js";
import { flashcardEpoch } from "./flashcard-history.js";

const forbidden = new Set(["__proto__", "constructor", "prototype"]);
const object = value => value && typeof value === "object" && !Array.isArray(value) ? value : {};
const num = value => Number.isFinite(Number(value)) ? Number(value) : 0;
const keysOf = (a, b) => [...new Set([...Object.keys(object(a)), ...Object.keys(object(b))])].filter(key => !forbidden.has(key));
const own = (map, key) => Object.hasOwn(object(map), key) && map[key] && typeof map[key] === "object" ? map[key] : null;
const union = (...lists) => [...new Set(lists.flatMap(list => Array.isArray(list) ? list : []))];

const isAnswer = event => event.k === "attempt";

function counter(mine, theirs, all) {
  return (left, right, matches) => {
    const older = Math.max(0, num(left) - mine.filter(matches).length, num(right) - theirs.filter(matches).length);
    return older + all.filter(matches).length;
  };
}

const mergeVariants = (first, second) => {
  const methods = new Set();
  return union(first, second).filter(id => !methods.has(methodOf(id)) && methods.add(methodOf(id))).slice(0, 50);
};

function mergeSkill(id, a, b, mine, theirs, all, count, state) {
  const matches = event => isAnswer(event) && event.skill === id;
  const side = (skill, events) => {
    const known = events.filter(matches);
    return { skill, known, older: Math.max(0, num(skill.reps) - known.length) };
  };
  // The richer history leads. The other device's answers are then applied to it,
  // instead of letting the latest clock replace weeks of learning.
  const [base, other] = [side(a, mine), side(b, theirs)].sort((x, y) => num(y.skill.reps) - num(x.skill.reps) || y.older - x.older ||
    num(y.skill.lastReview) - num(x.skill.lastReview) || (JSON.stringify(x.skill) < JSON.stringify(y.skill) ? 1 : -1));
  const seen = new Set(base.known.map(event => event.id));
  let skill = structuredClone(base.skill);
  for (const event of other.known) {
    // An answer older than the base's latest one only adds evidence below.
    if (seen.has(event.id) || event.t <= num(skill.lastReview)) continue;
    skill = advanceSkill(skill, { skillId: id, variantId: event.variant ?? event.item, courseId: event.course, correct: event.ok === true,
      partialRatio: event.ok ? 1 : event.part ?? 0, hintLevel: event.hint ?? 0, confidence: event.sure ?? null,
      isMixed: event.mixed === true, fadingLevel: event.fading ?? 1, now: event.t }, state).skill;
  }
  const late = other.skill;
  if (num(late.lastReview) > num(skill.lastReview)) {
    // A later answer without a receipt comes from an older app version.
    for (const key of ["lastReview", "nextReview", "lastConfidence", "lastAttemptKind", "lastGapDays", "hyperPending", "consecutiveErrors"])
      if (Object.hasOwn(late, key)) skill[key] = late[key];
    if (late.lastAttemptKind === "incorrect") Object.assign(skill, { level: Math.max(1, num(skill.level) - 1), streakNoHint: 0 });
  }
  if (!num(a.reps) && !num(b.reps)) skill.level = Math.max(num(a.level), num(b.level));
  skill.reps = count(a.reps, b.reps, matches);
  skill.lapses = count(a.lapses, b.lapses, event => matches(event) && !event.ok);
  skill.independentVariants = mergeVariants(skill.independentVariants, late.independentVariants);
  skill.retrievalDays = union(skill.retrievalDays, late.retrievalDays).sort().slice(-30);
  const firsts = [skill.firstIndependentAt, late.firstIndependentAt].filter(at => num(at) > 0);
  skill.firstIndependentAt = firsts.length ? Math.min(...firsts) : null;
  skill.mixedSuccess = Boolean(skill.mixedSuccess || late.mixedSuccess);
  skill.recalledCards = union(skill.recalledCards, late.recalledCards)
    .filter(card => !own(state.flashcards, card) || num(state.flashcards[card].lastRating) >= 3).slice(0, 500);
  return skill;
}

// Skills, daily counters, error counters and generator counters of two snapshots.
// `out` already holds the merged cards, exam dates and completed keys.
export function mergeAttemptEvidence(local, remote, out) {
  const epoch = Math.max(flashcardEpoch(local), flashcardEpoch(remote));
  const sameEpoch = flashcardEpoch(local) === flashcardEpoch(remote);
  // A restore starts a new generation. Receipts from before it must not return.
  const trailOf = snapshot => flashcardEpoch(snapshot) === epoch ? snapshot.attemptTrail : null;
  const { mine, theirs, all, trail } = joinAttemptTrails(trailOf(local), trailOf(remote));
  const count = counter(mine, theirs, all);
  if (all.length || trail.cut) out.attemptTrail = trail;
  else delete out.attemptTrail;
  if (!sameEpoch) return;

  for (const id of keysOf(local.skills, remote.skills)) {
    const a = own(local.skills, id), b = own(remote.skills, id);
    if (a && b) out.skills[id] = mergeSkill(id, a, b, mine, theirs, all, count, out);
  }

  for (const day of keysOf(local.dailyLog, remote.dailyLog)) {
    const a = own(local.dailyLog, day), b = own(remote.dailyLog, day);
    if (!a || !b) continue;
    const onDay = event => berlinTodayIso(event.t) === day;
    const entry = out.dailyLog[day];
    entry.itemsDone = Math.max(count(a.itemsDone, b.itemsDone, event => event.k !== "card" && onDay(event)), Object.keys(entry.completed ?? {}).length);
    for (const [key, matches] of [["retrievalDone", onDay], ["cards", event => event.k === "card" && onDay(event)]]) {
      if (a[key] == null && b[key] == null) continue;
      const recalled = events => countOwnRecall(events.filter(matches));
      entry[key] = Math.max(0, num(a[key]) - recalled(mine), num(b[key]) - recalled(theirs)) + recalled(all);
    }
  }

  for (const code of keysOf(local.errorLog, remote.errorLog)) {
    const a = own(local.errorLog, code), b = own(remote.errorLog, code);
    if (!a || !b) continue;
    const latest = entry => Math.max(0, ...(entry.recent ?? []).map(num));
    const [first, second] = latest(a) > latest(b) || (latest(a) === latest(b) && JSON.stringify(a) > JSON.stringify(b)) ? [a, b] : [b, a];
    out.errorLog[code] = {
      count: count(a.count, b.count, event => isAnswer(event) && (event.codes ?? []).includes(code)),
      recent: union(a.recent, b.recent).map(num).sort((x, y) => x - y).slice(-15),
      taskIds: union(first.taskIds, second.taskIds).slice(0, 12),
      courseIds: union(first.courseIds, second.courseIds).slice(0, 12)
    };
  }

  for (const id of keysOf(local.generatorHistory, remote.generatorHistory)) {
    const a = own(local.generatorHistory, id), b = own(remote.generatorHistory, id);
    if (!a || !b) continue;
    const tried = event => isAnswer(event) && event.gen !== undefined && event.item === id;
    out.generatorHistory[id].attempts = count(a.attempts, b.attempts, tried);
    out.generatorHistory[id].solvedByLevel = [0, 1, 2, 3].map(level =>
      count(a.solvedByLevel?.[level], b.solvedByLevel?.[level], event => tried(event) && event.ok && event.gen === level));
  }

  // The latest submission leads; its totals never fall behind the other device.
  for (const id of keysOf(local.records, remote.records)) {
    const a = own(local.records, id), b = own(remote.records, id);
    if (!a || !b) continue;
    const record = out.records[id];
    for (const key of ["attempts", "correct"]) if (a[key] != null || b[key] != null) record[key] = Math.max(num(a[key]), num(b[key]));
    if (a.errors || b.errors) record.errors = Object.fromEntries(keysOf(a.errors, b.errors)
      .map(key => [key, Math.max(num(a.errors?.[key]), num(b.errors?.[key]))]));
  }
}
