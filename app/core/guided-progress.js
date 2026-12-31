// Kleine, serialisierbare Zustände für Lernwege. Der Lernkern kann Antworten
// zuordnen, ohne Inhalte oder Ansichten importieren zu müssen.
import { mergeComparisonEvidence } from "./comparison-evidence.js";
import { coachDrill, diagnosedCoach } from "./guided-coach.js";
import { hasAnswer } from "./exercise-input.js";
import { caseFamily } from "./case-identity.js";
const idPattern = /^[a-z0-9-]+(?::[a-z0-9-]+){0,2}$/;
const modes = new Set(["pfad", "wiederholen", "karten", "tag"]);
export const MAX_DAY_GOAL_MINUTES = 480;
let activeStep = null;

const validId = (id) => typeof id === "string" && id.length <= 130 && idPattern.test(id) && id !== "constructor" && id !== "prototype";
const timestamp = (value) => Number.isSafeInteger(value) && value >= 0 ? value : 0;
const entries = (value) => value && typeof value === "object" && !Array.isArray(value) ? Object.entries(value) : [];
const day = 86_400_000;
const outcomes = new Set(["missed","helped","guessed","unsure","correct","independent"]);
const isConfirmedObservation = (obs) => Boolean(obs && (obs.outcome === "correct" || obs.outcome === "independent") && !obs.unsaid);
function preferObservation(o, prior) {
  if (o.at !== prior.at) return o.at > prior.at;
  if (o.outcome !== prior.outcome) return o.outcome < prior.outcome;
  if (Boolean(o.unsaid) !== Boolean(prior.unsaid)) return !o.unsaid;
  return o.pathId < prior.pathId;
}
// Only the latest checked answer per mapped task; no second counter or points.
// Old records without observed confidence/help stay exactly as they were.
function observationsOf(raw) {
  return Object.fromEntries(entries(raw).filter(([id,o]) => validId(id) && validId(o?.pathId) &&
      outcomes.has(o.outcome) && timestamp(o.at)).sort(([,a],[,b]) => b.at-a.at).slice(0,750)
    .map(([id,o]) => [id,{pathId:o.pathId, outcome:o.outcome, at:o.at, ...(o.outcome === "correct" && o.unsaid === true ? {unsaid:true} : {})}]));
}
// A review's schedule is mutable; a witnessed, independent retrieval is not.
function retrievalsOf(...sources) {
  const events = new Map();
  for (const list of sources) for (const e of Array.isArray(list) ? list : []) {
    if (validId(e?.variant) && timestamp(e.at)) events.set(e.at + "/" + e.variant, {variant:e.variant,at:e.at});
  }
  return [...events.values()].sort((a,b) => a.at-b.at || (a.variant<b.variant?-1:1)).slice(-8);
}
const epochOf = state => timestamp(state?.guidedEpoch);
export function replaceGuidedEpoch(next, previous, now=Date.now()) {
  return {...next, guidedEpoch:Math.max(timestamp(now),epochOf(previous)+1,epochOf(next)+1)};
}
const comparisonViewKey=/^comparison:(?:[123]:(einmal|folge)|wahl:[0-9]{1,6})$/;
export function comparisonViews(state) {
  return Object.fromEntries(entries(state?.seenSolutions).filter(([id,at])=>comparisonViewKey.test(id)&&timestamp(at)));
}
function preserveSolutionViews(out,sources) {
  const first={}, latest=new Map();
  for (const source of sources) for (const [id,at] of Object.entries(comparisonViews(source))) {
    const kind=comparisonViewKey.exec(id)[1] || "wahl";
    if (!first[kind] || at<first[kind].firstAt) first[kind]={firstAt:at};
    latest.set(id,Math.max(latest.get(id)||0,at));
  }
  if (latest.size) {
    // A legacy comparison reveal is contact, not a pass or miss. Earlier
    // exposure on another device can disqualify an already-recorded "first".
    for (const kind of Object.keys(first)) if (out.guided.comparisonChecks?.[kind]?.firstAt<=first[kind].firstAt) delete first[kind];
    out.guided.comparisonChecks=mergeComparisonEvidence(out.guided.comparisonChecks,first);
  }
  // Keep the existing 400-entry budget. Six fixed old cases cannot be replaced
  // by generating more seeds; the other solutions keep their newest timestamp.
  for (const source of sources) for (const [id,at] of entries(source.seenSolutions)) {
    if (timestamp(at) && !["__proto__","constructor","prototype"].includes(id)) latest.set(id,Math.max(latest.get(id)||0,at));
  }
  const fixed=k=>Number(/^comparison:[123]:(einmal|folge)$/.test(k));
  out.seenSolutions=Object.fromEntries([...latest].sort(([a,x],[b,y])=>fixed(b)-fixed(a)||y-x||(a<b?-1:1)).slice(0,400));
}
// Epoch zero is the entire existing install base. Only an explicit replacement advances
// this boundary; a stale/offline device may never revive pre-replacement evidence.
// Opening a route only creates a plan. A checked step, draft, or partial
// card block is already work, even when the completed-step count is zero.
const isReviewStep = (run, step) => run.mode === "wiederholen" || step.review;
const stringInput = v => typeof v === "string" && v.length <= 20000;
const stringList = v => Array.isArray(v) && v.length <= 200 && v.every(stringInput);
const mapOf = check => v => v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length <= 200 &&
  Object.entries(v).every(([k,x]) => k.length <= 150 && check(x));
