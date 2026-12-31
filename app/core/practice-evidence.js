// The same checked attempt informs skill learning once, the exact-item review and its UI.
import { recordAttempt } from "./learning-engine.js";
import { activeGuidedItem, finishGuidedReview, mixedGuidedStep, notePracticeObservation, queueGuidedReview } from "./guided-progress.js";
import { getLearningStep, learningPathById, LESSON_INDEX } from "../content/catalog.js";

export const outcomeLabel = {
  missed:"Noch nicht gelöst", helped:"Mit Hilfe gelöst", guessed:"Richtig geraten", unsure:"Richtig, noch unsicher",
  correct:"Richtig beantwortet", independent:"Selbstständig gelöst"
};

// Was geprüft wird und als Übung zählt. Der Formelbaukasten fehlte hier: Gelöste Aufgaben kamen am selben Tag wieder.
const exerciseKinds = new Set(["quick","rich","generator","builder"]);

export function recordPracticeAttempt(state, payload) {
  const now = payload.now ?? Date.now();
  const isMixed = Boolean(payload.isMixed) || mixedGuidedStep(state, payload.itemId);
  const result = recordAttempt(state, {...payload,isMixed,now}); // exactly once; observation grants no credit
  const id = payload.itemId;
  const pathId = LESSON_INDEX.lessonOf.get(id);
  const step = pathId && getLearningStep(pathId,id);

  if (!state.guided || !step || !exerciseKinds.has(step.kind) || !learningPathById.has(pathId)) return result;
  const outcome = !payload.correct ? "missed"
    : payload.seenSolution || payload.hintLevel > 0 || (step.kind === "generator" && payload.fadingLevel < 3) ? "helped"
    : payload.confidence === "guessed" ? "guessed" : payload.confidence === "unsure" ? "unsure"
    : payload.fadingLevel >= 3 ? "independent" : "correct";
  const guided = activeGuidedItem(state,id);
  notePracticeObservation(state,id,pathId,outcome,now,!payload.confidence);
  const due = state.guided?.reviews?.[id];
  if (!["independent","correct"].includes(outcome)) {
    queueGuidedReview(state,id,pathId,id,now,result.skill?.nextReview);
    // Nur frei lösbare Aufgaben erhalten den Hinweis bis zur passenden Nachprüfung.
    const review = state.guided.reviews[id];
    if (result.hypercorrection && (payload.fadingLevel >= 3 || step.kind === "generator") &&
        review.itemId === id && review.pathId === pathId && now >= review.updatedAt) {
      review.confidentMissAt = review.updatedAt = now;
    }
    // Failing a due review outside a guided session starts a spaced retry,
    // just as submitting and advancing in a guided review does.
    if (!guided && due && !due.resolved && due.dueAt <= now)
      finishGuidedReview(state,id,false,now,{dueAt:result.skill?.nextReview});
  } else if (!guided && due && !due.resolved && !["guessed","unsure"].includes(payload.confidence)) {
    finishGuidedReview(state,id,true,now,{independent:outcome === "independent",variant:payload.variantId || id});
  }
  return result;
}

// Never infer independent work from a legacy counter or schedule a guessed/stale ID.
export function practiceEvidence(state,{pathId=null,courses=null,pendingOnly=false,games=false}={}) {
  return Object.entries(state.guided?.observations || {}).flatMap(([id,obs]) => {

    const path = learningPathById.get(obs.pathId);
    if (!path || LESSON_INDEX.lessonOf.get(id) !== path.id || (pathId && path.id !== pathId) ||
        (courses && !courses.includes(path.courseId)) || !Object.hasOwn(outcomeLabel,obs.outcome)) return [];
    const step = getLearningStep(path.id,id);
    if (!step || !exerciseKinds.has(step.kind)) return [];
    const entry = state.guided.reviews[id];
    const pending = entry && !entry.resolved && entry.itemId === id && entry.pathId === path.id ? entry : null;
    if (pendingOnly && !pending) return [];
    return [{id,pathId:path.id,title:step.title,outcome:obs.outcome,at:obs.at,dueAt:pending?.dueAt ?? null,
      ...(pending?.confidentMissAt ? {confidentMiss:true} : {})}];
  }).sort((a,b) => pendingOnly ? a.dueAt-b.dueAt || b.at-a.at : b.at-a.at);
}
