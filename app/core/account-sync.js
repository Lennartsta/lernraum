import { mergeAgain, preserveLessonRecalls } from "./lesson-recall-history.js";

import { mergeSyncIntent, snapshotSyncIntent } from "./sync-intent.js";
import { mergeRichDrafts } from "./freitext-drafts.js";
import { mergeOpenWork } from "./open-work.js";
import { goalProgressOf, mergeGoalProgress } from "./lernziele.js";
import { mergeGuidedSnapshots, replaceGuidedEpoch } from "./guided-progress.js";

import { examEpoch, mergeExamHistory } from "./exam-history.js";
import { mergeFlashcardSnapshots } from "./flashcard-history.js";
import { mergeAttemptEvidence } from "./attempt-merge.js";

const syncEndpoint = "/api/progress";

async function isPausedResponse(response) {
  if (response.status === 540 || response.headers?.get?.("x-lernraum-db") === "paused") return true;
  if (response.status === 503) {
    const body = await response.json().catch(() => null);
    return body?.code === "db_paused";
  }
  return false;
}

// Schlüssel aus fremdem JSON (Server-Snapshot/Backup), die per Zuweisung den
// Prototyp des Zielobjekts verändern würden (S13). Object-Spread ist davon
// nicht betroffen, jede `obj[key] = ...`-Zuweisung unten schon.
const UNSAFE_MERGE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const isUnsafeMergeKey = (key) => UNSAFE_MERGE_KEYS.has(key);
const isPlainObject = (value) => Boolean(value && typeof value === "object" && !Array.isArray(value));

function sanitizeClone(value) {
  if (Array.isArray(value)) return value.map(sanitizeClone);
  if (!isPlainObject(value)) return structuredClone(value);
  const out = {};
  for (const [key, val] of Object.entries(value)) {
    if (isUnsafeMergeKey(key)) continue;
    out[key] = sanitizeClone(val);
  }
  return out;
}

const earliestTimestamp = (a, b) => {
  const aNum = typeof a === "number" && Number.isFinite(a) ? a : null;
  const bNum = typeof b === "number" && Number.isFinite(b) ? b : null;
  if (aNum === null) return bNum;
  if (bNum === null) return aNum;
  return Math.min(aNum, bNum);
};

function pickBaustein(a, b) {
  const aCorrect = a.correct === true;
  const bCorrect = b.correct === true;
  if (aCorrect !== bCorrect) return structuredClone(aCorrect ? a : b);
  const aAt = Number.isFinite(Number(a.at)) ? Number(a.at) : 0;
  const bAt = Number.isFinite(Number(b.at)) ? Number(b.at) : 0;
  if (aAt !== bAt) return structuredClone(bAt > aAt ? b : a);
  const aRetried = a.retried === true;
  const bRetried = b.retried === true;
  if (aRetried !== bRetried) return structuredClone(bRetried ? b : a);
  return structuredClone(a);
}

function mergeBasicsDoneEntry(a, b) {
  const merged = {};
  for (const src of [a, b]) {
    if (!isPlainObject(src)) continue;
    for (const [key, val] of Object.entries(src)) {
      if (isUnsafeMergeKey(key) || key === "bausteine" || key === "togetherSeen" || key === "togetherRetry" || key === "retry" || key === "checkPassed" || key === "pathFinishedAt" || key === "completedAt" || key === "openedAt") continue;
      if (val !== undefined) merged[key] = structuredClone(val);
    }
  }
  if (a?.checkPassed || b?.checkPassed) merged.checkPassed = true;
  else if (a?.checkPassed === false || b?.checkPassed === false) merged.checkPassed = false;
  const pathFinishedAt = earliestTimestamp(a?.pathFinishedAt, b?.pathFinishedAt);
  if (pathFinishedAt !== null) merged.pathFinishedAt = pathFinishedAt;
  const completedAt = earliestTimestamp(a?.completedAt, b?.completedAt);
  if (completedAt !== null) merged.completedAt = completedAt;
  const openedAt = earliestTimestamp(a?.openedAt, b?.openedAt);
  if (openedAt !== null) merged.openedAt = openedAt;

  const aBlocks = isPlainObject(a?.bausteine) ? a.bausteine : null;
  const bBlocks = isPlainObject(b?.bausteine) ? b.bausteine : null;
  const aRetry = isPlainObject(a?.retry) ? a.retry : null;
  const bRetry = isPlainObject(b?.retry) ? b.retry : null;
  const hasBausteine = Boolean(aBlocks || bBlocks);
  const bausteine = {};
  if (hasBausteine) {
    const blockIds = new Set([
      ...(aBlocks ? Object.keys(aBlocks) : []),
      ...(bBlocks ? Object.keys(bBlocks) : [])
    ]);
    for (const blockId of blockIds) {
      if (isUnsafeMergeKey(blockId)) continue;
      const x = aBlocks && Object.hasOwn(aBlocks, blockId) && isPlainObject(aBlocks[blockId]) ? aBlocks[blockId] : null;
      const y = bBlocks && Object.hasOwn(bBlocks, blockId) && isPlainObject(bBlocks[blockId]) ? bBlocks[blockId] : null;
      if (!x && !y) continue;
      if (x && y) {
        bausteine[blockId] = pickBaustein(x, y);
        // Eine spätere Antwort auf derselben Frage bleibt auch dann, wenn das andere Gerät sie noch nicht kennt.
        const again = mergeAgain(x.again, y.again, bausteine[blockId].at ?? 0);
        if (again) bausteine[blockId].again = again;
        else delete bausteine[blockId].again;
      } else {
        const entry = x || y;
        const otherRetry = x ? bRetry : aRetry;
        // „Noch einmal“ hat diese falsche Antwort auf einem Gerät bereits geöffnet.
        if (!entry.correct && !entry.retried && otherRetry && Object.hasOwn(otherRetry, blockId) && otherRetry[blockId] === true) continue;
        bausteine[blockId] = structuredClone(entry);
      }
    }
    merged.bausteine = bausteine;
  }

  const togetherSeen = {};
  for (const src of [a?.togetherSeen, b?.togetherSeen]) {
    if (!isPlainObject(src)) continue;
    for (const [blockId, at] of Object.entries(src)) {
      if (!isUnsafeMergeKey(blockId) && Number.isSafeInteger(at) && at > 0) {
        togetherSeen[blockId] = earliestTimestamp(togetherSeen[blockId], at);
      }
    }
  }
  if (Object.keys(togetherSeen).length) merged.togetherSeen = togetherSeen;

  const togetherRetry = {};
  for (const src of [a?.togetherRetry, b?.togetherRetry]) {
    if (!isPlainObject(src)) continue;
    for (const [blockId, entry] of Object.entries(src)) {
      if (isUnsafeMergeKey(blockId) || !Number.isSafeInteger(entry?.at) || entry.at <= 0 || typeof entry.pending !== "boolean") continue;
      if (!togetherRetry[blockId] || entry.at > togetherRetry[blockId].at ||
        (entry.at === togetherRetry[blockId].at && entry.pending === false)) {
        togetherRetry[blockId] = { at: entry.at, pending: entry.pending };
      }
    }
  }
  if (Object.keys(togetherRetry).length) merged.togetherRetry = togetherRetry;

  const retry = {};
  for (const src of [a?.retry, b?.retry]) {
    if (!isPlainObject(src)) continue;
    for (const [blockId, flag] of Object.entries(src)) {
      if (isUnsafeMergeKey(blockId) || !flag) continue;
      if (bausteine[blockId]?.correct === true) continue;
      retry[blockId] = true;
    }
  }
  if (Object.keys(retry).length) merged.retry = retry;
  return merged;
}