const textMap = mapOf(stringInput);
const answerChecks = {
  caseText:stringInput, justification:stringInput, spotStepId:stringInput,
  selectedIndex:Number.isSafeInteger, spotReasonIndex:Number.isSafeInteger, orderItems:stringList,
  matchValues:textMap, clozeValues:textMap, bookingValues:textMap, tableValues:textMap, wfAnswers:textMap, matrixPicks:mapOf(stringList),
  caseChecked:mapOf(v => typeof v === "boolean")
};
function reviewDraftOf(raw) {
  const draft = {at:raw.at};
  for (const [k,check] of Object.entries(answerChecks)) if (check(raw[k])) draft[k] = raw[k];
  if (raw.hintUsed === true) draft.hintUsed = true;
  if (["guessed","unsure","sure"].includes(raw.confidence)) draft.confidence = raw.confidence;
  return draft;
}
export function guidedRunHasWork(run, snapshot) {
  if (!run?.steps?.length) return false;
  if (run.steps.some(step => step.done || step.skipped || step.assisted || step.worked || step.coachPhase > 0 ||
      typeof step.correct === "boolean" || step.confidence)) return true;
  const step = run.steps[0];
  const cp = snapshot?.flashcardSprint;
  if (step.cards?.length && cp?.mode === "tagesplan" && cp.index > 0 &&
      cp.queueIds?.length === step.cards.length && step.cards.every((id, i) => cp.queueIds[i] === id) &&
      (!cp.origin || (cp.origin.key === run.mode + ":" + run.id && cp.origin.startedAt === run.startedAt && cp.origin.index === 0))) return true;
  const draft = isReviewStep(run, step) ? step.reviewDraft : snapshot?.richDrafts?.[step.id];
  if (Object.keys(answerChecks).some(key => hasAnswer(draft?.[key]))) return true;
  const lesson = snapshot?.basicsDone?.[step.id];
  return Boolean(lesson && (lesson.completedAt >= run.startedAt ||
    lesson.attemptDay === run.id.slice(0, 10) ||
    Object.values(lesson.bausteine ?? {}).some(block => (block.again?.at ?? block.at) >= run.startedAt)));
}

