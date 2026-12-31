// Distinguish an unseen decision structure from an unaided, delayed reapplication.
// The existing comparison already grades method, two calculations and decision.
export const comparisonTopic = "optional-comparison";
const day = 86400000;
const oldKinds = ["einmal","folge"];
const kinds = [...oldKinds,"wahl"];
export const reassessmentBase = 100000;
const reassessmentRange = 800000;
const recheckDelay = 7 * day;
export const isReassessment = seed => Number.isSafeInteger(seed) && seed >= reassessmentBase && seed < reassessmentBase + reassessmentRange;
const validTime = t => Number.isSafeInteger(t) && t > 0 && t < 8e15;
const owns = (r,k) => r && Object.hasOwn(r,k);
export function mergeComparisonEvidence(...inputs) {
  const out={};
  for (const kind of kinds) {
    const rows=inputs.filter(raw=>owns(raw,kind)).map(raw=>raw[kind]).filter(r=>validTime(r?.firstAt));
    if (!rows.length) continue;
    const firstAt=Math.min(...rows.map(r=>r.firstAt));
    const first=rows.filter(r=>r.firstAt===firstAt);
    // If divergent devices saw this structure first, only the earliest observation counts.
    // In a tie choose the conservative result. Never upgrade a known example into transfer.
    const proof=first.every(r=>r.proof === true);
    const latest=(key)=>Math.max(0,...rows.map(r=>validTime(r[key])&&r[key]>=firstAt?r[key]:0));
    // This separate observation is not first-contact transfer. Never restore it from an old pass.
    const recheckAt=kind==="wahl" ? latest("recheckAt") : 0;
    out[kind]={firstAt,...(recheckAt>=firstAt+recheckDelay && latest("passAt")>=recheckAt ? {recheckAt} : {}),...(proof?{proof:true}:{}),...(latest("missAt")?{missAt:latest("missAt")}:{}),...(latest("passAt")?{passAt:latest("passAt")}: {})};
  }
  return out;
}

function previousApplication(state, now) {
  const review = state.guided?.reviews?.[comparisonTopic];
  const dates = [
    ...(review?.retrievals || []).map(x=>x.at),
    ...Object.values(state.guided?.observations || {}).filter(o=>o.pathId===comparisonTopic && o.outcome==="independent").map(o=>o.at),

  ].filter(t=>validTime(t)&&t<=now-day);
  return dates.length ? Math.min(...dates) : 0;
}
function hasSeenStructure(state,kind) {
  return [1,2,3].some(scale=>validTime(state.seenSolutions?.["comparison:"+scale+":"+kind]));
}
export function comparisonStatus(state) {
  const rows=mergeComparisonEvidence(state.guided?.comparisonChecks);
  return {reapplied:!!rows.wahl?.recheckAt,proof:Object.values(rows).some(r=>r.proof),
    refresh:Object.values(rows).some(r=>r.missAt && r.missAt>=(r.passAt || 0))};
}
// Primarily a test for a new decision structure, and never an exam readiness grade.

// A fresh offer, not the same numbers with a new identifier. The scenario key is
// the generating seed; exposed cases stay in the normal seen-solutions ledger.
function freshOffer(state,now) {
  const offset=Math.floor(now/day)*29 % reassessmentRange;
  const seen=state.seenSolutions || {};
  for(let i=0;i<=Object.keys(seen).length;i++) {
    const n=(offset+i)%reassessmentRange;
    if (!owns(seen,"comparison:wahl:"+n)) return reassessmentBase+n;
  }
  return null;
}
function lastContact(state,rows) {
  const seen=Object.entries(state.seenSolutions || {}).filter(([k,t])=>k.startsWith("comparison:")&&validTime(t)).map(([,t])=>t);
  return Math.max(0,...seen,...Object.values(rows).map(r=>Math.max(r.firstAt,r.passAt || 0,r.missAt || 0)));
}
export function retryComparison(state, now=Date.now()) {
  const rows=mergeComparisonEvidence(state.guided?.comparisonChecks);
  const kind=kinds.filter(k=>rows[k]?.missAt && rows[k].missAt >= (rows[k].passAt || 0))
    .sort((a,b)=>rows[b].missAt-rows[a].missAt)[0];
  if (!kind) return null;
  if (kind==="wahl") return freshOffer(state,now);
  const parity=oldKinds.indexOf(kind);
  const seeds=[0,2,4].map(n=>n+parity);
  return seeds.sort((a,b)=>(state.seenSolutions?.["comparison:"+(1+Math.floor(a/2))+":"+kind] || 0) -
    (state.seenSolutions?.["comparison:"+(1+Math.floor(b/2))+":"+kind] || 0))[0];
}
export function nextComparison(state,now=Date.now()) {
  if (!previousApplication(state,now)) return null;
  const rows=mergeComparisonEvidence(state.guided?.comparisonChecks);
  const last=lastContact(state,rows);
  if (now-last < day || Object.values(rows).some(r=>r.proof || r.recheckAt)) return null;
  const seed=Math.floor(now/day)%6;
  for (const value of [seed, seed^1]) {
    const kind=oldKinds[value%2];
    if (!rows[kind] && !hasSeenStructure(state,kind)) return value;
  }
  return now-last>=recheckDelay ? freshOffer(state,now) : null;
}
export function recordComparisonEvidence(state,c,r,now=Date.now(),practiceOnly=false) {
  if (!state.guided || !validTime(now) || typeof c?.twice!=="boolean" ||
      !Array.isArray(r?.correct) || r.correct.length!==4 || !r.correct.every(x=>typeof x==="boolean")) return;
  const kind=c.kind==="wahl" ? "wahl" : oldKinds[Number(c.twice)], passed=r.correct.every(Boolean) && r.all===true;
  const prior=mergeComparisonEvidence(state.guided.comparisonChecks);
  const last=lastContact(state,prior);
  const independent=passed && !practiceOnly && !!previousApplication(state,now) && !owns(state.seenSolutions,c.variant);
  const known=kind==="wahl" ? Object.keys(state.seenSolutions || {}).some(k=>k.startsWith("comparison:wahl:")) : hasSeenStructure(state,kind);
  const proof=independent && now-last>=day && !prior[kind] && !known;
  // Subsequent independent decisions with a fresh optional offer can document
  // reapplication after a week, but can never rewrite the first-contact verdict.
  const reapplied=independent && kind==="wahl" && prior.wahl && now-last>=recheckDelay;
  const observation={firstAt:now,...(reapplied?{recheckAt:now}:{}),...(proof?{proof:true}:{}),[passed?"passAt":"missAt"]:now};
  state.guided.comparisonChecks=mergeComparisonEvidence(prior,{[kind]:observation});
}
