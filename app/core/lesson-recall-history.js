// Nur echte, getrennte Wiederholungsnachweise sichern. Keine Neubewertung aus der
// heutigen Frage; Auswahl, Eingabe, Sicherheit und Erstzeit gehören zum selben Versuch.
const epoch = s => Number.isSafeInteger(s?.guidedEpoch) ? s.guidedEpoch : 0;
const own = (map, key) => Object.hasOwn(map ?? {}, key) ? map[key] : undefined;
const valid = r => r?.correct === false && Number.isSafeInteger(r.at) && r.at > 0 &&
  Number.isSafeInteger(r.recallCorrectAt) && r.recallCorrectAt >= r.at;
const same = (a,b) => ["at","checkRevision","checkChoice","picked","value","confidence"].every(k => a[k] === b[k]);
const plain = v => v !== null && typeof v === "object" && !Array.isArray(v);
// „Nochmal beantwortet“ gehört zum ersten Versuch: Die neuere Antwort gilt, bei gleicher Zeit die richtige.
export function mergeAgain(a, b, firstAt = 0) {
  const best = [a,b].filter(x => plain(x) && Number.isFinite(x.at) && x.at >= firstAt)
    .sort((p,q) => q.at - p.at || Number(q.correct === true) - Number(p.correct === true))[0];
  return best ? structuredClone(best) : null;
}
// target is already the chosen snapshot. Preserve only a better-known original
// with a witnessed recall, never a proof for a different revision or new attempt.
export function preserveLessonRecalls(target, witness) {
  let out=target?.basicsDone;
  if (!witness || epoch(target)!==epoch(witness)) return out;
  for (const [lesson,src] of Object.entries(witness.basicsDone ?? {})) {
    const chosen=own(out,lesson);
    let blocks=chosen?.bausteine;
    for (const [id,r] of Object.entries(src?.bausteine ?? {})) {
      if (!valid(r) || own(chosen?.retry,id)) continue;
      const cur=own(blocks,id);
      // A newer revision or another answer is its own record. An old open tab
      // can, however, flip only the grade of this exact old input.
      if (cur && (!same(cur,r) || (valid(cur) && cur.recallCorrectAt >= r.recallCorrectAt))) continue;
      const next={...r}, again=mergeAgain(cur?.again,r.again,r.at);
      if (again) next.again=again; else delete next.again;
      blocks={...blocks,[id]:next};
    }
    if (blocks!==chosen?.bausteine) out={...out,[lesson]:{...chosen,bausteine:blocks}};
  }
  return out;
}
