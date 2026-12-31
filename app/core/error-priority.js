// Shared diagnostic-priority scoring for buildDay() and studyLoad().
// Pure projection over existing state.skills, state.errorLog, attemptTrail,
// and guided records — never mutates state or introduces new sync fields.
import { DIAGNOSTIC_CODES, SKILL_GRAPH } from "./learning-engine.js";
import { LESSON_INDEX, learningPathById } from "../content/catalog.js";
import { protectedCase } from "../content/catalog.js";
import { drills } from "../content/catalog.js";
import { isProductionTask } from "./practice-kind.js";

const DAY_MS = 86_400_000;
export const RECENT_ERROR_WINDOW = 14 * DAY_MS;
export const MIN_RECURRING_ERRORS = 2;

const DRILL_ENTRIES = Object.entries(drills).filter(([, d]) => Boolean(d.code));
const SKILL_COURSE = new Map(SKILL_GRAPH.map((s) => [s.id, s.courseId]));

// Latest timestamp <= now where the learner solved a fresh production task
// for this skill without help or guessing. Once resolved, older misconceptions
// stop elevating priority or re-triggering coach drills.
export function lastSkillResolvedAt(state, skillId, now = Date.now()) {
  if (!skillId) return 0;
  let latest = 0;
  const bump = (at) => {
    if (Number.isFinite(at) && at > latest && at <= now) latest = at;
  };

  const skill = state?.skills?.[skillId];
  if (skill?.lastAttemptKind === "independent") bump(skill.lastReview);

  for (const ev of state?.attemptTrail?.events || []) {
    if (ev?.k !== "attempt" || ev.skill !== skillId || !ev.ok) continue;
    if ((ev.hint ?? 0) > 0 || ev.sure === "guessed") continue;
    if (ev.fading >= 3 || (ev.item && isProductionTask(ev.item))) bump(ev.t);
  }

  for (const [itemId, obs] of Object.entries(state?.guided?.observations || {})) {
    if (obs?.outcome !== "independent") continue;
    const path = learningPathById.get(obs.pathId);
    if (path?.skillId === skillId && isProductionTask(itemId, obs.pathId)) bump(obs.at);
  }

  for (const rev of Object.values(state?.guided?.reviews || {})) {
    const path = learningPathById.get(rev?.pathId);
    if (path?.skillId !== skillId) continue;
    for (const r of rev.retrievals || []) bump(r?.at);
  }

  return latest;
}

function recentlyCoachedAt(state, drillId, now) {
  let latest = 0;
  for (const run of Object.values(state?.guided?.sessions || {})) {
    if (!run || !Array.isArray(run.steps)) continue;
    const at = Number.isFinite(run.updatedAt) ? run.updatedAt : run.startedAt;
    if (!Number.isFinite(at) || at > now) continue;
    if (run.steps.some((s) => s.coach === drillId && s.done && !s.skipped)) {
      if (at > latest) latest = at;
    }
  }
  return latest;
}

function recentCountAfter(recent, cutoff, now) {
  if (!Array.isArray(recent)) return { count: 0, latestAt: 0 };
  const minAt = Math.max(now - RECENT_ERROR_WINDOW, cutoff);
  let count = 0;
  let latestAt = 0;
  for (const t of recent) {
    if (Number.isFinite(t) && t <= now && t > minAt) {
      count += 1;
      if (t > latestAt) latestAt = t;
    }
  }
  return { count, latestAt };
}

