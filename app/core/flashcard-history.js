// An FSRS record is the result of a sequence, not a set of independent counters.
// Compare whole branches. Never add reps or mix a deadline with another branch's parameters.
export const flashcardEpoch = snapshot => Number.isSafeInteger(snapshot?.guidedEpoch) &&
  snapshot.guidedEpoch > 0 ? snapshot.guidedEpoch : 0;

const validKey = id => !["__proto__", "constructor", "prototype"].includes(id);
const isRecord = value => Boolean(value && typeof value === "object" && !Array.isArray(value));
const entries = snapshot => Object.entries(isRecord(snapshot?.flashcards) ? snapshot.flashcards : {})
  .filter(([id, card]) => validKey(id) && isRecord(card));
const nonnegative = (value, limit = Number.MAX_SAFE_INTEGER) => {
  const num = typeof value === "number" || typeof value === "string" ? Number(value) : 0;
  return Number.isFinite(num) ? Math.min(limit, Math.max(0, Math.trunc(num))) : 0;
};
const reps = card => nonnegative(card?.reps, 100000); // same bound as normalizeFlashcardRecord

// Old single-rating snapshots prove the date. Older cards with several
// untracked ratings don't tell us when they were first introduced.
export function firstCardReviewAt(card) {
  const last = nonnegative(card?.lastReview);
  const first = nonnegative(card?.firstReviewAt);
  return first && first <= last ? first : reps(card) === 1 ? last : 0;
}

// Per-card receipt frontier. Keep a compact window of recent receipts; depth is
// causal, not a device clock or a claim that the scheduler used every grade.
const receiptId = /^[a-f0-9]{32}$/;
const receiptWindow = 20;
const maxParents = receiptWindow;
const orderReceipt = (a,b) => b[1] - a[1] || (a[0]<b[0]?-1:a[0]>b[0]?1:0);

function readReceipts(list) {
  const events = new Map();
  if (!Array.isArray(list)) return events;
  for (const entry of list.slice(0,receiptWindow * 2)) {
    if (!Array.isArray(entry) || entry.length!==4) continue;
    const [id,depth,grade,parents] = entry;
    if (typeof id!=="string" || !receiptId.test(id) || !Number.isSafeInteger(depth) ||
      depth < 1 || depth > 100001 || ![1,2,3,4].includes(grade) || !Array.isArray(parents) ||
      parents.length > maxParents || parents.some(x => typeof x!=="string" || !receiptId.test(x) || x===id)) continue;
    const row=[id,depth,grade,[...new Set(parents)].sort()];
    if (!events.has(id) || JSON.stringify(row)<JSON.stringify(events.get(id))) events.set(id,row);
  }
  return events;
}
function heads(events) {
  const superseded = new Set();
  for (const [,depth,,parents] of events.values()) for (const id of parents) {
    if ((events.get(id)?.[1] ?? depth) < depth) superseded.add(id);
  }
  return [...events.values()].filter(x=>!superseded.has(x[0])).sort(orderReceipt);
}
function compact(events) {
  // Retain every open tip before using the remaining slots for earlier entries.
  // Never infer that a missing parent was already received. A very old device
  // can cause an extra safe repeat, but cannot create a later due date.
  const frontier=heads(events);
  const keep=new Set(frontier.slice(0,receiptWindow).map(x=>x[0]));
  for (const row of [...events.values()].sort(orderReceipt)) {
    if (keep.size>=receiptWindow) break;
    keep.add(row[0]);
  }
  return [...keep].map(id=>events.get(id)).sort(orderReceipt);
}

export const normalizeCardReceipts = list => compact(readReceipts(list));
export function mergeCardReceipts(left, right) {
  return normalizeCardReceipts([...normalizeCardReceipts(left),...normalizeCardReceipts(right)]);
}
export function flashcardNeedsReview(card) {
  return Array.isArray(card?.reviewTrail) && card.reviewTrail.length>1 && heads(readReceipts(card.reviewTrail)).length>1;
}
export function flashcardIsDue(card, now) {
  return Boolean(card && (flashcardNeedsReview(card) || (card.due || 0)<=now));
}
export function appendCardReceipt(trail, grade, id = globalThis.crypto?.randomUUID?.().replaceAll("-","")) {
  const events=readReceipts(trail);
  if (!id || !receiptId.test(id) || events.has(id)) return compact(events);
  const frontier=heads(events);
  const depth=1+Math.max(0,...frontier.map(row=>row[1]));
  if (depth>100001) return compact(events);
  events.set(id,[id,depth,grade,frontier.map(row=>row[0]).sort()]);
  return compact(events);
}
function trackCardReceipts(card, existing) {
  const reviewTrail=mergeCardReceipts(card?.reviewTrail,existing?.reviewTrail);
  const result=structuredClone(card);
  delete result.reviewTrail;
  if (reviewTrail.length) result.reviewTrail=reviewTrail;
  const first = [firstCardReviewAt(card), firstCardReviewAt(existing)].filter(at => at && at <= nonnegative(result.lastReview));
  delete result.firstReviewAt;
  if (first.length && (card?.firstReviewAt || existing?.firstReviewAt || (existing && reps(result) > 1))) result.firstReviewAt = Math.min(...first);
  return result;
}
// Older clients do not send the receipt property. Keep previously known
// receipts under the same CAS revision without altering their chosen schedule.
export function preserveFlashcardReceipts(incoming, prior) {
  const sameEpoch=flashcardEpoch(incoming)===flashcardEpoch(prior);
  return Object.fromEntries(entries(incoming).map(([id,card])=>[id,
    trackCardReceipts(card,sameEpoch && Object.hasOwn(prior?.flashcards??{},id) ? prior.flashcards[id] : null)]));
}

function newer(left, right) {
  const depth = reps(left) - reps(right);
  if (depth) return depth > 0;
  const time = nonnegative(left.lastReview) - nonnegative(right.lastReview);
  if (time) return time > 0;
  // Same depth and same clock: don't defer an uncertain review. If the exam
  // cap gave both the same deadline, keep the lower self-rating.
  const due = nonnegative(right.due) - nonnegative(left.due);
  if (due) return due > 0;
  const rating = nonnegative(right.lastRating, 4) - nonnegative(left.lastRating, 4);
  if (rating) return rating > 0;
  const key = card => JSON.stringify(Object.keys(card).filter(k=>k!=="reviewTrail" && k!=="firstReviewAt").sort().map(k => [k, card[k]]));
  return key(left) > key(right);
}

export function mergeFlashcardSnapshots(a, b) {
  const generation = Math.max(flashcardEpoch(a), flashcardEpoch(b));
  const result = new Map();
  for (const snapshot of [a, b]) {
    if (flashcardEpoch(snapshot) !== generation) continue;
    for (const [id, card] of entries(snapshot)) {
      const prior=result.get(id);
      result.set(id, !prior || newer(card, prior) ? trackCardReceipts(card,prior) : trackCardReceipts(prior,card));
    }
  }
  return Object.fromEntries([...result].sort(([x],[y]) => x < y ? -1 : x > y ? 1 : 0));
}

// Compare under the server's revision check. Old clients can still save normal
// increments, but may not silently drop known reps or undo an explicit restore.
export function losesFlashcardHistory(incoming, prior) {
  const next = flashcardEpoch(incoming), previous = flashcardEpoch(prior);
  if (next !== previous) return next < previous;
  const incomingCards = new Map(entries(incoming));
  return entries(prior).some(([id, card]) => reps(card) > reps(incomingCards.get(id)));
}