function mergeBasicsDone(remoteBasics, localBasics) {
  const merged = {};
  const add = (map) => {
    if (!isPlainObject(map)) return;
    for (const [k, v] of Object.entries(map)) {
      if (isUnsafeMergeKey(k) || !isPlainObject(v)) continue;
      merged[k] = mergeBasicsDoneEntry(merged[k], v);
    }
  };
  add(remoteBasics);
  add(localBasics);
  return merged;
}

const TRANSFER_KEYS = new Set(["transferAnswered", "transferCorrect", "transferPicked", "revealed"]);

function canonicalRecordKey(record) {
  const keys = Object.keys(record).filter((k) => !isUnsafeMergeKey(k)).sort();
  return JSON.stringify(keys.map((k) => [k, record[k]]));
}

function transferRank(record) {
  return (record.transferCorrect === true ? 4 : 0) +
    (record.transferAnswered === true ? 2 : 0) +
    (record.revealed === true ? 0 : 1);
}

function mergeTransferRecord(a, b) {
  const aObj = isPlainObject(a) ? a : null;
  const bObj = isPlainObject(b) ? b : null;
  if (!aObj && !bObj) return null;
  if (!aObj) return sanitizeClone(bObj);
  if (!bObj) return sanitizeClone(aObj);
  const rankDiff = transferRank(aObj) - transferRank(bObj);
  let primary = aObj;
  let secondary = bObj;
  if (rankDiff < 0) {
    primary = bObj;
    secondary = aObj;
  } else if (rankDiff === 0) {
    const aPick = Number.isInteger(aObj.transferPicked) ? aObj.transferPicked : null;
    const bPick = Number.isInteger(bObj.transferPicked) ? bObj.transferPicked : null;
    if (aPick !== null && bPick !== null && aPick !== bPick) {
      if (bPick < aPick) { primary = bObj; secondary = aObj; }
    } else if (canonicalRecordKey(bObj) < canonicalRecordKey(aObj)) {
      primary = bObj;
      secondary = aObj;
    }
  }
  const merged = {};
  for (const src of [secondary, primary]) {
    for (const [key, val] of Object.entries(src)) {
      if (isUnsafeMergeKey(key) || val === undefined) continue;
      merged[key] = sanitizeClone(val);
    }
  }
  if (aObj.transferAnswered === true || bObj.transferAnswered === true) merged.transferAnswered = true;
  if (aObj.transferCorrect === true || bObj.transferCorrect === true) merged.transferCorrect = true;
  return merged;
}

function extractLegacyTransfer(entry) {
  if (!isPlainObject(entry)) return null;
  const out = {};
  let found = false;
  for (const key of TRANSFER_KEYS) {
    if (Object.hasOwn(entry, key) && entry[key] !== undefined) {
      out[key] = entry[key];
      found = true;
    }
  }
  return found ? out : null;
}

function mergeExplorableEntry(a, b) {
  const aObj = isPlainObject(a) ? a : null;
  const bObj = isPlainObject(b) ? b : null;
  if (!aObj && !bObj) return null;
  if (!aObj) return sanitizeClone(bObj);
  if (!bObj) return sanitizeClone(aObj);
  const merged = {};
  const skip = new Set(["exploredAt", "predictedIndex", "predictionCorrect", "transferVersions", ...TRANSFER_KEYS]);
  const extraOrder = canonicalRecordKey(aObj) <= canonicalRecordKey(bObj) ? [bObj, aObj] : [aObj, bObj];
  for (const src of extraOrder) {
    for (const [key, val] of Object.entries(src)) {
      if (isUnsafeMergeKey(key) || skip.has(key) || val === undefined) continue;
      merged[key] = sanitizeClone(val);
    }
  }
  const exploredAt = earliestTimestamp(aObj.exploredAt, bObj.exploredAt);
  if (exploredAt !== null) merged.exploredAt = exploredAt;

  const aPred = aObj.predictionCorrect === true;
  const bPred = bObj.predictionCorrect === true;
  if (aPred !== bPred) {
    const winner = aPred ? aObj : bObj;
    merged.predictionCorrect = true;
    if (winner.predictedIndex !== undefined) merged.predictedIndex = winner.predictedIndex;
  } else {
    const aHasIdx = typeof aObj.predictedIndex === "number" && Number.isFinite(aObj.predictedIndex);
    const bHasIdx = typeof bObj.predictedIndex === "number" && Number.isFinite(bObj.predictedIndex);
    if (aHasIdx && bHasIdx) merged.predictedIndex = Math.min(aObj.predictedIndex, bObj.predictedIndex);
    else if (aHasIdx) merged.predictedIndex = aObj.predictedIndex;
    else if (bHasIdx) merged.predictedIndex = bObj.predictedIndex;
    if (aPred || bPred) merged.predictionCorrect = true;
    else if (aObj.predictionCorrect === false || bObj.predictionCorrect === false) merged.predictionCorrect = false;
  }

  const legacyTransfer = mergeTransferRecord(extractLegacyTransfer(aObj), extractLegacyTransfer(bObj));
  if (legacyTransfer) Object.assign(merged, legacyTransfer);

  const aVers = isPlainObject(aObj.transferVersions) ? aObj.transferVersions : null;
  const bVers = isPlainObject(bObj.transferVersions) ? bObj.transferVersions : null;
  if (aVers || bVers) {
    const versions = {};
    const verKeys = new Set([
      ...(aVers ? Object.keys(aVers) : []),
      ...(bVers ? Object.keys(bVers) : [])
    ]);
    for (const ver of verKeys) {
      if (isUnsafeMergeKey(ver)) continue;
      const x = aVers && Object.hasOwn(aVers, ver) && isPlainObject(aVers[ver]) ? aVers[ver] : null;
      const y = bVers && Object.hasOwn(bVers, ver) && isPlainObject(bVers[ver]) ? bVers[ver] : null;
      const rec = mergeTransferRecord(x, y);
      if (rec) versions[ver] = rec;
    }
    if (Object.keys(versions).length) merged.transferVersions = versions;
  }
  return merged;
}

