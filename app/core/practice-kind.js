import { tasks } from "../content/catalog.js";
import { RICH_TASKS } from "../content/catalog.js";
import { getGenerator } from "../content/catalog.js";
import { getLearningBlock } from "../content/catalog.js";
import { quickEvidenceLevel } from "./learning-engine.js";
import { solved } from "./case-identity.js";

export const quickById = new Map(tasks.map(t => [t.id, t]));
export const richById = new Map(RICH_TASKS.map(t => [t.id, t]));
export function isProductionRichTask(rich) {
  return Boolean(rich && (["table-calc"].includes(rich.type) ||
    (rich.type === "cloze" && rich.segments?.some(seg => typeof seg === "object" && seg !== null && !seg.options?.length))));
}

// Die tatsächliche Eingabe entscheidet, nicht die ID. Auswahl, Selbsteinschätzung
// und Sortieren sind Übungen, aber keine frei produzierten Kurztest-Antworten.
export function isProductionTask(id, pathId) {
  const quick = quickById.get(id);
  if (quick) return quickEvidenceLevel(quick) === 3;
  const rich = richById.get(id);
  if (rich) return isProductionRichTask(rich);
  return getLearningBlock(pathId, id)?.check?.type === "number" || Boolean(getGenerator(id));
}

// Aufgaben aus `klausurluecken-*.js` und ausgewählte Klausur-Rechengeneratoren bauen
// aufeinander auf: geführt → Klausurform → neuer Fall.
// Ohne Vorrang gingen sie in großen Pools unter, weil „Heute“ je Thema nur wenige Aufgaben erreicht.
const gapMeta = id => richById.get(id) ?? getGenerator(id);
export const isReady = (state, id) => !gapMeta(id)?.nach || solved(state, gapMeta(id).nach);
export const isOpenGap = (state, id) => Boolean(gapMeta(id)?.vorrang) && !solved(state, id) && isReady(state, id);
// Erst der Einstieg in jedes Teilthema, dann die Fortsetzungen.
// Strukturierte Klausurlücken-Ketten (rt-kl-*) behalten Vorrang vor eigenständigen
// Produktionsfamilien (rt-prod-*), wenn beide gemeinsam im selben Pool offen sind.
export const nextGap = (state, ids) => {
  const open = ids.filter(id => isOpenGap(state, id));
  const kl = open.filter(id => id.startsWith("rt-kl-"));
  const list = kl.length ? kl : open;
  return list.find(id => !gapMeta(id)?.nach) ?? list[0];
};

// Zyklussicherer Ketten-Resolver für offene vorrang-Aufgaben, die noch durch `nach` gesperrt sind:
// liefert den frühesten noch ungelösten, bereits bereiten Vorgänger aus `allowedIds`.
export function nextBlockedGapPredecessor(state, poolIds, allowedIds = poolIds) {
  const allowed = new Set(allowedIds);
  const blocked = poolIds.filter(id => Boolean(gapMeta(id)?.vorrang) && !solved(state, id) && !isReady(state, id));
  const ordered = [
    ...blocked.filter(id => id.startsWith("rt-kl-")),
    ...blocked.filter(id => !id.startsWith("rt-kl-"))
  ];
  for (const startId of ordered) {
    const visited = new Set([startId]);
    let cur = gapMeta(startId)?.nach;
    while (cur && !visited.has(cur) && !solved(state, cur)) {
      visited.add(cur);
      const prev = gapMeta(cur)?.nach;
      if (!prev || solved(state, prev)) {
        if (allowed.has(cur) && isReady(state, cur)) return cur;
        break;
      }
      cur = prev;
    }
  }
  return undefined;
}
