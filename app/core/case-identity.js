// Only the point weights or the input form differ. A shared title, prompt or method alone is
// NOT sufficient. Keep both source IDs in links, drafts, receipts and history.
// Freitext-Fassung → Fassung mit geprüften Feldern: gleiche Zahlen, gleiche Lösung.

const pairs = [];
const currentOf = new Map(pairs.map(([current, old]) => [old, current]));
const pairOf = new Map(pairs.map(pair => [pair[0], pair]));
export const caseFamily = id => currentOf.get(id) ?? id;
export const caseIds = id => pairOf.get(caseFamily(id)) ?? [id];

const last = (s,id) => Math.max(s.guided?.observations?.[id]?.at || 0, s.records?.[id]?.lastAttempt || 0);
export const latestCaseId = (s,id) => {
  const old = pairOf.get(id)?.[1];
  return old && last(s,old) > last(s,id) ? old : id;
};
export const lastPractice = (s,id) => last(s,latestCaseId(s,id));

export const solvedExact = (state, id) => {
  const latest = state.guided?.observations?.[id];
  if (latest) return latest.outcome === "independent" || latest.outcome === "correct";
  // Ältere Lernstände kennen eine gelöste Baukasten-Aufgabe nur aus der Werkstatt.
  if (state.records?.[id]?.latestCorrect || state.workshop?.["baukasten/" + id]?.solved) return true;
  const levels = state.generatorHistory?.[id]?.solvedByLevel;
  if (!levels) return false;
  for (const k in levels) {
    if (levels[k] > 0) return true;
  }
  return false;
};
export const solved = (state, id) => solvedExact(state, latestCaseId(state,id));