function mergeExplorablesDone(remoteExplorables, localExplorables) {
  const merged = {};
  const add = (map) => {
    if (!isPlainObject(map)) return;
    for (const [k, v] of Object.entries(map)) {
      if (isUnsafeMergeKey(k) || !isPlainObject(v)) continue;
      merged[k] = mergeExplorableEntry(merged[k], v);
    }
  };
  add(remoteExplorables);
  add(localExplorables);
  return merged;
}

function readMarker(markerKey) {
  try { return JSON.parse(localStorage.getItem(markerKey) || "null"); } catch { return null; }
}

const textEncoder = new TextEncoder();

async function hashJson(json) {
  const data = textEncoder.encode(json);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2,"0")).join("");
}

async function fingerprint(state) {
  return hashJson(JSON.stringify(state));
}

// Führt Lernstände zusammen. Neue Antworten haben Belege (attempt-trail.js) und zählen je einmal.
// Für ältere Summen ohne Belege gilt das Maximum; eine Historie wird nicht erfunden.
export function mergeStates(local, remote, { intentBase, preferIntent } = {}) {
  if (!remote || typeof remote !== "object") return structuredClone(local);
  if (!local || typeof local !== "object") return structuredClone(remote);
  const localEpoch = examEpoch(local);
  const remoteEpoch = examEpoch(remote);
  if (localEpoch !== remoteEpoch) {
    const winner = sanitizeClone(localEpoch > remoteEpoch ? local : remote);
    const a = localEpoch > remoteEpoch ? winner : local;
    const b = localEpoch > remoteEpoch ? remote : winner;
    const out = structuredClone(winner);

    out.learningGoals = goalProgressOf(winner);
    out.flashcards = mergeFlashcardSnapshots(a, b);
    out.runs = mergeExamHistory(a, b);
    Object.assign(out, mergeGuidedSnapshots(a, b));
    Object.assign(out, mergeSyncIntent(a, b, intentBase, preferIntent).values);
    mergeOpenWork(a, b, out, intentBase?.work);
    mergeAttemptEvidence(a, b, out);
    return out;
  }
  const out = structuredClone(remote);
  if (local.richDrafts || remote.richDrafts) out.richDrafts = mergeRichDrafts(local.richDrafts, remote.richDrafts, {pilotOnly:true});

  const mergeByLatest = (target, src, tsKey = "lastReview", fallbackKey = "reps") => {
    const res = { ...(target ?? {}) };
    for (const [k, v] of Object.entries(src ?? {})) {
      if (isUnsafeMergeKey(k)) continue;
      if (!v || typeof v !== "object") continue;
      const cur = res[k];
      if (!cur) { res[k] = structuredClone(v); continue; }
      const a = Number(cur[tsKey] ?? 0);
      const b = Number(v[tsKey] ?? 0);
      if (b > a || (b === a && Number(v[fallbackKey] ?? 0) > Number(cur[fallbackKey] ?? 0))) {
        res[k] = structuredClone(v);
      }
    }
    return res;
  };

  out.flashcards = mergeFlashcardSnapshots(local, remote);
  out.skills = mergeByLatest(out.skills, local.skills, "lastReview", "level");
  out.records = mergeByLatest(out.records, local.records, "lastAttempt", "attempts");

  out.learningGoals = mergeGoalProgress(goalProgressOf(local), goalProgressOf(remote));
  Object.assign(out,mergeGuidedSnapshots(local,remote));

  // Grundlagen & Explorables: Vereinigung (einmal bestanden bleibt bestanden)
  const le = local.guidedEpoch ?? 0, re = remote.guidedEpoch ?? 0;
  if (le !== re) out.basicsDone = structuredClone((le > re ? local : remote).basicsDone ?? {});
  else {
    out.basicsDone = mergeBasicsDone(out.basicsDone, local.basicsDone);
    out.basicsDone = preserveLessonRecalls(out,local);
    out.basicsDone = preserveLessonRecalls(out,remote);
  }
  out.explorablesDone = mergeExplorablesDone(out.explorablesDone, local.explorablesDone);
  for (const field of ["simMissions", "simMissionsVerified"]) {
    out[field] = { ...(out[field] ?? {}) };
    for (const [expId, missions] of Object.entries(local[field] ?? {})) {
      if (isUnsafeMergeKey(expId)) continue;
      out[field][expId] = { ...(out[field][expId] ?? {}) };
      for (const [missionId, mission] of Object.entries(missions ?? {})) {
        if (isUnsafeMergeKey(missionId)) continue;
        out[field][expId][missionId] = structuredClone(mission);
      }
    }
  }

  // Tagesprotokoll: erledigte Schlüssel vereinigen, itemsDone = Maximum
  out.dailyLog = { ...(out.dailyLog ?? {}) };
  for (const [day, entry] of Object.entries(local.dailyLog ?? {})) {
    if (isUnsafeMergeKey(day)) continue;
    const cur = out.dailyLog[day];
    if (!cur) { out.dailyLog[day] = structuredClone(entry); continue; }
    const completed = { ...(cur.completed ?? {}), ...(entry?.completed ?? {}) };
    out.dailyLog[day] = {
      ...cur,
      completed,
      itemsDone: Math.max(Number(cur.itemsDone ?? 0), Number(entry?.itemsDone ?? 0), Object.keys(completed).length),
      ...(cur.retrievalDone == null && entry?.retrievalDone == null ? {} : {
        retrievalDone: Math.max(Number(cur.retrievalDone ?? 0), Number(entry?.retrievalDone ?? 0))
      }),
      ...(cur.cards == null && entry?.cards == null ? {} : { cards: Math.max(Number(cur.cards ?? 0), Number(entry?.cards ?? 0)) })
    };
  }

  // Listen nach ID vereinigen (runs, notes, own)
  const mergeListById = (a = [], b = [], tsKey = "updatedAt") => {
    const map = new Map();
    for (const item of [...a, ...b]) {
      if (!item?.id) continue;
      const prev = map.get(item.id);
      if (!prev || Number(item[tsKey] ?? item.createdAt ?? item.finished ?? 0) >= Number(prev[tsKey] ?? prev.createdAt ?? prev.finished ?? 0)) {
        map.set(item.id, structuredClone(item));
      }
    }
    return [...map.values()];
  };
  out.runs = mergeExamHistory(local, remote);
  out.notes = mergeListById(out.notes, local.notes, "updatedAt");
  out.own = mergeListById(out.own, local.own, "updatedAt");
  out.bookmarks = mergeListById(out.bookmarks, local.bookmarks, "addedAt").sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0));

  // Einträge nur eines Geräts übernehmen; gemeinsame Zähler führt mergeAttemptEvidence zusammen.
  out.errorLog = { ...(out.errorLog ?? {}) };
  for (const [code, entry] of Object.entries(local.errorLog ?? {})) {
    if (!isUnsafeMergeKey(code) && !out.errorLog[code]) out.errorLog[code] = structuredClone(entry);
  }

  if (local.focusSelected && !remote.focusSelected) {
    out.focusCourses = structuredClone(local.focusCourses);
    out.focusSelected = true;
  }
  if (local.examDates && Object.keys(local.examDates).length && !Object.keys(remote.examDates ?? {}).length) {
    out.examDates = structuredClone(local.examDates);
  }

  if (local.avatar && !remote.avatarChosen && (local.avatarChosen || !remote.avatar || !remote.avatarSet)) {
    out.avatar = local.avatar;
  }
  // Mit gemeinsamem Ausgangsstand zählt, wer die Figur seitdem gewechselt hat.
  if (local.avatar && local.avatarChosen && intentBase?.avatar && local.avatar !== intentBase.avatar &&
      (preferIntent === "local" || remote.avatar === intentBase.avatar)) out.avatar = local.avatar;
  out.avatarSet = Boolean(local.avatarSet || remote.avatarSet);
  out.avatarChosen = local.avatarChosen === true || remote.avatarChosen === true;

  Object.assign(out, mergeSyncIntent(local, remote, intentBase, preferIntent).values);
  mergeOpenWork(local, remote, out, intentBase?.work);
  mergeAttemptEvidence(local, remote, out);
  return out;
}

