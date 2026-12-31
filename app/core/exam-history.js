// Runs are learner-owned records, not an eviction cache. An explicit restore is
// the only boundary across which old and new histories must not be unioned.
export const examEpoch = state => Number.isSafeInteger(state?.guidedEpoch) && state.guidedEpoch > 0 ? state.guidedEpoch : 0;

// New ordinary drafts have a random ID at creation. Older timed drafts
// have a fixed recorded deadline and exact simulation ID; never conflate
// old untimed drafts by hashing their mutable answers or a course name.
export function sharedExamAttemptId(draft, epoch = 0) {
  if (/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(draft?.sharedAttemptId ?? "")) return draft.sharedAttemptId;
  if (!/^[a-z0-9-]{1,80}$/.test(draft?.sim ?? "") ||
      !Number.isSafeInteger(draft?.deadline) || draft.deadline <= 0) return null;
  return "legacy-timed-" + epoch + "-" + draft.deadline + "-" + draft.sim;
}

const reviewOf = entry => entry?.manual ? entry : entry?.review;

// Rubric edits on different questions are independent. If two devices edit the
// *same* rubric offline, keep one whole ballot (not max per criterion). A
// monotone edit counter, then time and a stable tie break resolve that case.
function newerMark(left,right) {
  if (!Number.isFinite(left?.points) || !left.rubricScores) return false;
  if (!Number.isFinite(right?.points) || !right.rubricScores) return true;
  const revision=(left.markRevision || 0)-(right.markRevision || 0);
  const time=(left.markedAt || 0)-(right.markedAt || 0);
  if (revision || time) return (revision || time)>0;
  const key=v=>JSON.stringify(Object.entries(v.rubricScores).sort(([a],[b])=>a<b?-1:a>b?1:0));
  return key(left)>key(right);
}
function mergeRun(a,b) {
  const preferred=(a.updatedAt ?? a.finished ?? 0)>=(b.updatedAt ?? b.finished ?? 0)?a:b;
  const other=preferred===a?b:a;
  if (!Array.isArray(preferred.results) || !Array.isArray(other.results)) return preferred;
  const byId=new Map(other.results.map(entry=>[entry.id,entry]));
  let delta=0, changed=false;
  const results=preferred.results.map(entry=>{
    const alt=byId.get(entry.id);
    if (!alt || (entry.receipt?.revision ?? null)!==(alt.receipt?.revision ?? null)) return entry;
    const dest=reviewOf(entry), from=reviewOf(alt);
    if (!dest || !newerMark(from,dest)) return entry;
    changed=true;
    delta+=from.points-(Number.isFinite(dest.points)?dest.points:0);
    const ballot={points:from.points,rubricScores:from.rubricScores,markedAt:from.markedAt,markRevision:from.markRevision};
    return entry.manual ? {...entry,...ballot} : {...entry,review:{...entry.review,...ballot}};
  });
  return changed ? {...preferred,results,...(Number.isFinite(preferred.correct)?{correct:preferred.correct+delta}:{})} : preferred;
}

export function mergeExamHistory(local, remote) {
  const generation = Math.max(examEpoch(local), examEpoch(remote));
  const ids = new Map();
  for (const source of [remote, local]) {
    if (examEpoch(source) !== generation || !Array.isArray(source?.runs)) continue;
    for (const run of source.runs) {
      if (!run?.id) continue;
      const prev = ids.get(run.id);
      ids.set(run.id,prev ? mergeRun(run,prev) : run);
    }
  }
  return structuredClone([...ids.values()].sort((a,b) => (a.finished ?? 0) - (b.finished ?? 0) || String(a.id).localeCompare(String(b.id))));
}
