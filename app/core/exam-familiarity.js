import { caseIds } from "./case-identity.js";

// An explicit attempt is evidence of prior exposure, not evidence of mastery.
// Unanswered, unseen or unrecorded are not interchangeable. Never change grading.
const canonical = id => typeof id === "string" ? id.replace(/^rt:/,"") : "";
export function previouslyAttemptedExamItems(state, ids) {
  const prior = new Set();
  for (const run of state?.runs || []) for (const result of run.results || []) {
    if (result.answered === true || result.autoAnswered === true || result.review?.answered === true ||
      (result.answered == null && Array.isArray(result.values) && result.values.some(v => typeof v === "string" ? !!v.trim() : Number.isFinite(v)))) prior.add(canonical(result.id));
  }
  return ids.filter(id => {
    const key = canonical(id);
    return key && caseIds(key).some(item => prior.has(item) || state?.guided?.observations?.[item]?.at > 0 ||
      state?.records?.[item]?.attempts > 0 || state?.records?.[item]?.lastAttempt > 0);
  });
}

// A submitted blank can expose the whole solution. This is intentionally a broader
// question than 'previously attempted'; keep those facts distinct in the UI.
export function examExposure(state, ids, {before=Infinity, excludeRun="", historical=false}={}) {
  const submitted=new Set();
  for (const run of state?.runs || []) {
    if (run.id===excludeRun || !(run.finished < before)) continue;
    for (const entry of run.results || []) submitted.add(canonical(entry.id));
  }
  const exact=ids.filter(id=>{
    const key=canonical(id);
    return key && (historical ? [key] : caseIds(key)).some(item => submitted.has(item) || ["rich:","task:"].some(prefix=>{
      const at=state?.seenSolutions?.[prefix+item];
      return Number.isFinite(at) && at>0 && at<before;
    }));
  });
  const available=new Set(exact);
  const worked=!historical && before===Infinity ? previouslyAttemptedExamItems(state,ids).filter(id=>!available.has(id)) : [];
  return {available:exact,worked};
}

// Freeze pre-scoring evidence with new runs. Do not use mutable practice stats
// to infer what the learner had seen before an older submission.
export function resultExamExposure(state, run, ids) {
  const snapshot=run?.priorExposure;
  if (!Array.isArray(snapshot?.available) || !Array.isArray(snapshot?.worked)) {
    return examExposure(state,ids,{before:run?.finished,excludeRun:run?.id,historical:true});
  }
  const available=ids.filter(id=>snapshot.available.includes(id));
  return {available,worked:ids.filter(id=>!available.includes(id) && snapshot.worked.includes(id))};
}
