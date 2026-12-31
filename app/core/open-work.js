// Offene Arbeit beim Geräteabgleich: laufende Klausur, Entwürfe und einfache Bereichsstände.
// Der letzte abgeglichene Stand (Fingerabdrücke, kein Text) zeigt, ob etwas neu, geändert
// oder bewusst entfernt ist. Fehlt er, bleibt offene Arbeit im Zweifel erhalten.
import { examEpoch, sharedExamAttemptId } from "./exam-history.js";

const plain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const dict = value => plain(value) ? value : {};
const unsafe = new Set(["__proto__", "prototype", "constructor"]);
const own = (value, key) => value && Object.hasOwn(value, key) ? value[key] : undefined;
// Diese Schlüssel führt mergeStates() mit eigenen Regeln zusammen.
const HANDLED = new Set(["schemaVersion", "exam", "drafts", "richDrafts", "runs", "notes", "own", "bookmarks", "records", "skills", "flashcards",
  "basicsDone", "explorablesDone", "simMissions", "simMissionsVerified", "dailyLog", "errorLog", "generatorHistory", "attemptTrail", "learningGoals",
  "guided", "guidedEpoch", "seenSolutions", "focusCourses", "focusSelected", "examDates", "avatar", "avatarSet", "avatarChosen",
  "flashcardSprint"]);
const restKeys = state => Object.keys(dict(state)).filter(key => !HANDLED.has(key) && !unsafe.has(key) && !key.startsWith("_"));
const freitext = draft => Boolean(draft?.freitextBook || draft?.freitextTicket);

export function contentMark(value) {
  const text = JSON.stringify(value, (_key, v) => plain(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
  if (text === undefined) return undefined;
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b ^ code, 0x5bd1e995) ^ (b >>> 15);
  }
  return text.length + ":" + (a >>> 0).toString(36) + ":" + (b >>> 0).toString(36);
}
const marks = (map, skip = () => false) => Object.fromEntries(Object.entries(dict(map))
  .filter(([key, value]) => !unsafe.has(key) && !skip(value)).map(([key, value]) => [key, contentMark(value)]));
const examKey = (exam, epoch) => plain(exam) ? sharedExamAttemptId(exam, epoch) ?? "ohne-id:" + exam.sim : null;

export function snapshotOpenWork(state) {
  return {
    exam: { key: examKey(state?.exam, examEpoch(state)), answers: marks(state?.exam?.answers) },
    drafts: marks(state?.drafts),
    richDrafts: marks(state?.richDrafts, freitext),

    rest: Object.fromEntries(restKeys(state).map(key => [key,
      plain(state[key]) ? marks(state[key]) : contentMark(state[key])]))
  };
}

// a = dieses Gerät, b = Konto; old = Fingerabdruck beim letzten Abgleich.
function choose(a, b, old, hasBase, both) {
  const left = contentMark(a), right = contentMark(b);
  if (left === right) return b;
  if (hasBase && left === old) return b;
  if (hasBase && right === old) return a;
  return a === undefined ? b : b === undefined ? a : both(a, b);
}
function chooseMap(a, b, old, both) {
  const base = plain(old);
  return Object.fromEntries([...new Set([...Object.keys(dict(b)), ...Object.keys(dict(a))])].filter(key => !unsafe.has(key)).flatMap(key => {
    const value = choose(own(a, key), own(b, key), own(old, key), base, (x, y) => both(x, y, key));
    return value === undefined ? [] : [[key, structuredClone(value)]];
  }));
}
const newerDraft = (a, b) => Number(b?.at ?? 0) > Number(a?.at ?? 0) ? b : a;