// Local recovery repairs this browser, not the account. This guard survives a
// reload. A previously confirmed revision is NOT consent to upload salvaged data.
const DB_PAUSED_MESSAGE = "Der Kontospeicher ist vorübergehend nicht erreichbar.";
const recoveryKey = account => "lernraum-recovery-v1:" + account;
export function holdRecoveredDevice(account) {
  if (!account) return true;
  try { localStorage.setItem(recoveryKey(account),crypto.randomUUID()); return true; }
  catch { return false; }
}

export function createAccountSync({ getState, setState, hasProgress, showStatus, accountId, recoveryPending = () => false }) {
  const suffix = accountId ? ":" + accountId : "";
  const markerKey = "lernraum-konto-v2" + suffix;
  const migrationBackupKey = "lernraum-vor-kontoabgleich" + suffix;
  const displacedAccountKey = "lernraum-kontostand-vor-ersetzen" + suffix;
  // Ein Ersetzen, das noch nicht beim Konto angekommen ist. Bis dahin ist die neue Generation nur ein Vorsatz dieses Browsers.
  const replacementKey = "lernraum-ersetzen-offen-v1" + suffix;
  const accountLabel = "Lernraum-Konto";
  let marker = readMarker(markerKey);
  let status = {mode:"checking",message:"Kontoverbindung wird geprüft."};
  let timer;
  let retryTimer;
  let retryDelay = 4_000;
  let busy = false;
  let queued = false;
  let queuedChoice;
  let queuedManual = false;
  let scheduledChoice;
  let scheduledManual = false;
  let latest = null;
  // Der Kontostand, den dieser Tab nachweislich kennt. Solange seine Fassung gilt, muss ihn niemand erneut herunterladen.
  let known = null;
  // Abweichende Stände werden automatisch zusammengeführt. Kommt dabei
  // mehrmals hintereinander ein anderes Gerät dazwischen (409), bleibt es
  // bei der manuellen Auswahl, statt endlos zu wiederholen.
  const MAX_AUTO_MERGES = 3;
  let autoMerges = 0;
  let preferenceConflictRevision = null;

  function retryAsMerge() {
    if (!accountId || autoMerges >= MAX_AUTO_MERGES) return false;
    autoMerges += 1;
    queued = true;
    if (!queuedManual) queuedChoice = "merge";
    return true;
  }

  // stop nennt den Grund, wenn der Abgleich trotz Verbindung nicht von selbst weitergeht.
  function update(mode,message,stop) {
    status = {mode,message,...(stop ? {stop} : {})};
    showStatus(status);
  }

  function pauseSync() {
    known = null;
    update("offline", DB_PAUSED_MESSAGE, "paused");
    if (accountId && navigator.onLine) {
      retryTimer = setTimeout(() => reconcile(), retryDelay);
      retryDelay = Math.min(retryDelay * 2, 60_000);
    }
  }

  function remember(account, revision, hash, snapshot, pendingMerge = false) {
    marker = {account,revision,hash,intent:snapshotSyncIntent(snapshot),pendingMerge};
    try { localStorage.setItem(markerKey,JSON.stringify(marker)); } catch {}
  }

  // Im Konto liegt genau der Stand dieser Marke. Hat der Server beim Speichern Belege ergänzt, gilt das nicht,
  // und der nächste Abgleich lädt ihn wie bisher ganz.
  function confirmKnown(state, hash, { owned = false } = {}) {
    if (marker.hash !== hash) return;
    known = {revision:marker.revision, state:owned ? state : structuredClone(state)}; // eigene Kopie: Der Lernraum arbeitet mit dem übernommenen Stand weiter
    marker = {...marker, exact:true};
    try { localStorage.setItem(markerKey,JSON.stringify(marker)); } catch {}
  }

  // Ein anderer Tab hat abgeglichen. Seine Marke gilt hier erst, wenn dieser Tab genau den abgeglichenen Stand zeigt.
  // Mit der alten Marke käme zurück, was der andere Tab angelegt hat und dieser löscht; ungeprüft übernommen, würde
  // sie einen veralteten Stand als aktuell ausgeben.
  async function adoptTabMarker() {
    if (busy) return;
    const seen = marker, theirs = readMarker(markerKey), state = getState();
    if (!theirs?.hash || theirs.pendingMerge || theirs.account !== (seen?.account ?? accountId) ||
        !(theirs.revision > (seen?.revision ?? -1))) return;
    if (await fingerprint(state) === theirs.hash && marker === seen && !busy) marker = theirs;
  }

  // Wirft QuotaError gezielt, damit kein endloser Offline-Retry entsteht.
  function keepLocalCopy(snapshot) {
    if (!hasProgress(snapshot)) return true;
    try {
      localStorage.setItem(migrationBackupKey, JSON.stringify(snapshot));
      return true;
    } catch {
      update("quota", "Der lokale Browser-Speicher ist voll. Lade unter „Erweiterte Einstellungen“ eine Sicherung herunter, bevor du den Kontostand übernimmst.");
      return false;
    }
  }

  function openReplacement() {
    try {
      const saved = JSON.parse(localStorage.getItem(replacementKey) || "null");
      return saved && Number.isSafeInteger(saved.epoch) ? saved : null;
    } catch { return null; }
  }

  function noteReplacement(value) {
    try {
      if (value) localStorage.setItem(replacementKey, JSON.stringify(value));
      else localStorage.removeItem(replacementKey);
    } catch { /* Ohne diese Notiz gilt wie bisher die neuere Generation. */ }
  }

  // Lief beim Import noch ein eigener Upload, ist dessen Fassung kein fremder Stand. Die Sicherung ersetzt dann sie.
  // Ein veralteter Tab einer älteren Generation darf die fremde Ersetzen-Notiz nicht fortschreiben.
  function carryRestore(from, to) {
    const open = openReplacement();
    if (open?.restored && open.stage === "sent" && open.revision === from &&
        (getState().guidedEpoch ?? 0) === open.epoch) {
      noteReplacement({...open, revision:to});
    }
  }

  function keepAccountBackup(snapshot) {
    if (!snapshot) return true;
    try {
      localStorage.setItem(displacedAccountKey, JSON.stringify(snapshot));
      return true;
    } catch {
      update("quota","Der bisherige Kontostand konnte nicht auf diesem Gerät gesichert werden. Er wurde nicht ersetzt.");
      return false;
    }
  }

  // Report success only after the adopted account snapshot reaches device storage.
  async function adoptSnapshot(snapshot, account, revision) {
    const result = setState(snapshot);
    if (result === false) {
      update("quota", "Der Kontostand ist erreichbar, konnte aber in diesem Browser nicht gespeichert werden. Dein bisheriger Browserstand bleibt erhalten. Schaffe Platz oder lade unter „Erweiterte Einstellungen“ eine Sicherung herunter.");
      return false;
    }
    // Saving can discover changes from another tab, including a newer restore
    // generation. Never acknowledge those as if the server already received them.
    const acknowledged = result?.accountCopy ?? structuredClone(getState());
    remember(account,revision,await fingerprint(acknowledged),acknowledged);
    if (JSON.stringify(acknowledged) !== JSON.stringify(getState())) {
      queued = true;
      update("checking","Dein neuer Lernschritt wird ebenfalls abgeglichen.");
      return false;
    }
    return true;
  }

  async function reconcile(choice, manual = false) {
    clearTimeout(retryTimer);
    if (recoveryPending()) {
      update("recovery","Der Kontoabgleich pausiert, bis du den beschädigten Browserstand wiederhergestellt oder verworfen hast.");
      return;
    }
    if (accountId && !navigator.onLine) {
      update("offline", "Offline. Dein Lernstand wird im Browser gespeichert und beim Verbinden abgeglichen.");
      return;
    }
    if (manual) {
      clearTimeout(timer);
      scheduledChoice = undefined;
      scheduledManual = false;
    }
    if (busy) {
      queued = true;
      if (manual) {
        queuedChoice = choice;
        queuedManual = true;
      } else if (!queuedManual && typeof choice === "string") {
        queuedChoice = choice;
      }
      return;
    }
    busy = true;
    try {
      update("checking","Kontostand und Browserstand werden abgeglichen.");
      // Ohne offene Entscheidung reicht eine kurze Frage nach der Fassung, und eigene Änderungen gehen gleich hinaus:
      // Hat ein anderes Gerät gespeichert, lehnt der Server sie ab, und der nächste Durchlauf lädt den ganzen Stand.
      const settled = !choice && !manual && marker?.account === accountId && accountId && marker.exact && !marker.pendingMerge &&
        !openReplacement() && !localStorage.getItem(recoveryKey(accountId));
      const initialJson = settled ? JSON.stringify(getState()) : null;
      const initialHash = initialJson !== null ? await hashJson(initialJson) : null;
      const unchangedHere = settled && initialHash === marker.hash;
      const direct = settled && !unchangedHere && known?.revision === marker.revision &&
        !openReplacement() && !localStorage.getItem(recoveryKey(accountId)) ? known : null;
      if (direct) latest = {account:accountId, revision:direct.revision, state:direct.state};
      else {
        const response = await fetch(syncEndpoint + (unchangedHere ? "?since=" + marker.revision : ""),{
          cache:"no-store", headers:{Accept:"application/json"}, signal:AbortSignal.timeout?.(12_000)
        });
        if (response.status === 401 && accountId) {
          update("expired","Deine Sitzung ist abgelaufen. Melde dich erneut an, um den Lernstand abzugleichen.");
          return;
        }
        if (response.status === 401 || response.status === 404) {
          update("local","Der Lernstand liegt in diesem Browser. Der Kontospeicher ist in der veröffentlichten Site verfügbar.");
          return;
        }
        if (!response.ok) {
          if (await isPausedResponse(response)) { pauseSync(); return; }
          throw new Error();
        }
        latest = await response.json();
        if (accountId && latest.account !== accountId) {
          update("expired","Das angemeldete Konto hat sich geändert. Öffne den Lernraum für dieses Konto neu.");
          return;
        }
        if (latest.unchanged) {
          if (JSON.stringify(getState()) !== initialJson) { queued = true; return; } // inzwischen weitergearbeitet
          const activeRecovery = accountId ? localStorage.getItem(recoveryKey(accountId)) : null;
          if (!activeRecovery && !openReplacement()) {
            if (known?.revision !== latest.revision) known = {revision:latest.revision, state:JSON.parse(initialJson)};
            retryDelay = 4_000;
            autoMerges = 0;
            preferenceConflictRevision = null;
            update("synced","Dein Lernstand ist mit deinem " + accountLabel + " synchronisiert.");
            return;
          }
          latest = {...latest, state:known?.revision === latest.revision ? known.state : JSON.parse(initialJson)};
        } else known = null;
      }
      const recovery = accountId ? localStorage.getItem(recoveryKey(accountId)) : null;
      if (recovery && !manual) {
        if (!latest.state) {
          update("ready","Dein Browserstand wurde repariert. Ob er als erster Kontostand übernommen wird, entscheidest du.");
        } else {
          update("recovery-choice","Die lokale Wiederherstellung hat deinen Kontostand nicht verändert. Lade ihn zur Sicherheit herunter oder wähle, wie du beide Stände abgleichen möchtest.");
        }
        return;
      }
      let replacement = openReplacement();
      if (replacement) {
        const localEpoch = getState().guidedEpoch ?? 0;
        if (replacement.account === latest.account && localEpoch < replacement.epoch) {
          update("offline", "In einem anderen Tab wird gerade ein neuer Lernstand übernommen. Lade diesen Tab neu, bevor du hier weiter abgleichst.", "stale-tab");
          return;
        }
        // Beim Import einer Sicherung ist die Generation des Kontos noch nicht bekannt.
        if (replacement.over === null && latest.state) noteReplacement(replacement = {...replacement, over: latest.state.guidedEpoch ?? 0});
        if (!latest.state || replacement.account !== latest.account ||
            localEpoch > replacement.epoch || (latest.state.guidedEpoch ?? 0) !== replacement.over) {
          noteReplacement(replacement = null); // angekommen, oder inzwischen von einem anderen Zurücksetzen überholt
        }
      }
      // Ein automatisch vorgemerktes Zusammenführen stammt noch vom Stand vor dem Import. Entscheiden kann nur die Person.
      if (replacement?.restored && choice === "merge" && !manual) choice = undefined;
      if (replacement) {
        // Beim Wiederherstellen endet die Notiz erst, wenn der Kontostand wirklich übernommen ist.
        if (choice && !["local","account-recovery"].includes(choice)) noteReplacement(replacement = {...replacement, stage: "decided"});
        else if (!choice && replacement.stage === "sent" && replacement.revision === latest.revision) choice = "local";
        else if (!choice && replacement.stage !== "decided") {
          update("conflict","Ein anderes Gerät hat inzwischen gespeichert. Prüfe beide Stände erneut.");
          return;
        }
      }
      if (choice==="account-recovery") {
        if (!manual || !recovery || !latest.state || !keepLocalCopy(getState())) return;
        if (!await adoptSnapshot(latest.state,latest.account,latest.revision)) return;
        noteReplacement(replacement = null);
        if (localStorage.getItem(recoveryKey(accountId)) === recovery) localStorage.removeItem(recoveryKey(accountId));
        update("synced","Der Kontostand wurde auf diesem Gerät wiederhergestellt. Das Konto wurde nicht überschrieben.");
        return;
      }
      // "Diesen Stand verwenden" is an explicit replacement, not a conflict merge.
      // Persist its generation before sending, so a 409/reload cannot resurrect older evidence.
      if (choice==="local") {
        if (!keepAccountBackup(latest.state)) return;
        if (!replacement || replacement.epoch <= replacement.over) {
          const raised = replaceGuidedEpoch(structuredClone(getState()),latest.state);
          if (setState(raised) === false) {
            update("quota","Der Lernstand konnte auf diesem Gerät nicht aktualisiert werden. Der Kontostand wurde nicht ersetzt.");
            return;
          }
          replacement = {account:latest.account, epoch:raised.guidedEpoch, over:latest.state?.guidedEpoch ?? 0};
        }
        noteReplacement(replacement = {...replacement, revision:latest.revision, stage:"sent"});
      }
      // Das Konto kennt die neue Generation noch nicht. Nur beim Zusammenführen gelten seine Belege deshalb als gleich alt,
      // sonst gingen sie verloren, obwohl die Person „Beide Stände zusammenführen“ wählt.
      // latest.state bleibt unverändert: Übernahme und Sicherung brauchen den echten Kontostand.
      const remote = replacement ? {...latest.state, guidedEpoch: replacement.epoch} : latest.state;
      const localJson = direct ? initialJson : JSON.stringify(getState());
      const local = JSON.parse(localJson);
      const localHash = direct ? initialHash : await hashJson(localJson);
      const linked = marker?.account === latest.account;
      const uninitializedAccount = !latest.state && latest.revision === 0 && (!linked || !(marker.revision > 0));
      const resetEmptyAccount = !latest.state && ((linked && marker.revision > 0) || latest.revision > 0);
      if (!choice && linked && marker.pendingMerge && latest.state) choice = "merge";
      let hashOfRemote;
      const remoteHash = async () => hashOfRemote ??= latest.state && await fingerprint(latest.state);
      if (["merge", "merge-settings-local", "merge-settings-remote"].includes(choice) && latest.state) {
        if (!keepLocalCopy(local)) return;
        if (localJson !== JSON.stringify(getState())) {
          queued = true;
          if (!queuedManual) {
            queuedChoice = choice;
            queuedManual = manual;
          }
          return;
        }
        // Was in einer eingespielten Sicherung fehlt, wurde nicht gelöscht. Sie kennt es nur noch nicht.
        const intentBase = linked && !replacement?.restored ? marker.intent : null;
        const preferIntent = choice === "merge-settings-local" ? "local" : choice === "merge-settings-remote" ? "remote" : null;
        const {conflicts} = mergeSyncIntent(local, remote, intentBase, preferIntent);
        if (conflicts.length && (!preferIntent || preferenceConflictRevision !== latest.revision)) {
          preferenceConflictRevision = latest.revision;
          update("preferences-conflict", "Auf beiden Geräten wurden dieselben Einstellungen unterschiedlich bearbeitet (" + conflicts.join(", ") + "). Wähle, welche bei Konflikten gelten sollen. Dein Lernfortschritt wird aus beiden Ständen übernommen.");
          return;
        }
        const merged = mergeStates(local, remote, {intentBase, preferIntent});
        const result = await fetch(syncEndpoint,{
          method:"PUT",
          headers:{"Content-Type":"application/json","X-Lernraum-Sync":"4"},
          signal:AbortSignal.timeout?.(12_000),
          body:JSON.stringify({account:latest.account,revision:latest.revision,state:merged})
        });
        if (result.status === 409) {
          if (retryAsMerge()) return;
          update("conflict","Ein anderes Gerät hat inzwischen gespeichert. Prüfe beide Stände erneut.");
          return;
        }
        if (result.status === 401 && accountId) {
          update("expired","Deine Sitzung ist abgelaufen. Melde dich erneut an, um den Lernstand abzugleichen.");
          return;
        }
        if (result.status === 403 || result.status === 426) {
          update("offline","Dieser Tab und der Kontospeicher nutzen unterschiedliche Versionen. Lokale Änderungen bleiben erhalten. Öffne den Lernraum online neu; unter „Mein Konto“ lässt sich bei Bedarf eine ältere Browser-Sicherung laden.","version");
          return;
        }
        if (result.status === 413) {
          update("offline","Dein zusammengeführter Lernstand ist zu groß für den Kontospeicher. Lade unter „Erweiterte Einstellungen“ eine Sicherung herunter.","size");
          return;
        }
        if (!result.ok) {
          if (await isPausedResponse(result)) { pauseSync(); return; }
          throw new Error();
        }
        const synced = await result.json();
        // The learner may have completed another case while the PUT was in
        // flight. Mark only what reached the server; retry against its new
        // revision instead of rolling the browser back to the old snapshot.
        const uploadedHash = await fingerprint(merged);
        if (localJson !== JSON.stringify(getState())) {
          remember(latest.account,synced.revision,uploadedHash,local,true);
          carryRestore(latest.revision,synced.revision);
          queued = true;
          if (!queuedManual) queuedChoice = "merge";
          update("checking","Dein neuer Lernschritt wird ebenfalls abgeglichen.");
          return;
        }
        if (!await adoptSnapshot(merged,latest.account,synced.revision)) return;
        if (synced.exact === true) confirmKnown(merged, uploadedHash);
      } else if (choice === "local" || (accountId && uninitializedAccount && hasProgress(local)) ||
                 (latest.state && linked && marker.revision === latest.revision && localHash !== marker.hash)) {
        // S5: gleiche Frische-Prüfung wie in den Merge-/Remote-Zweigen —
        // sonst überschreibt der zu Beginn gelesene Snapshot Edits, die
        // während des Abgleichs entstanden sind. `queued` löst im
        // finally-Block einen erneuten Abgleich aus.
        if (localJson !== JSON.stringify(getState())) {
          queued = true;
          if (!queuedManual) {
            queuedChoice = choice;
            queuedManual = manual;
          }
          return;
        }
        // Auch beim direkten PUT bleibt die bekannte Fassung die Basis für Lernnachweise.
        const uploaded=choice==="local" || !latest.state ? local : {
          ...local, ...mergeGuidedSnapshots(local,remote), runs:mergeExamHistory(local,remote),
          flashcards:mergeFlashcardSnapshots(local,remote)
        };
        const uploadBody = uploaded === local
          ? '{"account":' + JSON.stringify(latest.account) + ',"revision":' + Number(latest.revision) + ',"state":' + localJson + '}'
          : JSON.stringify({account:latest.account,revision:latest.revision,state:uploaded});
        known = null; // Ob diese Fassung ankommt, zeigt erst die Antwort.
        const result = await fetch(syncEndpoint,{
          method:"PUT",
          headers:{"Content-Type":"application/json","X-Lernraum-Sync":"4"},
          signal:AbortSignal.timeout?.(12_000),
          body:uploadBody
        });
        if (result.status === 409 && direct) { queued = true; return; }
        if (result.status === 409) {
          if (choice === "local") noteReplacement({...replacement, stage:"refused"});
          else if (retryAsMerge()) return;
          update("conflict","Ein anderes Gerät hat inzwischen gespeichert. Prüfe beide Stände erneut.");
          return;
        }
        if (result.status === 401 && accountId) {
          update("expired","Deine Sitzung ist abgelaufen. Melde dich erneut an, um den Lernstand abzugleichen.");
          return;
        }
        if (result.status === 403 || result.status === 426) {
          update("offline","Dieser Tab und der Kontospeicher nutzen unterschiedliche Versionen. Lokale Änderungen bleiben erhalten. Öffne den Lernraum online neu; unter „Mein Konto“ lässt sich bei Bedarf eine ältere Browser-Sicherung laden.","version");
          return;
        }
        if (result.status === 413) {
          update("offline","Dein Lernstand ist zu groß für den Kontospeicher. Er bleibt auf diesem Gerät gespeichert – lade unter „Erweiterte Einstellungen“ eine Sicherung herunter und melde dich bei der Kursverwaltung.","size");
          return;
        }
        if (!result.ok) {
          if (await isPausedResponse(result)) { pauseSync(); return; }
          throw new Error();
        }
        const synced = await result.json();
        const sentHash = uploaded === local ? localHash : await fingerprint(uploaded);
        if (localJson !== JSON.stringify(getState())) {
          remember(latest.account,synced.revision,sentHash,local,true);
          carryRestore(latest.revision,synced.revision);
          queued=true;
          if (!queuedManual) queuedChoice="merge";
          update("checking","Dein neuer Lernschritt wird ebenfalls abgeglichen.");
          return;
        }
        if (sentHash!==localHash) {
          if (!await adoptSnapshot(uploaded,latest.account,synced.revision)) return;
          if (synced.exact === true) confirmKnown(uploaded, sentHash);
        } else {
          remember(latest.account,synced.revision,sentHash,uploaded);
          if (synced.exact === true) confirmKnown(uploaded, sentHash, { owned: uploaded === local });
        }
      } else if (localHash === await remoteHash()) {
        remember(latest.account,latest.revision,localHash,local);
        confirmKnown(latest.state, localHash);
      } else if (latest.state && ((linked && marker.hash === localHash) || (!linked && !hasProgress(local)))) {
        if (localJson !== JSON.stringify(getState())) { queued = true; return; }
        const copy = structuredClone(latest.state);
        if (!await adoptSnapshot(latest.state,latest.account,latest.revision)) return;
        confirmKnown(copy, await fingerprint(copy));
      } else if (accountId && !latest.state && !hasProgress(local)) {
        remember(latest.account,latest.revision,localHash,local);
      } else if (resetEmptyAccount) {
        update("ready","Im " + accountLabel + " liegt kein gespeicherter Lernstand mehr. Dein lokaler Stand wurde nicht automatisch hochgeladen, damit ein zurückgesetztes Konto nicht wieder überschrieben wird.");
        return;
      } else if (!linked || (latest.state && marker.revision !== latest.revision)) {
        if (latest.state && retryAsMerge()) return;
        if (latest.state) update("conflict","Auf diesem Gerät und im " + accountLabel + " liegen unterschiedliche Lernstände. Wähle, welchen du verwenden möchtest.");
        else update("ready","Verbinde deinen bisherigen Lernstand mit deinem " + accountLabel + ".");
        return;
      }
      // Remove only the hold seen by this successful, explicit action. Do
      // not release a newer recovery by another tab or on 409/quota/offline.
      if (manual && recovery && localStorage.getItem(recoveryKey(accountId)) === recovery) localStorage.removeItem(recoveryKey(accountId));
      retryDelay = 4_000;
      autoMerges = 0;
      preferenceConflictRevision = null;
      update("synced","Dein Lernstand ist mit deinem " + accountLabel + " synchronisiert.");
    } catch {
      known = null;
      update("offline","Der Kontospeicher ist gerade nicht erreichbar. Du kannst auf diesem Gerät weiterlernen.");
      if (accountId && navigator.onLine) {
        retryTimer = setTimeout(() => reconcile(), retryDelay);
        retryDelay = Math.min(retryDelay * 2, 60_000);
      }
    } finally {
      busy = false;
      if (queued) {
        queued = false;
        const retryChoice = queuedChoice;
        const retryManual = queuedManual;
        queuedChoice = undefined;
        queuedManual = false;
        schedule(retryChoice, retryManual);
      }
    }
  }

  function schedule(choice, manual = false) {
    clearTimeout(timer);
    const pick = typeof choice === "string" ? choice : undefined;
    const isManual = manual === true;
    if (isManual) {
      scheduledChoice = pick;
      scheduledManual = true;
    } else if (!scheduledManual && pick !== undefined) {
      scheduledChoice = pick;
    }
    timer = setTimeout(() => {
      const nextChoice = scheduledChoice;
      const nextManual = scheduledManual;
      scheduledChoice = undefined;
      scheduledManual = false;
      reconcile(nextChoice, nextManual);
    }, 800);
  }

  return {
    status:() => status,
    start() {
      // Each live tab remembers the revision it actually observed. Adopting another
      // tab's marker can authorize uploading a stale body against its newer revision.
      reconcile();
      window.addEventListener("online",schedule);
      window.addEventListener("offline", () => { if (accountId) schedule(); });
      window.addEventListener("focus",schedule);
      window.addEventListener("storage", event => { if (accountId && event.key === markerKey) adoptTabMarker(); });
    },
    schedule,
    changed() {
      // Debouncing network writes must not prolong the previous success label
      // after a fresh edit. Keep existing actionable errors intact.
      if (accountId && status.mode === "synced") {
        update("pending","Deine letzte Änderung ist noch nicht mit dem Konto abgeglichen.");
      }
      schedule();
    },
    // Nach dem Import einer Sicherung: Hat ein anderes Gerät inzwischen gespeichert, entscheidet die Person.
    // Sonst wird das Konto ersetzt und sein bisheriger Stand vorher gesichert.
    restored() {
      if (accountId) noteReplacement({account:accountId, epoch:getState().guidedEpoch ?? 0, over:null, restored:true, revision:marker?.account === accountId ? marker.revision : null, stage:"sent"});
      this.changed();
    },
    useLocal:() => reconcile("local",true),
    useAccountAfterRecovery:() => reconcile("account-recovery",true),
    useMerged:() => reconcile("merge",true),
    keepLocalSettings:() => reconcile("merge-settings-local",true),
    keepRemoteSettings:() => reconcile("merge-settings-remote",true),
    retry:() => reconcile(),
    hasLocalBackup() {
      try { return Boolean(localStorage.getItem(migrationBackupKey)); } catch { return false; }
    },
    localBackup() {
      try { return localStorage.getItem(migrationBackupKey); } catch { return null; }
    },
    currentAccountBackup() {
      if (!["conflict","recovery-choice"].includes(status.mode) || !accountId || latest?.account !== accountId || !latest.state) return null;
      return JSON.stringify(latest.state);
    },
    displacedAccountBackup() {
      try { return localStorage.getItem(displacedAccountKey); } catch { return null; }
    }
  };
}