export function mergeGuidedSnapshots(a,b) {
  const ae=epochOf(a), be=epochOf(b), epoch=Math.max(ae,be);
  const guided = ae===be ? mergeGuidedProgress(a?.guided,b?.guided, { localState: a, remoteState: b }) : normalizeGuidedProgress((ae>be?a:b).guided);
  const out={...(epoch ? {guidedEpoch:epoch} : {}),guided};
  const sources=[a,b].filter(s=>s && epochOf(s)===epoch);
  preserveSolutionViews(out,sources);
  // Callers spread this result over an older snapshot; omission would leak
  // its cursor into the new generation when a different device reset it.
  if (ae !== be) out.flashcardSprint = structuredClone(sources[0]?.flashcardSprint ?? null);
  // A checkpoint is a receipt for *these exact cards*. A second device can
  // have filtered an unstarted copy to a subset; do not attach the receipt to
  // that shorter copy (or resurrect one whose original block was finished).
  const candidates=sources.map(s=>({s,cp:s.flashcardSprint})).filter(({cp})=>cp?.mode==="tagesplan" &&
    Array.isArray(cp.queueIds) && cp.queueIds.length<=20 && Number.isInteger(cp.index) &&
    cp.index>0 && cp.index<cp.queueIds.length && cp.blockId==="kartenblock:"+cp.queueIds.join(","));
  candidates.sort((x,y)=>(timestamp(y.cp.updatedAt)-timestamp(x.cp.updatedAt)) ||
    y.cp.index-x.cp.index || (String(x.cp.key)<String(y.cp.key)?-1:1));
  let consumed=false;
  const free = sources.map(s=>s.flashcardSprint).filter(cp=>cp && cp.mode!=="tagesplan")
    .sort((a,b)=>timestamp(b.updatedAt)-timestamp(a.updatedAt))[0];
  for (const {s,cp} of candidates) {
    const matches=entries(s.guided?.sessions).filter(([key,run])=>{
      const i=run?.steps?.findIndex(step=>!step.done), step=run?.steps?.[i];
      return i>=0 && (!cp.origin || (cp.origin.key===key && cp.origin.startedAt===run.startedAt && cp.origin.index===i)) &&
        step?.cards?.length===cp.queueIds.length && cp.queueIds.every((id,n)=>validId(id) && step.cards[n]===id);
    });
    if (matches.length!==1) continue;
    const [key,source]=matches[0], dest=guided.sessions[key], index=source.steps.findIndex(step=>!step.done);
    const step=dest?.steps[index];
    if (!step?.cards || dest.startedAt!==source.startedAt || step.id!==source.steps[index].id ||
        dest.steps.slice(0,index).some(v=>!v.done)) continue;
    if ((step.done && !step.skipped) || typeof step.correct==="boolean") { consumed=true; continue; }
    // A real, still open guided block owns the shared slot. Free cursors
    // survive on their own devices. Keep the legacy rule for ambiguous links.
    const activeBlock = cp.origin && cp.key === cp.blockId && !step.done &&
      step.cards.length === cp.queueIds.length && step.cards.every((id,i) => id === cp.queueIds[i]);
    if (free && !activeBlock && timestamp(free.updatedAt)>=timestamp(cp.updatedAt)) { out.flashcardSprint=structuredClone(free); break; }
    const {skipped,done,...open}=step;
    dest.steps[index]={...open,cards:[...cp.queueIds]};
    out.flashcardSprint=structuredClone(cp);
    break;
  }
  if (consumed && !out.flashcardSprint) out.flashcardSprint=free ? structuredClone(free) : null;
  return out;
}
function currentRun(state, id) {
  if (activeStep?.itemId !== id) return null;
  const run = state.guided?.sessions?.[activeStep.key];
  const step = run?.steps?.[activeStep.index];
  return step && !step.done && run.startedAt === activeStep.startedAt ? run : null;
}
export function activeGuidedItem(state, id) {
  return Boolean(currentRun(state, id));
}
// Eine Aufgabe zwischen anderen Themen: Die Person muss den Rechenweg selbst erkennen.
export function mixedGuidedStep(state, id) {
  return currentRun(state, id)?.steps[activeStep.index].mix === true;
}
// Only the current review station owns its answers, never a free practice draft.
export function richReviewSlot(state, id) {
  const run = activeStep?.kind === "rich" && currentRun(state, id);
  if (!run) return null;
  const {key, index} = activeStep, step = run.steps[index];
  return step.id === id && isReviewStep(run, step) ? {key: key + "/" + run.startedAt + "/" + index, run, step} : null;
}
// unsaid: richtig ausgewählt, aber ohne Angabe zur Sicherheit. Das kann geraten sein.
export function notePracticeObservation(state, itemId, pathId, outcome, at, unsaid = false) {
  if (!validId(itemId) || !validId(pathId) || !outcomes.has(outcome) || !timestamp(at) || !state.guided) return;
  const old = state.guided.observations || {};
  if (old[itemId]?.at > at) return;
  state.guided.observations = observationsOf({...old,[itemId]:{pathId,outcome,at,
    unsaid: unsaid && !isConfirmedObservation(old[itemId])}});
}