function mergeExam(local, remote, runs, base) {
  const epoch = examEpoch(remote);
  const open = exam => {
    const key = examKey(exam, epoch);
    return key && !runs.some(run => run?.id === key) ? { key, exam } : null;
  };
  const a = open(local.exam), b = open(remote.exam);
  const changed = side => side.key !== base?.key || contentMark(marks(side.exam.answers)) !== contentMark(base.answers);
  if (!a || !b) {
    const left = a ?? b;
    // Nur ein seit dem Abgleich unveränderter Versuch wurde auf der anderen Seite beendet oder verworfen.
    return !left || (base && !changed(left)) ? null : left.exam;
  }
  if (a.key === b.key) {
    const at = { ...dict(b.exam.answeredAt) };
    for (const [id, time] of Object.entries(dict(a.exam.answeredAt))) at[id] = Math.max(Number(time) || 0, Number(at[id]) || 0);
    const answers = chooseMap(a.exam.answers, b.exam.answers, base?.key === a.key ? base.answers : undefined,
      (x, y, id) => Number(own(b.exam.answeredAt, id) ?? 0) > Number(own(a.exam.answeredAt, id) ?? 0) ? y : x);
    return { ...b.exam, ...a.exam, answers, ...(Object.keys(at).length ? { answeredAt: at } : {}) };
  }
  // Es kann nur ein Versuch offen sein: der neue, sonst der mit mehr Antworten.
  if (base && changed(a) !== changed(b)) return (changed(a) ? a : b).exam;
  const count = side => Object.keys(dict(side.exam.answers)).length;
  return (count(b) > count(a) ? b : a).exam;
}

function bothChanged(a, b, key) {
  if (Array.isArray(a) && Array.isArray(b)) return key === "sprintsDone" ? [...new Set([...b, ...a])] : a.length >= b.length ? a : b;
  if (!plain(a) || !plain(b)) return a;
  return { ...b, ...a, ...(a.solved || b.solved ? { solved: true } : {}),
    ...(Number.isFinite(a.attempts) && Number.isFinite(b.attempts) ? { attempts: Math.max(a.attempts, b.attempts) } : {}) };
}

// out enthält bereits die vereinigten Klausurergebnisse und (bei gleicher Epoche) Freitext-Entwürfe.
export function mergeOpenWork(local, remote, out, base) {
  const le = examEpoch(local), re = examEpoch(remote);
  if (le !== re) {
    // Eine Wiederherstellung ist eine Grenze: Offene Arbeit kommt nur von ihrer Seite.
    const source = le > re ? local : remote;
    out.exam = structuredClone(source.exam ?? null);
    out.drafts = structuredClone(source.drafts ?? {});
    out.richDrafts = Object.fromEntries(Object.entries(dict(source.richDrafts))
      .filter(([id]) => !unsafe.has(id))
      .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([id, draft]) => [id, structuredClone(draft)]));

    for (const key of new Set([...restKeys(local), ...restKeys(remote)])) {
      if (Object.hasOwn(source, key)) out[key] = structuredClone(source[key]);
      else delete out[key];
    }
    return;
  }
  out.exam = structuredClone(mergeExam(local, remote, out.runs ?? [], base?.exam));
  out.drafts = chooseMap(local.drafts, remote.drafts, base?.drafts, a => a);
  if (local.richDrafts || remote.richDrafts) {
    const ordinary = map => Object.fromEntries(Object.entries(dict(map)).filter(([id, draft]) =>
      !freitext(draft) && !freitext(own(local.richDrafts, id)) && !freitext(own(remote.richDrafts, id))));
    const kept = Object.fromEntries(Object.entries(dict(out.richDrafts)).filter(([, draft]) => freitext(draft)));
    out.richDrafts = Object.fromEntries(Object.entries({ ...kept,
      ...chooseMap(ordinary(local.richDrafts), ordinary(remote.richDrafts), base?.richDrafts, newerDraft) }).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  }

  for (const key of new Set([...restKeys(local), ...restKeys(remote)])) {
    const a = local[key], b = remote[key], old = own(base?.rest, key);
    const value = (plain(a) || plain(b)) && (a == null || plain(a)) && (b == null || plain(b))
      ? chooseMap(a, b, base && (plain(old) ? old : {}), (x, y) => bothChanged(x, y, key))
      : choose(a, b, old, Boolean(base), (x, y) => bothChanged(x, y, key));
    if (value === undefined) delete out[key];
    else out[key] = structuredClone(value);
  }
}
