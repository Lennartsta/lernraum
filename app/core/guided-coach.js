// A diagnosis is only meaningful in its source task. Do not prescribe a repair
// for a broad code such as BASE_CONFUSION or an unrecognised wrong number.
import {drills} from "../content/catalog.js";
export const coachDrill = id => Object.hasOwn(drills,id) ? drills[id] : null;

export function diagnosedCoach(itemId,results) {
  const r=(results??[]).find(step=>step.status==="incorrect");
  if (!r) return null;

  return Object.keys(drills).find(id => drills[id].match(itemId) && drills[id].code === r.diagnostic?.code) ?? null;
}
export function proposedCoach(ctx) {
  const {step,path,run,index}=ctx??{};
  if (!path || !step || step.correct!==false || step.coach || !["pfad","tag"].includes(run?.mode)) return null;
  const raw=run.steps[index];
  if (!raw || raw.done || raw.skipped || raw.coach || raw.correct!==false) return null;
  const kind = coachDrill(raw.sourceCoach)?.match(step.id) ? raw.sourceCoach :
    Object.keys(drills).find(id=>drills[id].code && drills[id].match(step.id) && raw.diagnostics?.includes(drills[id].code));
  return kind && !run.steps.some(s=>s.coach===kind) ? kind : null;
}

// A real short plan often ends with a protected card block. Offer a voluntary
// two-minute detour on the answered exercise itself; never rewrite that block.
export function getCoachPlacement(ctx) {
  if (!proposedCoach(ctx)) return null;
  const {path,run,index,steps}=ctx;
  const next=steps[index+1], slot=run.steps[index+1];
  return next && slot && !ctx.nextHasWork && next.path===path.id && next.minutes>=2 &&
    ["quick","rich","generator","builder","recall"].includes(next.kind) &&
    !slot.done && !slot.skipped && !slot.review && !slot.probe && !slot.triage &&
    !slot.coach && !slot.assisted && typeof slot.correct!=="boolean" ? "replace" : "extra";
}