export function normalizeGuidedProgress(raw, basicsDone) {
  const sessions = Object.fromEntries(entries(raw?.sessions).filter(([key, run]) =>
    validId(key) && modes.has(run?.mode) && validId(run.id) && key === run.mode + ":" + run.id && Array.isArray(run.steps)
  ).slice(0, 750).map(([key, run]) => {
    const steps = run.steps.filter((step) => validId(step?.id)).slice(0, 14).map((step) => ({
      id: step.id,
      ...(coachDrill(step.sourceCoach)?.match(step.id) ? {sourceCoach:step.sourceCoach} : {}),
      ...(coachDrill(step.coach) ? {coach:step.coach,coachPhase:[0,1,2].includes(step.coachPhase) ? step.coachPhase : 0} : {}),
      ...(Array.isArray(step.cards) ? { cards: step.cards.filter(validId).slice(0, 20) } : {}),
      ...(Number.isInteger(step.seed) && step.seed >= 100 && step.seed <= 9999 ? { seed: step.seed } : {}),
      ...([0, 1, 2, 3].includes(step.level) ? { level: step.level } : {}),
      ...(validId(step.path) ? { path: step.path } : {}),
      ...(validId(step.review) ? { review: step.review } : {}),
      ...(!step.done && !step.coach && isReviewStep(run, step) && timestamp(step.reviewDraft?.at) ? {reviewDraft:reviewDraftOf(step.reviewDraft)} : {}),
      ...(step.triage ? { triage: true, ...(step.examFormat === true ? {examFormat:true} : {}) } : {}),
      ...(["sure","guessed","unsure"].includes(step.confidence) ? { confidence: step.confidence } : {}),
      ...(timestamp(step.retryAt) ? {retryAt: step.retryAt} : {}),
      ...(step.mix ? { mix: true } : {}),
      ...(step.recall ? { recall: true } : {}),
      ...(Number.isInteger(step.variant) && step.variant > 0 && step.variant <= 9 ? { variant: step.variant } : {}),
      ...(step.worked ? { worked: true } : {}),
      ...(step.fresh ? { fresh: true } : {}),
      ...(step.probe ? { probe: true } : {}),
      ...(step.done ? { done: true, ...(timestamp(step.doneAt) ? { doneAt: step.doneAt } : {}) } : {}),
      ...(step.skipped ? { skipped: true } : {}),
      ...(typeof step.correct === "boolean" ? { correct: step.correct } : {}),
      ...(Array.isArray(step.diagnostics) ? {diagnostics:step.diagnostics.filter(c => typeof c === "string" && /^ERROR_[A-Z_]{1,60}$/.test(c)).slice(0,4)} : {}),
      ...(step.assisted ? { assisted: true } : {})
    }));
    return [key, { mode: run.mode, id: run.id, startedAt: timestamp(run.startedAt), updatedAt: timestamp(run.updatedAt),
      ...(Number.isInteger(run.budget) && run.budget > 0 && run.budget <= 60 ? { budget: run.budget } : {}),
      ...(run.mode === "tag" && timestamp(run.replannedFrom) && run.replannedFrom < run.startedAt ? { replannedFrom:run.replannedFrom } : {}),
      ...(run.mode === "tag" && Number.isInteger(run.goal) && run.goal > 0 && run.goal <= MAX_DAY_GOAL_MINUTES && typeof run.goalBasis === "string" && run.goalBasis.length <= 400
        ? { goal: run.goal, goalBasis: run.goalBasis } : {}), steps }];
  }));
  const reviews = Object.fromEntries(entries(raw?.reviews).filter(([key, value]) =>
    validId(key) && validId(value?.pathId) && validId(value?.itemId)
  ).slice(0, 750).map(([key, value]) => [key, {
    pathId: value.pathId, itemId: value.itemId, dueAt: timestamp(value.dueAt), updatedAt: timestamp(value.updatedAt),
    rounds: Number.isInteger(value.rounds) ? Math.min(5, Math.max(0, value.rounds)) : 0,
    ...(timestamp(value.refreshAt) ? {refreshAt:value.refreshAt} : {}),
    ...(timestamp(value.reviewPassedAt) ? {reviewPassedAt:value.reviewPassedAt} : {}),
    ...(!value.resolved && key === value.itemId && timestamp(value.confidentMissAt) &&
      value.confidentMissAt <= timestamp(value.updatedAt) && value.confidentMissAt >= timestamp(value.reviewPassedAt)
      ? {confidentMissAt:value.confidentMissAt} : {}),
    ...(value.applied ? { applied: true } : {}),
    ...(Array.isArray(value.retrievals) ? { retrievals: retrievalsOf(value.retrievals) } : {}),
    ...(value.resolved ? { resolved: true } : {})
  }]));
  // Ältere Lernstände enthalten die offenen Bausteine bereits in der Lektion.
  for (const [pathId, lesson] of entries(basicsDone)) {
    if (!validId(pathId)) continue;
    for (const [itemId, block] of entries(lesson?.bausteine)) {
      if (!validId(itemId) || block?.correct !== false || !timestamp(block.at)) continue;
      const key = pathId + ":" + itemId;
      reviews[key] ??= { pathId, itemId, dueAt: block.at + day, updatedAt: block.at, rounds: 0 };
    }
  }
  const observations = observationsOf(raw?.observations);
  const comparisonChecks = mergeComparisonEvidence(raw?.comparisonChecks);
  return { sessions, reviews, ...(Object.keys(comparisonChecks).length ? {comparisonChecks} : {}), ...(Object.keys(observations).length ? {observations} : {}) };
}

