// Eingaben vor der Abgabe gehören in diesen Tab, nicht ins Lernkonto oder in die Wertung.
const key = (account, id) => "lernraum-lesson-input-v1:" + JSON.stringify([account ?? null, id]);
const shape = c => JSON.stringify([c.type, c.revision ?? null, c.prompt, c.options ?? null, c.unit ?? null]);
const confidences = ["sure", "unsure", "guessed"];

function phase(saved, block) {
  const entry = saved?.bausteine?.[block.id], check = block.check;
  if (!entry) return saved?.retry?.[block.id] ? "retry" : "new";
  const last = entry.again ?? entry, current = !check.revision || last.checkRevision === check.revision;
  // In der Wiederholung schon gelöst: Dann gibt es keine Korrektur mehr, nur einen neuen Versuch.
  const recalled = Number.isSafeInteger(entry.recallCorrectAt) && entry.recallCorrectAt > 0;
  if (!entry.again && !entry.correct && !recalled && current && check.type === "number" && check.wrongHint) return "correct:" + entry.at;
  return "again:" + last.at;
}

const valid = (check, v) => check.type === "number"
  ? typeof v === "string" && v.length > 0 && v.length <= 128
  : check.type === "choice" && Number.isInteger(v) && v >= 0 && v < check.options.length;

function entries(k) {
  try {
    const data = JSON.parse(sessionStorage.getItem(k));
    return Array.isArray(data) ? data.filter(row => row && typeof row === "object") : [];
  } catch { return []; }
}

export function readPathDraft(account, id, blocks, saved, epoch = 0, blockId = null) {
  for (const draft of entries(key(account, id)).reverse()) {
    if (draft.epoch !== epoch || (blockId !== null && draft.block !== blockId)) continue;
    const block = blocks.find(b => b.id === draft.block);
    if (!block?.check || typeof draft.phase !== "string" || draft.phase !== phase(saved, block)) continue;
    if (draft.shape !== shape(block.check) || !valid(block.check, draft.value)) continue;
    if (draft.confidence !== null && !confidences.includes(draft.confidence)) continue;
    return draft;
  }
  return null;
}

export function writePathDraft(account, id, block, saved, epoch, value, confidence = null) {
  const attempt = phase(saved, block);
  if (!attempt) return;
  if (!valid(block.check, value)) { clearPathDraft(account, id, block.id); return; }
  const k = key(account, id);
  const rows = entries(k).filter(row => row.block !== block.id && row.epoch === epoch);
  rows.push({ block:block.id, phase:attempt, shape:shape(block.check), epoch, value,
    confidence:confidences.includes(confidence) ? confidence : null });
  try { sessionStorage.setItem(k, JSON.stringify(rows)); } catch { /* Auch ohne Tab-Speicher weiterlernen. */ }
}

export function clearPathDraft(account, id, blockId = null) {
  const k = key(account, id);
  const rows = blockId === null ? [] : entries(k).filter(row => row.block !== blockId);
  try {
    if (rows.length) sessionStorage.setItem(k, JSON.stringify(rows));
    else sessionStorage.removeItem(k);
  } catch { /* Für den Lernfortschritt ist der Tab-Speicher nicht erforderlich. */ }
}