export function collectDiagnosticSignals(state, { focus = null, now = Date.now() } = {}) {
  const focusSet = Array.isArray(focus) ? new Set(focus) : null;
  const skillScores = new Map();
  const taskScores = new Map();
  const errorTaskIdsBySkill = new Map();
  const drillCandidates = [];
  const resolvedCache = new Map();

  const resolvedAt = (skillId) => {
    if (!resolvedCache.has(skillId)) resolvedCache.set(skillId, lastSkillResolvedAt(state, skillId, now));
    return resolvedCache.get(skillId);
  };
  const addSkillScore = (skillId, delta) => {
    if (!skillId || delta <= 0) return;
    skillScores.set(skillId, (skillScores.get(skillId) || 0) + delta);
  };
  const addTaskScore = (taskId, delta) => {
    if (!taskId || delta <= 0) return;
    taskScores.set(taskId, (taskScores.get(taskId) || 0) + delta);
  };

  // 1. Confident misses (hypercorrection) on active skills.
  for (const [skillId, skill] of Object.entries(state?.skills || {})) {
    if (skill?.hyperPending === true) addSkillScore(skillId, 4);
  }

  // 2. Recurring recent entries in state.errorLog mapped through DIAGNOSTIC_CODES.
  for (const [code, entry] of Object.entries(state?.errorLog || {})) {
    const meta = Object.hasOwn(DIAGNOSTIC_CODES, code) ? DIAGNOSTIC_CODES[code] : null;
    if (!meta || !entry) continue;

    const entryCourses = Array.isArray(entry.courseIds) && entry.courseIds.length
      ? entry.courseIds.filter((c) => meta.courses.includes(c))
      : meta.courses;
    if (focusSet && !entryCourses.some((c) => focusSet.has(c))) continue;

    const taskIds = Array.isArray(entry.taskIds) ? entry.taskIds : [];
    const matchedTaskSkills = new Set();

    for (const taskId of taskIds) {
      const pathId = LESSON_INDEX.lessonOf.get(taskId);
      const path = pathId ? learningPathById.get(pathId) : null;
      if (!path) continue;
      if (focusSet && !focusSet.has(path.courseId)) continue;
      const { count, latestAt } = recentCountAfter(entry.recent, resolvedAt(path.skillId), now);
      if (count < MIN_RECURRING_ERRORS) continue;

      matchedTaskSkills.add(path.skillId);
      const boost = count >= 4 ? 4 : 3;
      addTaskScore(taskId, boost);
      addSkillScore(path.skillId, 2);
      if (!errorTaskIdsBySkill.has(path.skillId)) errorTaskIdsBySkill.set(path.skillId, new Set());
      errorTaskIdsBySkill.get(path.skillId).add(taskId);

      // Strict task-and-code match for 2-minute coach drills.
      for (const [drillId, drill] of DRILL_ENTRIES) {
        if (drill.code === code && drill.match(taskId)) {
          drillCandidates.push({ drillId, taskId, pathId: path.id, courseId: path.courseId, skillId: path.skillId, code, count, latestAt });
        }
      }
    }

    // Also score mapped drillSkillIds from DIAGNOSTIC_CODES belonging to the entry's courses.
    for (const skillId of meta.drillSkillIds || []) {
      if (matchedTaskSkills.has(skillId)) continue;
      const skillCourse = SKILL_COURSE.get(skillId);
      if (skillCourse && (!entryCourses.includes(skillCourse) || (focusSet && !focusSet.has(skillCourse)))) continue;
      const { count } = recentCountAfter(entry.recent, resolvedAt(skillId), now);
      if (count < MIN_RECURRING_ERRORS) continue;
      addSkillScore(skillId, 2);
    }
  }

  drillCandidates.sort((a, b) => b.count - a.count || b.latestAt - a.latestAt || (a.drillId < b.drillId ? -1 : 1));
  return { skillScores, taskScores, errorTaskIdsBySkill, drillCandidates };
}

export const skillErrorPriority = (signals, skillId) => signals?.skillScores?.get(skillId) || 0;

export const taskErrorPriority = (signals, taskId, skillId) =>
  (signals?.taskScores?.get(taskId) || 0) + (signals?.skillScores?.get(skillId) || 0);

export function pickDailyCoachDrill(state, signals, { focus, voluntary = new Set(), missingFoundations = () => [], now = Date.now() } = {}) {
  if (!signals?.drillCandidates?.length) return null;
  const focusSet = Array.isArray(focus) ? new Set(focus) : null;
  for (const candidate of signals.drillCandidates) {
    if (focusSet && !focusSet.has(candidate.courseId)) continue;
    if (protectedCase(candidate.taskId) || voluntary.has(candidate.taskId)) continue;
    if (missingFoundations(state, candidate.pathId, now).length > 0) continue;
    if (recentlyCoachedAt(state, candidate.drillId, now) >= candidate.latestAt) continue;
    return candidate;
  }
  return null;
}