export function mergeGuidedProgress(local, remote, { localState, remoteState } = {}) {
  const a = normalizeGuidedProgress(local);
  const b = normalizeGuidedProgress(remote);
  const merge = (old, incoming, isRun = false) => {
    const merged = { ...old };
    for (const [key, value] of Object.entries(incoming)) {
      const prior = merged[key];
      if (!prior || value.updatedAt > prior.updatedAt) merged[key] = value;
      if (!isRun && prior) {
        // Equal clocks: prefer a witnessed failure to an apparent success, then
        // tie-break deterministically so A+B and B+A have the same schedule.
        const tie = v => JSON.stringify([v.refreshAt||0, v.rounds, v.dueAt, v.itemId, !!v.resolved]);
        const latest = prior.updatedAt===value.updatedAt ? ((prior.refreshAt||0)!==(value.refreshAt||0)
          ? ((prior.refreshAt||0)>(value.refreshAt||0)?prior:value) : (tie(prior)>tie(value)?prior:value)) : merged[key];
        const successes=retrievalsOf(prior.retrievals,value.retrievals);
        const passAt=Math.max(prior.reviewPassedAt||0,value.reviewPassedAt||0);
        const missAt=Math.max(prior.refreshAt||0,value.refreshAt||0);
        const record={...latest};
        delete record.refreshAt;
        if (missAt && missAt>=passAt) record.refreshAt=missAt;
        if (passAt) record.reviewPassedAt=passAt;
        const cause = Math.max(prior.confidentMissAt||0,value.confidentMissAt||0);
        if (cause && cause >= passAt && !record.resolved && prior.pathId === value.pathId &&
            prior.itemId === value.itemId) record.confidentMissAt = cause;
        else delete record.confidentMissAt;
        if (successes.length || prior.retrievals || value.retrievals) record.retrievals=successes;
        if (prior.applied || value.applied) record.applied=true;
        merged[key]=record;
      }
      // A resize must not hide work that arrived from another tab/device
      // on the earlier version of the same unit.
      if (isRun && prior && value.mode === "tag" && value.startedAt !== prior.startedAt &&
          (value.replannedFrom ?? value.startedAt) === (prior.replannedFrom ?? prior.startedAt)) {
        const here = guidedRunHasWork(value, localState);
        const there = guidedRunHasWork(prior, remoteState);
        if (here !== there) merged[key] = here ? value : prior;
      }
      if (!isRun || !prior || value.startedAt !== prior.startedAt || value.steps.length !== prior.steps.length) continue;
      if (value.steps.some((step, index) => step.id !== prior.steps[index].id)) continue;
      merged[key] = {
        ...merged[key],
        steps: merged[key].steps.map((step, index) => {
          const other = merged[key] === prior ? value.steps[index] : prior.steps[index];
          if (step.coach !== other.coach && (step.coach || other.coach)) {
            const ordinary=step.coach ? other : step, coached=step.coach ? step : other;
            // Another device may already have answered the original exercise:
            // never turn that answer into a coach attempt or erase it.
            const chosenOnFailedSource = coached.correct === false && ordinary.correct === false;
            return ordinary.done || (!chosenOnFailedSource && (typeof ordinary.correct==="boolean" || ordinary.assisted)) ? ordinary : coached;
          }
          if (step.coach && step.coach === other.coach) {
            const completed = step.done ? step : other.done ? other : step;
            return {...completed,coachPhase:Math.max(step.coachPhase||0,other.coachPhase||0)};
          }
          const picked=(!step.done && other.done) || (typeof step.correct !== "boolean" && typeof other.correct === "boolean") ? other : step;
          const peer=picked===step?other:step;
          const a = picked.reviewDraft, b = peer.reviewDraft;
          const newer = b && (!a || b.at > a.at || (a.at === b.at && JSON.stringify(b) > JSON.stringify(a)));
          return {...picked,...(newer ? {reviewDraft:b} : {}),...(picked.triage && peer.examFormat ? {examFormat:true}:{}),
            ...(!picked.sourceCoach && picked.correct===false && peer.correct===false && peer.sourceCoach &&
              JSON.stringify(picked.diagnostics)===JSON.stringify(peer.diagnostics) ? {sourceCoach:peer.sourceCoach}:{})};
        })
      };
    }
    return merged;
  };
  const observations = {...b.observations};
  for (const [id,o] of entries(a.observations)) {
    const prior = observations[id];
    const chosen = !prior || preferObservation(o, prior) ? o : prior;
    observations[id] = chosen.unsaid && (isConfirmedObservation(o) || isConfirmedObservation(prior))
      ? { pathId: chosen.pathId, outcome: chosen.outcome, at: chosen.at }
      : chosen;
  }
  return normalizeGuidedProgress({ observations, comparisonChecks: mergeComparisonEvidence(a.comparisonChecks,b.comparisonChecks), sessions: merge(b.sessions, a.sessions, true), reviews: merge(b.reviews, a.reviews) });
}

