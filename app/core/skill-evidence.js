// Shared by the personal learning view and the server-side, opt-in league snapshot.
import { SKILL_GRAPH } from "../content/catalog.js";

const DAY_MS = 86400000;

export function getRetrievability(skillState, now = Date.now()) {
  if (!skillState || !skillState.lastReview || skillState.level === 0) return 0;
  const elapsedDays = Math.max(0, (now - skillState.lastReview) / DAY_MS);
  const stability = Math.max(0.25, Number(skillState.stability || 1));
  return Math.pow(1 + elapsedDays / (9 * stability), -1);
}
export function displaySkillLevel(skill, now) {
  const level = Number(skill?.level) || 0;
  if (level >= 3 && skill.lastReview && getRetrievability(skill, now) < 0.45) return Math.max(2, level - 1);
  return level;
}
export function secureSkillCount(snapshot, now) {
  return SKILL_GRAPH.filter(s => displaySkillLevel(snapshot?.skills?.[s.id], now) >= 3).length;
}

// Lernliga: ein Punkt je selbst richtig gelöster Aufgabe und je fünf gewusster Karten.
// Tage von vor der getrennten Zählung (ohne `cards`) nennen Aufgaben und Karten in einer
// Summe; dort begrenzt die Zahl der Versuche die Punkte.
const CARDS_PER_POINT = 5;
const whole = value => Math.max(0, Math.floor(Number(value) || 0));
function dayPoints(entry) {
  const recalled = whole(entry?.retrievalDone), points = cards => Math.floor(cards / CARDS_PER_POINT);
  if (entry?.cards != null) {
    const cards = Math.min(recalled, whole(entry.cards));
    return { items: recalled - cards + points(cards), cards };
  }
  if (entry?.retrievalDone != null) {
    const items = Math.min(whole(entry.itemsDone), recalled);
    return items ? { items, cards: 0 } : { items: points(recalled), cards: recalled };
  }
  return { items: Object.entries(entry?.completed ?? {}).filter(([id, done]) =>
    done === true && id !== "cards" && !/^(kartenblock|kartensprint|zugmodus|card-block|together-card):/.test(id)).length, cards: 0 };
}
export function leagueDays(dailyLog, fromIso) {
  const days = {};
  for (const [day, entry] of Object.entries(dailyLog && typeof dailyLog === "object" ? dailyLog : {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < fromIso) continue;
    const { items, cards } = dayPoints(entry);
    const sessions = Object.keys(entry?.completed ?? {}).some(key => key.startsWith("together-card:") || key.startsWith("together:")) ? 1 : 0;
    if (items || cards) days[day] = { items, cards, sessions };
  }
  return days;
}