export function setGuidedAttemptTarget(target) {
  activeStep = target;
}

export function noteGuidedCoachDiagnosis(state,itemId,results) {
  if (!activeGuidedItem(state,itemId)) return;
  const step = state.guided.sessions[activeStep.key].steps[activeStep.index];
  const kind = step.correct === false ? diagnosedCoach(itemId,results) : null;
  if (kind) step.sourceCoach = kind;
  else delete step.sourceCoach;
}

export function noteGuidedAttempt(state, { itemId, correct, hintLevel, fadingLevel = 3, confidence, nextReview, diagnosticCodes = [], now }) {
  if (!activeStep || activeStep.itemId !== itemId) return;
  const session = state.guided?.sessions[activeStep.key];
  const step = session?.steps[activeStep.index];
  if (!step || step.done || session.startedAt !== activeStep.startedAt) return;
  // Selbst gelöst bleibt selbst gelöst: Eine freiwillige zweite Runde ist keine Hilfe.
  if (step.correct === true && !step.assisted && correct) {
    session.updatedAt = now;
    return;
  }
  // Eine Korrektur nach sichtbarer Lösung bleibt eine Wiederholung mit Hilfe.
  const alreadyMissed = typeof step.correct === "boolean" || step.assisted;
  step.correct = correct;
  delete step.sourceCoach;
  if (!correct && diagnosticCodes.length) step.diagnostics = [...new Set(diagnosticCodes)].filter(c => typeof c === "string" && /^ERROR_[A-Z_]{1,60}$/.test(c)).slice(0,4);
  else delete step.diagnostics;
  if (["sure", "unsure", "guessed"].includes(confidence)) step.confidence = confidence;
  else delete step.confidence;
  if (nextReview > now) step.retryAt = nextReview;
  step.assisted = Boolean(hintLevel > 0 || (activeStep.kind === "generator" && fadingLevel < 3) || alreadyMissed);
  session.updatedAt = now;
}

export function queueGuidedReview(state, key, pathId, itemId, now = Date.now(), retryAt = null) {
  const reviews = state.guided.reviews;
  const prior = reviews[key];
  const dueAt = Math.min(now + day, retryAt > now ? retryAt : Infinity);
  if (prior && !prior.resolved && (key === pathId || prior.dueAt <= dueAt)) return;
  reviews[key] = { pathId, itemId, dueAt, updatedAt: now, rounds: 0, ...(prior?.applied ? {applied: true} : {}),
    ...(prior?.retrievals ? {retrievals:retrievalsOf(prior.retrievals)} : {}),
    ...(prior?.reviewPassedAt ? {reviewPassedAt:prior.reviewPassedAt} : {}),
    ...(prior?.confidentMissAt && prior.pathId === pathId && prior.itemId === itemId ? {confidentMissAt:prior.confidentMissAt} : {}),
    ...(prior?.refreshAt ? {refreshAt:prior.refreshAt} : {}) };
}

export function finishGuidedReview(state, key, success, now = Date.now(), evidence = {}) {
  const entry = state.guided.reviews[key];
  if (!entry || entry.resolved || entry.dueAt > now) return;
  if (success && entry.confidentMissAt && !evidence.independent && !evidence.unaidedCheck) return;
  const rounds = success ? Math.min(5, entry.rounds + 1) : 0;
  // Eine verpasste Aufgabe gilt erst nach zwei Treffern mit Abstand als sicher.
  // Themen-Wiederholungen laufen weiter, nur in größeren Abständen.
  // Ein aktueller Fehler widerlegt nicht, dass die frühere Anwendung gelungen ist.
  if (!success) entry.refreshAt = now;
  else { entry.reviewPassedAt = now; delete entry.refreshAt; delete entry.confidentMissAt; }
  if (success && evidence.independent && validId(evidence.variant) && (evidence.spaced || now - entry.updatedAt >= 0.75 * day)) {
    // In lesson reviews reuse the first proof key of the same case. The exact
    // submission stays in observations; never rewrite older retrievals.
    const family = caseFamily(evidence.variant);
    const variant = key === entry.pathId
      ? entry.retrievals?.find(r => caseFamily(r.variant) === family)?.variant ?? family
      : evidence.variant;
    entry.retrievals = retrievalsOf(entry.retrievals, [{ variant, at: now }]);
  }
  const interval = [1, 3, 7, 14, 30, 45][rounds] * day;
  Object.assign(entry, { rounds, dueAt: !success && evidence.dueAt > now ? Math.min(evidence.dueAt, now + interval) : now + interval, updatedAt: now,
    resolved: success && key !== entry.pathId && rounds >= 2 });
}
