import { addMixVote, selectMix } from "../app/features/together-mix.js";
import { leagueDays, secureSkillCount } from "../app/core/skill-evidence.js";
import { projectedWrite } from "./supabase.mjs";
import { PATH_ACTIONS, PATH_MODE, ownPathArchive, pathRoomSummary, pathTransition } from "../app/features/together-path-state.js";
// Server-API für Lernraum (Live-Lernsessions am Tisch) und freiwillige Lernliga / Lernumfeld.

import { createHash, randomUUID } from "node:crypto";

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const ROOM_TTL_MS = 72 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;
const ROOM_CODE_RE = /^[A-Z2-9]{6}$/;
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

import { courses } from "../app/content/catalog.js";
const COURSE_IDS = new Set(["alle", ...courses.map(c=>c.id)]);
const VALID_AVATARS = new Set(["default"]);
const MODES = new Set([PATH_MODE, "mix", "duell", "karten", "rechnen", "blitz", "falle", "fehler"]);
const STEP_KINDS = new Set(["path-read", "path-check", "path-retry", "card-check", "card-explain", "calc-peer", "calc-scribe", "method-blitz", "quiz-duell", "pi-vote", "trap-plant", "error-lab", "exit-ticket"]);
const FEED_KINDS = new Set(["session", "exam", "streak", "milestone"]);
const MAX_PACKAGE_STEPS = 40;
const MAX_NOTES = 40;
const MAX_ACTIVE_ROOMS_PER_HOST = 5;
const HOST_TAKEOVER_IDLE_MS = 60_000;
const PRESENCE_STALE_MS = 45_000;
const FEED_COOLDOWN_MS = 15_000;

export function validRoomCode(value) {
  const code = String(value ?? "").trim().toUpperCase();
  return ROOM_CODE_RE.test(code) ? code : null;
}

function codeForCreation(account,key,attempt) {
  const digest=createHash("sha256").update(JSON.stringify([account,key,attempt])).digest();
  return [...digest.subarray(0,6)].map(byte=>CODE_ALPHABET[byte%CODE_ALPHABET.length]).join("");
}
const awaitingHost = room => (room?.state?.creationReceipt?.ready ?? room?.creationReady) === false;

function cleanName(value, fallback = "Teilnehmende*r") {
  const name = String(value ?? "").normalize("NFC").replace(/\s+/g, " ").trim().slice(0, 40);
  if (name.length >= 1 && /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} .'’\-()]*$/u.test(name)) return name;
  return fallback;
}

const FORBIDDEN_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isForbiddenObjectKey(key) {
  return FORBIDDEN_OBJECT_KEYS.has(String(key ?? "").toLowerCase());
}

function isSafeStepId(stepId) {
  return typeof stepId === "string" && stepId.length > 0 && !isForbiddenObjectKey(stepId);
}

function getOwnStepState(stepStates, stepId) {
  if (!stepStates || typeof stepStates !== "object" || Array.isArray(stepStates) || !isSafeStepId(stepId)) return undefined;
  return Object.hasOwn(stepStates, stepId) ? stepStates[stepId] : undefined;
}

function setOwnStepState(stepStates, stepId, value) {
  if (!stepStates || typeof stepStates !== "object" || Array.isArray(stepStates) || !isSafeStepId(stepId)) return null;
  Object.defineProperty(stepStates, stepId, {
    value,
    enumerable: true,
    writable: true,
    configurable: true
  });
  return value;
}

function cleanId(value, max = 80) {
  const s = String(value ?? "").trim();
  if (!/^[a-z0-9:_-]{1,80}$/i.test(s)) return null;
  const out = s.slice(0, max);
  return isForbiddenObjectKey(out) ? null : out;
}

function cleanAvatar(value) {
  const s = String(value ?? "").trim();
  return VALID_AVATARS.has(s) ? s : null;
}

function cleanConfig(raw) {
  const courseId = COURSE_IDS.has(raw?.courseId) ? raw.courseId : "alle";
  const mode = MODES.has(raw?.mode) ? raw.mode : "mix";
  const duration = [15, 30, 60].includes(Number(raw?.duration)) ? Number(raw.duration) : 30;
  const skillId = courseId !== "alle" ? cleanId(raw?.skillId, 40) ?? "" : "";
  return { courseId, skillId, mode, duration };
}

function cleanStep(step) {
  if (!step || typeof step !== "object" || Array.isArray(step)) return null;
  const id = cleanId(step.id, 96);
  const kind = STEP_KINDS.has(step.kind) ? step.kind : null;
  const courseId = COURSE_IDS.has(step.courseId) ? step.courseId : "alle";
  const refId = cleanId(step.refId, 80);
  if (!id || !kind || !refId) return null;
  const out = {
    id,
    kind,
    courseId,
    skillId: cleanId(step.skillId, 48),
    refId,
    title: String(step.title ?? "").replace(/\s+/g, " ").trim().slice(0, 120) || "Aufgabe",
    assigneeId: typeof step.assigneeId === "string" && UUID_RE.test(step.assigneeId) ? step.assigneeId : null,
    explainerLessonId: cleanId(step.explainerLessonId, 64)
  };
  if (Number.isFinite(Number(step.seed))) out.seed = Math.max(1, Math.min(999_999, Math.floor(Number(step.seed))));
  if (step.extra) out.extra = true;
  if (step.kind === "card-explain" && step.checklistVersion === 2) out.checklistVersion = 2;
  if (step.edition === 1 && kind.startsWith("path-")) out.edition = 1;
  if (step.edition === 2 && ["method-blitz", "quiz-duell", "trap-plant"].includes(step.kind)) out.edition = 2;
  if (step.kind === "trap-plant" && out.edition === 2 && [3, 4, 5, 6].includes(step.trapEdition)) out.trapEdition = step.trapEdition;
  if (Array.isArray(step.refIds)) {
    const refIds = step.refIds.slice(0, 6).map((r) => cleanId(r, 80)).filter(Boolean);
    if (refIds.length) out.refIds = refIds;
  }
  return out;
}

function cleanPackage(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw.slice(0, MAX_PACKAGE_STEPS)) {
    const cleaned = cleanStep(item);
    if (cleaned) out.push(cleaned);
  }
  return out;
}

function cleanStringMap(raw, maxEntries = 20, maxValLen = 80) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (count >= maxEntries) break;
    if (isForbiddenObjectKey(k) || !/^[a-z0-9_-]{1,40}$/i.test(k)) continue;
    Object.defineProperty(out, k, {
      value: String(v ?? "").trim().slice(0, maxValLen),
      enumerable: true,
      writable: true,
      configurable: true
    });
    count += 1;
  }
  return out;
}

// Eine noch offene alte Seite zeigt andere Antworten oder Fallen als dieser Schritt.
const oldPage = (step, payload) => ["edition", "trapEdition"].some(key => step[key] && payload[key] !== step[key]);

function cleanSubmitData(kind, raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (kind === "card-check") {
    // Eigene Antwort in einem Satz (leer = „weiß ich gerade nicht“); die alte Selbsteinschätzung bleibt lesbar.
    if (typeof raw.answer === "string") {
      return { answer: raw.answer.normalize("NFC").replace(/\s+/g, " ").trim().slice(0, 280) };
    }
    const rating = ["none", "partial", "know"].includes(raw.rating) ? raw.rating : null;
    return rating ? { rating } : null;
  }
  if (kind === "calc-peer") {
    const values = cleanStringMap(raw.values, 20, 64);
    return Object.keys(values).length ? { values } : null;
  }
  if (kind === "method-blitz" || kind === "quiz-duell" || kind === "pi-vote") {
    const pick = Number(raw.pick);
    return Number.isInteger(pick) && pick >= 0 && pick <= 10 ? { pick } : null;
  }
  if (kind === "exit-ticket") {
    const pick = Number(raw.pick);
    const q = Number(raw.q);
    return Number.isInteger(pick) && pick >= 0 && pick <= 10 && Number.isInteger(q) && q >= 0 && q < 6 ? { pick, q } : null;
  }
  if (kind === "trap-plant") {
    const stepId = cleanId(raw.stepId, 48);
    const trapCode = ["vorzeichen", "bezug", "schritt"].includes(raw.trapCode) || /^denkfehler-x?\d{1,3}-[\w-]{1,60}$/.test(raw.trapCode) ? raw.trapCode : null;
    return stepId && trapCode ? { stepId, trapCode } : null;
  }
  if (kind === "error-lab") {
    if (typeof raw.answer === "number" && Number.isInteger(raw.answer) && raw.answer >= 0 && raw.answer <= 15) {
      return { answer: raw.answer };
    }
    if (raw.answer && typeof raw.answer === "object" && !Array.isArray(raw.answer)) {
      const stepId = cleanId(raw.answer.stepId, 48);
      const reasonIndex = Number(raw.answer.reasonIndex);
      if (stepId && Number.isInteger(reasonIndex) && reasonIndex >= 0 && reasonIndex <= 15) {
        return { answer: { stepId, reasonIndex } };
      }
    }
    return null;
  }
  return null;
}

function cleanScribeResult(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const stepResults = Array.isArray(raw.stepResults)
    ? raw.stepResults.slice(0, 20).map((r) => ({
        stepId: cleanId(r?.stepId, 48) ?? "",
        status: ["correct", "follow-through", "wrong", "empty"].includes(r?.status) ? r.status : "wrong"
      }))
    : [];
  return {
    allCorrect: Boolean(raw.allCorrect),
    scoreRatio: Math.max(0, Math.min(1, Number(raw.scoreRatio) || 0)),
    stepResults
  };
}

// Hier antwortet zuerst jede Person für sich. Formel und Grundlage öffnet sie bis dahin nur für sich.
const OWN_ANSWER_KINDS = new Set(["path-check", "path-retry", "card-check", "calc-peer", "method-blitz", "quiz-duell", "pi-vote", "exit-ticket", "error-lab", "trap-plant"]);
const OLD_PAGE = "Diese Aufgabe ist neuer als deine Seite. Lade die Seite neu.";
const ownEntry = (map, id) => map && typeof map === "object" && Object.hasOwn(map, id) ? map[id] : null;

function cleanExplainerOpen(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const kind = raw.kind === "basics" ? "basics" : null;
  const id = cleanId(raw.id, 64);
  return kind && id ? { kind, id } : null;
}

function defaultState() {
  return {
    phase: "lobby", // "lobby" | "active" | "summary"
    stepIndex: 0,
    startedAt: null,
    stepStartedAt: null,
    finishedAt: null,
    stepStates: {},
    explainerOpen: null,
    formulaOpen: false,
    signals: [],
    signalCount: 0,
    breakUntil: null,
    tabletopHostId: null,
    notes: []
  };
}

// Verbirgt fremde Antworten solange ein Schritt noch nicht aufgedeckt ist (Server-Anti-Spoiler).
export function sanitizeRoomForViewer(room, members, viewerId, now = Date.now()) {
  const safeState = structuredClone(room.state ?? defaultState());
  delete safeState.creationReceipt;
  delete safeState.mixVotes;
  const myAcks=safeState.actionAcks?.[viewerId];
  delete safeState.actionAcks;
  if (myAcks?.length) safeState.myActionAcks=myAcks;
  const rawStepStates = safeState.stepStates && typeof safeState.stepStates === "object" && !Array.isArray(safeState.stepStates)
    ? safeState.stepStates
    : {};
  const stepStates = {};
  for (const [stepId, st] of Object.entries(rawStepStates)) {
    if (!isSafeStepId(stepId) || !Object.hasOwn(rawStepStates, stepId)) continue;
    if (room.config?.mode === PATH_MODE || !st || typeof st !== "object" || st.revealed || !st.submissions || typeof st.submissions !== "object") {
      setOwnStepState(stepStates, stepId, st);
      continue;
    }
    const masked = {};
    for (const [accId, sub] of Object.entries(st.submissions)) {
      if (isForbiddenObjectKey(accId)) continue;
      Object.defineProperty(masked, accId, {
        value: accId === viewerId
          ? sub
          : { submitted: true, round: sub?.round ?? 1, at: sub?.at ?? now },
        enumerable: true,
        writable: true,
        configurable: true
      });
    }
    setOwnStepState(stepStates, stepId, { ...st, submissions: masked });
  }
  safeState.stepStates = stepStates;
  // Selbst geöffnete Hilfe sieht nur, wer sie geöffnet hat.
  const helpStep = room.package?.[safeState.stepIndex];
  const help = OWN_ANSWER_KINDS.has(helpStep?.kind) ? ownEntry(getOwnStepState(stepStates, helpStep.id)?.helpBy, viewerId) : null;
  if (help?.formula) safeState.formulaOpen = true;
  if (help?.explainer) safeState.explainerOpen = help.explainer;
  for (const [stepId, st] of Object.entries(stepStates)) {
    if (st?.helpBy) { const { helpBy, ...rest } = st; setOwnStepState(stepStates, stepId, rest); }
  }
  if (safeState.lastRound) {
    safeState.lastRound = ownPathArchive(safeState.lastRound, viewerId);
    if (!safeState.lastRound) delete safeState.lastRound;
  }
  if (room.config?.mode === PATH_MODE) {
    pathRoomSummary(safeState, (members ?? []).map(member => member.account_id), viewerId);
    safeState.pathRounds = (safeState.pathRounds ?? []).map(round => ownPathArchive(round, viewerId)).filter(Boolean);
  }
  const activeMembers = (members ?? []).map((m) => ({
    accountId: m.account_id,
    displayName: m.display_name,
    avatar: cleanAvatar(safeState.avatars?.[m.account_id]),
    online: now - Number(m.last_seen ?? 0) < PRESENCE_STALE_MS,
    joinedAt: Number(m.joined_at ?? 0)
  }));
  return {
    code: room.code,
    hostId: room.host_id,
    title: room.title,
    config: room.config,
    package: Array.isArray(room.package) ? room.package : [],
    state: safeState,
    revision: room.revision,
    members: activeMembers,
    viewerId,
    hostCanBeTaken: canTakeHost(room,members,viewerId,now),
    now
  };
}

export function sanitizeDailySummary(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  const keys = Object.keys(raw).filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort().slice(-35);
  for (const day of keys) {
    const entry = raw[day];
    if (!entry || typeof entry !== "object") continue;
    const items = Math.max(0, Math.min(250, Math.floor(Number(entry.items ?? 0) || 0)));
    const cards = Math.max(0, Math.min(400, Math.floor(Number(entry.cards ?? 0) || 0)));
    const sessions = Math.max(0, Math.min(20, Math.floor(Number(entry.sessions ?? 0) || 0)));
    if (items || cards || sessions) out[day] = { items, cards, sessions };
  }
  return out;
}

function berlinIso(ts) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date(ts));
  const map = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${map.year}-${map.month}-${map.day}`;
}

// Berechnet Lernliga-Kennzahlen serverseitig aus dem echten lr_progress-Snapshot (kein Client-Spoofing).
export function deriveSocialStatsFromSnapshot(snapshot, now = Date.now()) {
  if (!snapshot || typeof snapshot !== "object") return { dailySummary: {}, masteredSkills: 0 };
  return {
    dailySummary: sanitizeDailySummary(leagueDays(snapshot.dailyLog, berlinIso(now - 31 * DAY_MS))),
    masteredSkills: Math.min(200, secureSkillCount(snapshot, now)),
  };
}

export function validateFeedEvent(raw) {
  const kind = FEED_KINDS.has(raw?.kind) ? raw.kind : null;
  const text = String(raw?.text ?? "").replace(/\s+/g, " ").trim().slice(0, 240);
  const courseId = raw?.courseId && COURSE_IDS.has(raw.courseId) && raw.courseId !== "alle" ? raw.courseId : null;
  if (!kind || text.length < 4) return null;
  return { kind, text, course_id: courseId };
}

async function resolveMemberName(db, account, requestedName, { preferRequested = false, sessionMember = null } = {}) {
  if (preferRequested && typeof requestedName === "string" && requestedName.trim()) {
    const cleaned = cleanName(requestedName, "");
    if (cleaned) return cleaned;
  }
  const hasSessionMember = sessionMember && typeof sessionMember === "object" &&
    (Object.hasOwn(sessionMember, "display_name") || Object.hasOwn(sessionMember, "email"));
  const row = hasSessionMember
    ? sessionMember
    : (await db.table("lr_members", { select: "display_name", account_id: "eq." + account, limit: 1 }))[0];
  const fromDb = row?.display_name;
  if (fromDb) return cleanName(fromDb);
  if (requestedName) return cleanName(requestedName);
  return "Teilnehmende*r";
}

const PRESENCE_MS = 30_000;
async function notePresence(db,code,member,now) {
  if (!member || Number(member.last_seen) > now-PRESENCE_MS) return;
  // Conditional update also bounds simultaneous polls/actions from two devices.
  await db.table("lr_together_members", { room_code:"eq."+code,account_id:"eq."+member.account_id,last_seen:"lte."+(now-PRESENCE_MS) },
    {method:"PATCH",body:{last_seen:now},prefer:"return=minimal"}).catch(()=>{});
}
function getMembers(db,code) {
  return db.table("lr_together_members", {select:"account_id,display_name,last_seen,joined_at",room_code:"eq."+code,order:"joined_at.asc"});
}
async function loadRoomAndMembers(db, code, knownRevision = 0, { account = null, now = Date.now() } = {}) {
  const [rooms, members] = await Promise.all([
    db.table("lr_together_rooms", { ...(knownRevision ? {select:"code,title,host_id,revision,expires_at,hostClaimedAt:state->hostClaimedAt,creationReady:state->creationReceipt->ready"} : {}), code:"eq."+code,limit:1 }),
    getMembers(db,code)
  ]);
  let room=rooms[0];
  if (!room || Number(room.expires_at)<=now) return null;
  if (knownRevision && room.revision!==knownRevision) {
    if (awaitingHost(room)) return null;
    const self = account ? members.find(m => m.account_id === account) : null;
    if (account && !self) return { room, members, unchanged: false, presenceNoted: false };
    // Re-read both together: a membership can change before this full read.
    // Overlap stale presence update with the full re-read.
    const [full] = await Promise.all([
      loadRoomAndMembers(db, code, 0, { now }),
      self ? notePresence(db, code, self, now) : Promise.resolve()
    ]);
    return full ? { ...full, presenceNoted: Boolean(self) } : null;
  }
  return { room, members, unchanged: Boolean(knownRevision), presenceNoted: false };
}

// Schreibt eine Raumänderung nur, wenn seit dem Lesen niemand anders geschrieben hat (Revision),
// sonst wird neu gelesen und erneut angewendet. `mutate` bekommt den frischen Raum und liefert die Felder.
async function patchRoomLocked(db, code, mutate, initialRoom = null) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const room = attempt === 0 && initialRoom
      ? initialRoom
      : (await db.table("lr_together_rooms", { code: "eq." + code, limit: 1 }))[0];
    if (!room) return null;
    const changes = mutate(room);
    if (!changes) return room;
    const now = Date.now();
    const revision = (room.revision ?? 1) + 1;
    const patched = await db.table("lr_together_rooms", { code: "eq." + code, revision: "eq." + (room.revision ?? 1) }, {
      method: "PATCH", body: { ...changes, revision, updated_at: now }, prefer: "return=representation"
    });
    if (Array.isArray(patched) && patched.length === 1) return patched[0];
  }
  return null;
}

async function readJson(request, readBody, limit = 131_072) {
  if (request.headers["content-type"]?.split(";")[0] !== "application/json") {
    throw Object.assign(new Error(), { requestError: 403 });
  }
  try {
    return JSON.parse(await readBody(request, limit));
  } catch (error) {
    if (error.requestError) throw error;
    throw Object.assign(new Error(), { requestError: 400 });
  }
}

async function createRoom(request, db, account, readBody, sameOrigin, sessionMember = null) {
  if (!sameOrigin(request)) return Response.json({ error:"Ungültiger Ursprung" },{status:403});
  const input=await readJson(request,readBody,131_072);
  const key=String(input?.creationKey ?? "");
  if (!UUID_RE.test(key)) return Response.json({error:"Bitte lade den Lernraum neu, um einen Tisch zu erstellen."},{status:400});
  const now=Date.now();
  const firstCode=codeForCreation(account,key,0);
  const [, firstRows, hosted] = await Promise.all([
    db.table("lr_together_rooms",{expires_at:"lt."+now},{method:"DELETE",prefer:"return=minimal"}).catch(()=>{}),
    db.table("lr_together_rooms",{code:"eq."+firstCode,limit:1}),
    db.table("lr_together_rooms",{select:"code",host_id:"eq."+account,expires_at:"gt."+now,limit:MAX_ACTIVE_ROOMS_PER_HOST})
  ]);
  const owned = room => room?.state?.creationReceipt?.key===key && room.state.creationReceipt.owner===account;
  let room;
  for(let n=0;n<8;n++){
    const code=n===0 ? firstCode : codeForCreation(account,key,n);
    const get=async()=> (await db.table("lr_together_rooms",{code:"eq."+code,limit:1}))[0];
    const found=n===0 ? firstRows[0] : await get();
    if(owned(found)){room=found;break;}
    if(found)continue;
    if(hosted.length>=MAX_ACTIVE_ROOMS_PER_HOST) return Response.json({error:"Du leitest bereits mehrere aktive Räume."},{status:429});
    const state=defaultState(),avatar=cleanAvatar(input?.avatar);
    if(avatar)state.avatars={[account]:avatar};
    state.creationReceipt={key,owner:account,ready:false};
    const draft={code,host_id:account,config:cleanConfig(input?.config),package:cleanPackage(input?.package),
      title:cleanName(input?.title || "Gemeinsame Lernsession"),state,revision:1,created_at:now,updated_at:now,expires_at:now+ROOM_TTL_MS};
    const inserted=await db.table("lr_together_rooms",{}, {method:"POST",body:draft,prefer:"resolution=ignore-duplicates,return=representation"});
    const written=Array.isArray(inserted) && inserted.length===1 ? inserted[0] : await get();
    if(owned(written)){room=written;break;}
    if(!written) return Response.json({error:"Der Raum wurde noch nicht bestätigt. Bitte versuche es erneut."},{status:503});
  }
  if(!room) return Response.json({error:"Kein freier Raumcode verfügbar."},{status:503});
  let members;
  if(awaitingHost(room)){
    const member={room_code:room.code,account_id:account,display_name:await resolveMemberName(db,account,input?.displayName,{sessionMember}),
      weak_skills:[],last_seen:now,joined_at:now};
    // Per-room membership has a primary key; repeated or concurrent creates
    // resume this draft without replacing an already acknowledged member.
    await db.table("lr_together_members",{}, {method:"POST",body:member,prefer:"resolution=ignore-duplicates,return=minimal"});
    [room, members] = await Promise.all([
      patchRoomLocked(db,room.code,current=>awaitingHost(current)?{state:{...current.state,creationReceipt:{...current.state.creationReceipt,ready:true}}}:null,room),
      getMembers(db,room.code)
    ]);
    if(!room || awaitingHost(room)) return Response.json({error:"Der Raum wurde noch nicht bestätigt. Bitte versuche es erneut."},{status:503});
  } else {
    members=await getMembers(db,room.code);
  }
  if(!members.some(m=>m.account_id===account)) return Response.json({error:"Du hast diesen Tisch bereits verlassen."},{status:410});
  return Response.json(sanitizeRoomForViewer(room,members,account,now),{status:201});
}

async function joinRoom(request, db, account, code, readBody, sameOrigin, sessionMember = null) {
  if (!sameOrigin(request)) return Response.json({ error: "Ungültiger Ursprung" }, { status: 403 });
  const input = await readJson(request, readBody, 16_384);
  const [loaded, displayName] = await Promise.all([
    loadRoomAndMembers(db, code),
    resolveMemberName(db, account, input?.displayName, { sessionMember })
  ]);
  if (!loaded || awaitingHost(loaded.room)) return Response.json({ error: "Dieser Raum existiert nicht mehr oder ist abgelaufen." }, { status: 404 });

  const now = Date.now();
  const avatar = cleanAvatar(input?.avatar);
  const existingMember = loaded.members.find((m) => m.account_id === account);
  const exists = Boolean(existingMember);
  if (!exists && loaded.room.config?.mode === PATH_MODE && loaded.room.state?.phase === "summary") {
    return Response.json({ error: "Diese Lernsession ist abgeschlossen. Öffnet für das nächste Treffen einen neuen Raum." }, { status: 409 });
  }
  if (!exists && loaded.members.length >= 6) {
    return Response.json({ error: "Dieser Tisch ist voll (6 Personen). Teilt euch am besten in zwei Dreiergruppen auf." }, { status: 409 });
  }
  const needsAvatar = Boolean(avatar && loaded.room.state?.avatars?.[account] !== avatar);
  const avatarWrite = needsAvatar
    ? patchRoomLocked(db, code, (room) => {
      const nextState = structuredClone(room.state ?? defaultState());
      if (nextState.avatars?.[account] === avatar) return null;
      nextState.avatars = { ...(nextState.avatars ?? {}), [account]: avatar };
      return { state: nextState };
    }, loaded.room).catch(() => null)
    : Promise.resolve(loaded.room);
  const memberSelect = "account_id,display_name,last_seen,joined_at";
  const memberWrite = exists
    ? db.table("lr_together_members", ...projectedWrite(
      { room_code: "eq." + code, account_id: "eq." + account },
      memberSelect,
      "PATCH",
      { display_name: displayName, weak_skills: [], last_seen: now }
    ))
    : db.table("lr_together_members", ...projectedWrite(
      {},
      memberSelect,
      "POST",
      { room_code: code, account_id: account, display_name: displayName, weak_skills: [], last_seen: now, joined_at: now },
      "resolution=merge-duplicates,return=representation"
    ));
  const [roomAfterAvatar, memberRows] = await Promise.all([avatarWrite, memberWrite]);
  const returnedMember = Array.isArray(memberRows) && memberRows.length === 1 ? memberRows[0] : null;
  if ((needsAvatar && !roomAfterAvatar) || !returnedMember) {
    const fresh = await loadRoomAndMembers(db, code);
    if (!fresh || awaitingHost(fresh.room)) return Response.json({ error: "Dieser Raum existiert nicht mehr oder ist abgelaufen." }, { status: 404 });
    wakeRoom(code, fresh.room.revision !== loaded.room.revision ? "revision" : "presence");
    return Response.json(sanitizeRoomForViewer(fresh.room, fresh.members, account, now));
  }
  const finalRoom = roomAfterAvatar ?? loaded.room;
  if (!finalRoom || Number(finalRoom.expires_at) <= now || awaitingHost(finalRoom)) {
    return Response.json({ error: "Dieser Raum existiert nicht mehr oder ist abgelaufen." }, { status: 404 });
  }
  const updatedMember = {
    account_id: returnedMember.account_id ?? account,
    display_name: returnedMember.display_name ?? displayName,
    last_seen: returnedMember.last_seen ?? now,
    joined_at: returnedMember.joined_at ?? existingMember?.joined_at ?? now
  };
  const finalMembers = exists
    ? loaded.members.map((m) => (m.account_id === account ? updatedMember : m))
    : [...loaded.members, updatedMember];
  wakeRoom(code, needsAvatar && finalRoom.revision !== loaded.room.revision ? "revision" : "presence");
  return Response.json(sanitizeRoomForViewer(finalRoom, finalMembers, account, now));
}

function canTakeHost(room,members,account,now){
  if(room.host_id===account)return false;
  const host=members.find(m=>m.account_id===room.host_id);
  return !host || now-Math.max(Number(host.last_seen)||0,Number(room.state?.hostClaimedAt ?? room.hostClaimedAt)||0)>=HOST_TAKEOVER_IDLE_MS;
}
function stepAudience(state,step,members){
  if(!step || !isSafeStepId(step.id))return;
  let st=getOwnStepState(state.stepStates,step.id);
  if(!st || typeof st!=="object"){
    st=setOwnStepState(state.stepStates,step.id,{revealed:false,round:1,submissions:{}});
  }
  if(!st)return;
  st.audience??=members.map(member=>member.account_id);
}
const NEEDS_CONTEXT = new Set([...PATH_ACTIONS.filter(action => action !== "path-report"), "submit","post-rate","scribe-update","claim-scribe","reveal","discuss","reopen-round","checklist-toggle","plant-trap","plausibility-vote","group-decision","explain-rate","step","add-extra","finish","reset-lobby","start","configure"]);
const INDIVIDUAL_ACTION = new Set(["submit","post-rate","scribe-update","claim-scribe","plant-trap","plausibility-vote"]);
function contextMatches(room, account, action, context) {
  const state=room.state ?? defaultState(), stepId=room.package?.[state.stepIndex]?.id ?? "";
  const st=getOwnStepState(state.stepStates, stepId);
  if (!context || state.phase!==context.phase || (state.startedAt ?? null)!==context.startedAt ||
      (state.stepStartedAt ?? null)!==context.stepStartedAt || stepId!==context.stepId ||
      (st?.round ?? 1)!==context.round ||
      (state.pathReviewIndex ?? null)!==(context.pathReviewIndex ?? null)) return false;
  const sub = st?.submissions && typeof st.submissions === "object" && Object.hasOwn(st.submissions, account) ? st.submissions[account] : null;
  if ((action==="submit" || action==="path-answer") && (sub?.at ?? null)!==context.answerAt) return false;
  return true;
}

// Reine Zustandsübergangs-Funktion (auch direkt im Unit-Test prüfbar).
// Wessen Handy beim Rundenwechsel aus war, holt seine Antworten beim nächsten Öffnen aus dieser Ablage nach.
// Nur die letzte Runde bleibt, und nur, was für den eigenen Lernstand zählt.
function archiveRound(state, pkg) {
  if (!["active", "summary"].includes(state.phase) || !state.startedAt) return;
  const stepStates = {};
  const steps = pkg.filter(step => {
    const st = getOwnStepState(state.stepStates, step?.id);
    if (!st || !st.explainPartialAt && !Object.keys(st.submissions ?? {}).length) return false;
    const { revealed, solutionShown, plantedTrapId, submissions = {}, explainPartialAt } = st;
    return setOwnStepState(stepStates, step.id, { revealed, solutionShown, plantedTrapId, submissions, ...(explainPartialAt ? { explainPartialAt } : {}) });
  });
  if (steps.length) state.lastRound = { phase: "summary", startedAt: state.startedAt, evidenceVersion: state.evidenceVersion, package: steps, stepStates };
}

export function reduceRoomAction(room, members, account, action, payload = {}, now = Date.now()) {
  const member = members.find((m) => m.account_id === account);
  if (!member) return { error: "Tritt dem Raum zuerst bei.", status: 403 };

  const isHost = room.host_id === account;
  const state = structuredClone(room.state ?? defaultState());
  if (!state.stepStates || typeof state.stepStates !== "object" || Array.isArray(state.stepStates)) {
    state.stepStates = {};
  }
  let config = room.config;
  let pkg = Array.isArray(room.package) ? room.package : [];
  let pkgChanged = false;
  let hostId = room.host_id;
  let title = room.title;

  const ensureMutablePkg = () => {
    if (!pkgChanged) {
      pkg = structuredClone(pkg);
      pkgChanged = true;
    }
    return pkg;
  };

  const ensureStep = (stepId) => {
    if (!isSafeStepId(stepId)) return null;
    let st = getOwnStepState(state.stepStates, stepId);
    if (!st || typeof st !== "object") {
      st = setOwnStepState(state.stepStates, stepId, { revealed: false, round: 1, submissions: {} });
    }
    if (!st.submissions || typeof st.submissions !== "object" || Array.isArray(st.submissions)) {
      st.submissions = {};
    }
    return st;
  };

  const findStep = (stepId) => {
    const id = String(stepId ?? "");
    if (!isSafeStepId(id)) return undefined;
    return pkg.find((s) => s.id === id);
  };

  const currentStep=pkg[state.stepIndex];
  const audience=getOwnStepState(state.stepStates, currentStep?.id)?.audience;
  if (config?.mode !== PATH_MODE && state.phase==="active" && Array.isArray(audience) && !audience.includes(account) && INDIVIDUAL_ACTION.has(action)) {
    return {error:"Du kannst ab der nächsten neuen Aufgabe mitmachen.",status:409};
  }

  // Solange alle für sich rechnen, öffnet jede Person Formel und Grundlage nur für sich. Sonst sähen
  // auch die anderen die Hilfe, und ihre eigene Lösung zählte nicht mehr als selbstständig.
  const privateHelp = (kind, value) => {
    if (!OWN_ANSWER_KINDS.has(currentStep?.kind)) return false;
    const st = ensureStep(currentStep.id);
    if (!st) return false;
    const hidden = !st.revealed, before = ownEntry(st.helpBy, account);
    if (before || (hidden && value)) {
      st.helpBy = { ...st.helpBy, [account]: { ...before, [kind]: hidden && value ? value : null } };
    }
    return hidden;
  };

  if (action === "mix-vote") {
    if (config?.courseId === payload.courseId && config.mode !== PATH_MODE && !config.skillId) addMixVote(state, account, payload.topics);
    return { hostId, title, config, pkg, state };
  }
  if (config?.mode === PATH_MODE && PATH_ACTIONS.includes(action)) {
    const result = pathTransition({
      state, pkg, accounts: members.map(item => item.account_id), account, isHost, action, payload, now,
      nextPackage: cleanPackage(payload.package).filter(step => step.courseId === config.courseId)
    });
    if (result.error) return result;
    if (result.nextPackage) {
      archiveRound(state, pkg);
      state.pathRounds = [...(state.pathRounds ?? []), state.lastRound].filter(Boolean).slice(-15);
      delete state.lastRound;
      pkg = result.nextPackage;
      pkgChanged = true;
      state.stepIndex = 0;
      state.startedAt = now;
      state.stepStartedAt = now;
      state.stepStates = {};
      state.explainerOpen = null;
      state.formulaOpen = false;
    }
    return { hostId, title, config, pkg, pkgChanged, state };
  }
  if (config?.mode === PATH_MODE && action === "configure" && state.phase !== "lobby") {
    return { error: "Der gemeinsame Lernweg läuft bereits oder ist abgeschlossen.", status: 409 };
  }
  if (config?.mode === PATH_MODE && ["step","reveal","reset-lobby","add-extra","group-decision","reopen-round"].includes(action)) {
    return { error: "Folgt dem gemeinsamen Lernweg.", status: 409 };
  }
  if (action === "configure") {
    if (!isHost) return { error: "Nur die Raumleitung kann das Paket ändern.", status: 403 };
    if (config.courseId !== payload.config?.courseId || config.mode !== payload.config?.mode || config.skillId !== payload.config?.skillId) delete state.mixVotes;
    config = cleanConfig(payload.config);
    if (Array.isArray(payload.package)) {
      pkg = cleanPackage(payload.package);
      pkgChanged = true;
    }
    if (typeof payload.title === "string" && payload.title.trim()) title = cleanName(payload.title, title);
  } else if (action === "start") {
    if (!isHost) return { error: "Nur die Raumleitung startet die Session.", status: 403 };
    if (config?.mode === PATH_MODE && state.phase !== "lobby") return { error: "Dieser Lernweg läuft bereits oder ist abgeschlossen.", status: 409 };
    archiveRound(state, pkg);
    if (Array.isArray(payload.package) && payload.package.length) {
      pkg = cleanPackage(payload.package);
      pkgChanged = true;
    }
    if (state.phase === "lobby") {
      const mixed = selectMix(config, pkg, cleanPackage(payload.choices), state);
      if (mixed !== pkg) {
        pkg = mixed;
        pkgChanged = true;
      }
    }
    if (!pkg.length) return { error: "Das Arbeitspaket enthält keine Aufgaben.", status: 400 };
    state.phase = "active";
    state.stepIndex = 0;
    state.startedAt = now;
    state.evidenceVersion = 1;
    state.continuityVersion = 1;
    state.stepStartedAt = now;
    state.finishedAt = null;
    state.stepStates = {};
    if (pkg[0] && isSafeStepId(pkg[0].id)) {
      setOwnStepState(state.stepStates, pkg[0].id, { revealed: false, round: 1, startedAt: now, submissions: {} });
    }
    stepAudience(state,pkg[0],members);
    state.explainerOpen = null;
    state.formulaOpen = false;
    state.breakUntil = null;
    state.signalCount = 0;
  } else if (action === "submit") {
    const stepObj = findStep(payload.stepId);
    if (!stepObj) return { error: "Unbekannter Schritt.", status: 400 };
    const cleanData = cleanSubmitData(stepObj.kind, payload.data);
    if (!cleanData) return { error: "Ungültige Eingabe für diesen Schritt.", status: 400 };
    if (oldPage(stepObj, payload)) return { error: OLD_PAGE, status: 409 };
    const st = ensureStep(stepObj.id);
    if (!st.startedAt) st.startedAt = state.stepStartedAt ?? now;
    const prev = st.submissions[account];
    if (state.evidenceVersion === 1 && (state.phase !== "active" || pkg[state.stepIndex]?.id !== stepObj.id || st.revealed)) {
      return { error: "Diese Abgabe ist bereits geschlossen.", status: 409 };
    }
    const round = st.round ?? 1;
    const first = round === 1;
    if (stepObj.kind === "calc-peer") cleanData.calcHint = ownEntry(st.helpBy, account) ? 1 : st.calcHint ?? 0;
    else if (stepObj.kind !== "card-check" && ownEntry(st.helpBy, account)) cleanData.hint = 1;
    // Das Austrittsticket zählt nur mit der ersten Antwort.
    if (stepObj.kind === "exit-ticket" && prev) return { error: "Du hast dein Austrittsticket schon abgegeben.", status: 409 };
    st.submissions[account] = {
      ...cleanData,
      // Bei der Abstimmung zählt als „vorher“ die letzte Antwort aus Runde 1, nicht der erste Klick.
      firstAttempt: first ? cleanData : prev?.firstAttempt ?? cleanData,
      firstRound: first ? 1 : prev?.firstRound ?? round,
      firstAt: first ? now : prev?.firstAt ?? now,
      round: st.round ?? 1,
      at: now
    };
    const activeIds = members
      .filter((m) => !st.audience || st.audience.includes(m.account_id))
      .filter((m) => stepObj.kind !== "trap-plant" || m.account_id !== stepObj.assigneeId)
      .map((m) => m.account_id);
    if (payload.autoReveal && (stepObj.kind !== "trap-plant" || st.plantedTrapId) && activeIds.length > 0 && activeIds.every((id) => st.submissions[id]?.round === (st.round ?? 1))) {
      if (stepObj?.kind === "card-check") st.cardAudience ??= st.audience ?? members.map(m => m.account_id);
      st.revealed = true;
    }
  } else if (action === "post-rate") {
    const stepObj = findStep(payload.stepId);
    if (!stepObj || stepObj.kind !== "card-check") return { error: "Unbekannter Karten-Schritt.", status: 400 };
    const rating = ["none", "partial", "know"].includes(payload.rating) ? payload.rating : null;
    if (!rating) return { error: "Ungültige Bewertung.", status: 400 };
    const st = ensureStep(stepObj.id);
    const prev = st.submissions[account];
    if (state.phase !== "active" || pkg[state.stepIndex]?.id !== stepObj.id || !st.revealed ||
        typeof prev?.answer !== "string" || (!prev.answer.trim() && payload.rating !== "none")) {
      return { error: "Nur eine eigene Antwort vor dem Aufdecken kann hier bewertet werden.", status: 409 };
    }
    if (!["none","partial","know"].includes(payload.rating) || (prev.postRating && prev.postRating !== payload.rating)) {
      return { error: "Diese Bewertung ist bereits abgeschlossen oder ungültig.", status: 409 };
    }
    st.submissions[account] = { ...prev, postRating: rating, postAt: prev.postAt ?? now };
  } else if (action === "reveal") {
    if (!isHost) return { error: "Nur die Raumleitung deckt auf.", status: 403 };
    const stepObj = findStep(payload.stepId);
    if (!stepObj) return { error: "Unbekannter Schritt.", status: 400 };
    const st = ensureStep(stepObj.id);
    if (stepObj.kind === "trap-plant" && !st.plantedTrapId) return { error: "Zuerst muss die Falle gelegt sein.", status: 409 };
    if (stepObj.kind === "card-check") st.cardAudience ??= st.audience ?? members.map(m => m.account_id);
    st.revealed = true;
    if (payload.showSolution) {
      st.solutionShown = true;
      st.discussUntil = null;
    }
  } else if (action === "discuss") {
    // „Handys runter“: gemeinsamer Diskussions-Timer, den jede Person am Tisch starten oder beenden darf.
    const stepObj = findStep(payload.stepId);
    if (!stepObj) return { error: "Unbekannter Schritt.", status: 400 };
    const st = ensureStep(stepObj.id);
    const minutes = Number(payload.minutes);
    st.discussUntil = Number.isFinite(minutes) && minutes > 0 ? now + Math.min(5, Math.max(1, minutes)) * 60_000 : null;
  } else if (action === "reopen-round") {
    if (!isHost) return { error: "Nur die Raumleitung startet eine neue Runde.", status: 403 };
    const stepObj = findStep(payload.stepId);
    if (!stepObj) return { error: "Unbekannter Schritt.", status: 400 };
    const st = ensureStep(stepObj.id);
    if (state.evidenceVersion === 1 && (state.phase !== "active" || pkg[state.stepIndex]?.id !== stepObj.id || !["pi-vote","calc-peer"].includes(stepObj.kind) || !st.revealed || st.solutionShown)) return {error:"Eine weitere Abstimmung ist hier nicht möglich.",status:409};
    st.round = (st.round ?? 1) + 1;
    st.audience = members.map(m => m.account_id);
    st.revealed = false;
    st.solutionShown = false;
    delete st.helpBy;
    state.explainerOpen = null;
    state.formulaOpen = false;
    st.discussUntil = null;
    state.stepStartedAt = now;
  } else if (action === "claim-scribe") {
    const stepObj = findStep(payload.stepId);
    if (!stepObj || stepObj.kind !== "calc-scribe") return { error: "Kein gemeinsamer Rechenschritt.", status: 400 };
    let nextAssignee = account;
    if (payload.targetAccountId && payload.targetAccountId !== account) {
      if (stepObj.assigneeId !== account && !isHost) {
        return { error: "Nur die aktuell schreibende Person oder die Leitung kann den Stift weitergeben.", status: 403 };
      }
      if (!members.some((m) => m.account_id === payload.targetAccountId)) {
        return { error: "Zielperson ist nicht im Raum.", status: 400 };
      }
      nextAssignee = payload.targetAccountId;
    }
    if (stepObj.assigneeId !== nextAssignee) {
      const mutableStep = ensureMutablePkg().find((s) => s.id === stepObj.id);
      if (mutableStep) mutableStep.assigneeId = nextAssignee;
    }
  } else if (action === "scribe-update") {
    const stepObj = findStep(payload.stepId);
    if (!stepObj || stepObj.kind !== "calc-scribe") return { error: "Unbekannter Schritt.", status: 400 };
    if (stepObj.assigneeId && stepObj.assigneeId !== account && !isHost) {
      return { error: "Gerade schreibt jemand anderes — übernimm zuerst die Eingabe.", status: 403 };
    }
    const st = ensureStep(stepObj.id);
    st.scribeValues = cleanStringMap(payload.values, 20, 64);
    if (payload.checked) {
      st.scribeChecked = true;
      st.revealed = true;
      st.solutionShown = true;
      st.scribeResult = cleanScribeResult(payload.result);
    }
  } else if (action === "scribe-react") {
    const stepObj = findStep(payload.stepId);
    if (!stepObj || stepObj.kind !== "calc-scribe") return { error: "Unbekannter Schritt.", status: 400 };
    const st = ensureStep(stepObj.id);
    st.scribeReactions ??= {};
    st.scribeReactions[account] = { kind: payload.kind === "check" ? "check" : "ok", at: now };
  } else if (action === "checklist-toggle") {
    const stepObj = findStep(payload.stepId);
    if (!stepObj || stepObj.kind !== "card-explain") return { error: "Unbekannter Erklär-Schritt.", status: 400 };
    if (stepObj.assigneeId === account) return { error: "Die Checkliste haken die Zuhörenden ab.", status: 403 };
    const st = ensureStep(stepObj.id);
    if (payload.nudge) {
      st.nudgeAt = now;
    } else {
      if (stepObj.checklistVersion === 2 && payload.checklistVersion !== 2) {
        return { error: "Diese Erklär-Checkliste ist neuer. Ladet die Seite neu.", status: 409 };
      }
      const idx = Number(payload.index);
      if (!Number.isInteger(idx) || idx < 0 || idx > 10) return { error: "Ungültiger Checkpunkt.", status: 400 };
      const set = new Set(Array.isArray(st.checklistChecked) ? st.checklistChecked : []);
      if (set.has(idx)) set.delete(idx);
      else set.add(idx);
      st.checklistChecked = [...set].sort((a, b) => a - b);
    }
  } else if (action === "plant-trap") {
    const stepObj = findStep(payload.stepId);
    if (!stepObj || stepObj.kind !== "trap-plant") return { error: "Unbekannter Fallen-Schritt.", status: 400 };
    // Fehlt die ausgewählte Person im Raum, springt nur die Raumleitung ein (wie in der Ansicht).
    const planterHere = members.some((m) => m.account_id === stepObj.assigneeId);
    if (stepObj.assigneeId !== account && (planterHere || !isHost)) {
      return { error: "Nur die ausgewählte Person legt diese Falle.", status: 403 };
    }
    if (oldPage(stepObj, payload)) return { error: OLD_PAGE, status: 409 };
    const trapId = cleanId(payload.trapId, 80);
    if (!trapId) return { error: "Ungültige Falle.", status: 400 };
    const st = ensureStep(stepObj.id);
    // Die anderen suchen schon nach der ersten Falle. Ein Austausch würde ihre Antworten falsch machen.
    if (st.plantedTrapId && st.plantedTrapId !== trapId) return { error: "Die Falle liegt schon.", status: 409 };
    if (stepObj.assigneeId !== account) {
      const mutableStep = ensureMutablePkg().find((s) => s.id === stepObj.id);
      if (mutableStep) mutableStep.assigneeId = account;
    }
    st.plantedTrapId = trapId;
    st.plantedAt = now;
  } else if (action === "plausibility-vote") {
    const stepObj = findStep(payload.stepId);
    if (!stepObj || stepObj.kind !== "calc-peer") return { error: "Unbekannter Rechenschritt.", status: 400 };
    const choice = ["high", "low", "pos", "neg"].includes(payload.choice) ? payload.choice : null;
    if (!choice) return { error: "Ungültige Schätzung.", status: 400 };
    const st = ensureStep(stepObj.id);
    st.plausibility ??= {};
    st.plausibility[account] = choice;
  } else if (action === "group-decision") {
    if (!isHost) return { error: "Nur die Raumleitung schließt die Karte ab.", status: 403 };
    const stepObj = findStep(payload.stepId);
    if (!stepObj) return { error: "Unbekannter Schritt.", status: 400 };
    const st = ensureStep(stepObj.id);
    st.groupOutcome = payload.outcome === "requeue" ? "requeue" : "closed";
    st.revealed = true;
    if (payload.requeueStep && pkg.length < MAX_PACKAGE_STEPS && !st.requeued) {
      const cleanedRequeue = cleanStep(payload.requeueStep);
      if (cleanedRequeue) {
        const insertAt = Math.min(pkg.length, (state.stepIndex ?? 0) + 3);
        ensureMutablePkg().splice(insertAt, 0, cleanedRequeue);
        st.requeued=true;
      }
    }
  } else if (action === "explain-rate") {
    const stepObj = findStep(payload.stepId);
    if (!stepObj) return { error: "Unbekannter Schritt.", status: 400 };
    if (!isHost && stepObj.assigneeId === account) {
      return { error: "Die Zuhörenden oder die Raumleitung bewerten die Erklärung.", status: 403 };
    }
    const st = ensureStep(stepObj.id);
    st.revealed = true;
    st.explainRating = ["clear", "partial"].includes(payload.rating) ? payload.rating : "partial";
    // „Noch etwas offen“ legt der erklärenden Person die Karte wieder vor. An einem gemeinsamen Gerät ist offen, wer erklärt hat.
    if (st.explainRating === "partial" && payload.track === true) st.explainPartialAt ??= now;
    else if (st.explainRating === "clear") delete st.explainPartialAt; // war ein Versehen
  } else if (action === "step") {
    if (!isHost) return { error: "Nur die Raumleitung wechselt den Schritt.", status: 403 };
    const target = Number(payload.index);
    if (Number.isInteger(target) && target >= 0 && target < pkg.length) {
      state.stepIndex = target;
      state.stepStartedAt = now;
      const targetStep = pkg[target];
      if (targetStep) {
        const st = ensureStep(targetStep.id);
        if (st && !st.startedAt) st.startedAt = now;
        stepAudience(state,targetStep,members);
      }
      state.explainerOpen = null;
      state.formulaOpen = false;
    } else if (target >= pkg.length) {
      state.phase = "summary";
      state.finishedAt = now;
      state.explainerOpen = null;
      state.formulaOpen = false;
    }
  } else if (action === "add-extra") {
    if (!isHost) return { error: "Nur die Raumleitung fügt Extra-Aufgaben hinzu.", status: 403 };
    if (pkg.length >= MAX_PACKAGE_STEPS) return { error: "40 Aufgaben erreicht. Startet eine neue Runde.", status: 409 };
    const cleanedExtra = cleanStep(payload.step);
    if (cleanedExtra) {
      const insertAt = Math.min(pkg.length, (state.stepIndex ?? 0) + 1);
      ensureMutablePkg().splice(insertAt, 0, cleanedExtra);
      if (payload.jump) {
        state.stepIndex = insertAt;
        state.stepStartedAt = now;
        stepAudience(state,pkg[state.stepIndex],members);
        state.explainerOpen = null;
        state.formulaOpen = false;
      }
    }
  } else if (action === "toggle-explainer") {
    const explainer = cleanExplainerOpen(payload.explainer), own = privateHelp("explainer", explainer);
    if (!own || !explainer) state.explainerOpen = explainer;
  } else if (action === "toggle-formula") {
    const open = Boolean(payload.open), own = privateHelp("formula", open);
    if (!own || !open) state.formulaOpen = open;
  } else if (action === "set-tabletop") {
    if (payload.enabled) {
      state.tabletopHostId = account;
    } else if (state.tabletopHostId === account || isHost) {
      state.tabletopHostId = null;
    }
  } else if (action === "set-avatar") {
    const avatar = cleanAvatar(payload.avatar);
    if (avatar) state.avatars = { ...(state.avatars ?? {}), [account]: avatar };
  } else if (action === "signal") {
    const kind = ["doubt", "slow", "discuss"].includes(payload.kind) ? payload.kind : "doubt";
    state.signals = [...(state.signals ?? []).filter((s) => now - s.at < 180_000), { at: now, kind }].slice(-8);
    state.signalCount = (state.signalCount ?? 0) + 1;
  } else if (action === "clear-signals") {
    if (!isHost) return { error: "Nur die Raumleitung quittiert Signale.", status: 403 };
    state.signals = [];
  } else if (action === "toggle-break") {
    if (!isHost) return { error: "Nur die Raumleitung steuert Pausen.", status: 403 };
    state.breakUntil = payload.minutes ? now + Math.min(15, Math.max(1, Number(payload.minutes))) * 60_000 : null;
  } else if (action === "add-note") {
    const text = String(payload.text ?? "").replace(/\s+/g, " ").trim().slice(0, 280);
    if (text) {
      state.notes = [...(state.notes ?? []), { id: randomUUID(), author: member.display_name, text, at: now }].slice(-MAX_NOTES);
    }
  } else if (action === "take-host") {
    if(!isHost && !canTakeHost(room,members,account,now)) {
      return {error:"Die aktuelle Raumleitung kann nach einer Minute ohne Kontakt übernommen werden.",status:409};
    }
    hostId=account;
    state.hostClaimedAt=now;
  } else if (action === "finish") {
    if (!isHost) return { error: "Nur die Raumleitung beendet die Session.", status: 403 };
    if (config?.mode === PATH_MODE && currentStep?.kind === "path-check") {
      const step = ensureStep(currentStep.id);
      step.revealed = true;
    }
    state.phase = "summary";
    state.finishedAt = now;
    state.explainerOpen = null;
    state.formulaOpen = false;
  } else if (action === "reset-lobby") {
    if (!isHost) return { error: "Nur die Raumleitung startet eine neue Runde.", status: 403 };
    const visited = pkg.filter(step => getOwnStepState(state.stepStates, step?.id)?.audience);
    state.usedRefs = [...new Set([...(state.usedRefs ?? []), ...visited.flatMap(step => step.refIds ?? [step.refId])])];
    archiveRound(state, pkg);
    if (Array.isArray(payload.package)) {
      pkg = cleanPackage(payload.package);
      pkgChanged = true;
    }
    state.phase = "lobby";
    state.stepIndex = 0;
    state.stepStartedAt = null;
    state.stepStates = {};
    if (pkg[0] && isSafeStepId(pkg[0].id)) {
      setOwnStepState(state.stepStates, pkg[0].id, { revealed: false, round: 1, startedAt: now, submissions: {} });
    }
    state.explainerOpen = null;
    state.formulaOpen = false;
    state.breakUntil = null;
  } else {
    return { error: "Unbekannte Aktion.", status: 400 };
  }

  return { hostId, title, config, pkg, pkgChanged, state };
}

async function applyRoomAction(request, db, account, code, readBody, sameOrigin) {
  if (!sameOrigin(request)) return Response.json({ error: "Ungültiger Ursprung" }, { status: 403 });
  const input = await readJson(request, readBody, 131_072);
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return Response.json({ error: "Anfrage ungültig." }, { status: 400 });
  }
  const action = String(input.action ?? "");
  const rawPayload = input.payload;
  if (rawPayload !== undefined && (!rawPayload || typeof rawPayload !== "object" || Array.isArray(rawPayload))) {
    return Response.json({ error: "Anfrage ungültig." }, { status: 400 });
  }
  const payload = rawPayload ?? {};

  // Optimistic Locking mit bis zu 3 Wiederholungen verhindert Lost-Updates bei gleichzeitigem Tippen/Abstimmen!
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const loaded = await loadRoomAndMembers(db, code);
    if (!loaded || awaitingHost(loaded.room)) return Response.json({error:"Raum nicht gefunden."},{status:404});
    const {room,members}=loaded, now=Date.now();
    const member=members.find(m=>m.account_id===account);
    if(!member) return Response.json({error:"Tritt dem Raum zuerst bei."},{status:403});
    const id=typeof input.actionId==="string" && UUID_RE.test(input.actionId) ? input.actionId : "";
    const acks=room.state?.actionAcks?.[account] ?? [];
    if(id && acks.includes(id)) return Response.json(sanitizeRoomForViewer(room,members,account,now));
    if((room.state?.continuityVersion || input.context) && NEEDS_CONTEXT.has(action) && (!contextMatches(room,account,action,input.context) ||
      (payload.stepId!==undefined && payload.stepId!==input.context.stepId))){
      return Response.json({error:"Der Tisch ist inzwischen weiter. Dein alter Stand wurde nicht übertragen."},{status:409});
    }
    const reduced=reduceRoomAction(room,members,account,action,payload,now);
    if(reduced.error)return Response.json({error:reduced.error},{status:reduced.status});
    if(id) reduced.state.actionAcks={...reduced.state.actionAcks,[account]:[...acks,id].slice(-16)};
    const nextRevision = (room.revision ?? 1) + 1;
    const [patched] = await Promise.all([
      db.table(
        "lr_together_rooms",
        ...projectedWrite(
          { code: "eq." + code, revision: "eq." + (room.revision ?? 1) },
          "revision",
          "PATCH",
          {
            host_id: reduced.hostId,
            // Aufgabenplan und Einstellungen sind groß und ändern sich selten. Nur Geändertes neu schreiben.
            ...(reduced.title !== room.title ? { title: reduced.title } : {}),
            ...(reduced.config !== room.config ? { config: reduced.config } : {}),
            ...(reduced.pkgChanged ? { package: reduced.pkg } : {}),
            state: reduced.state,
            revision: nextRevision,
            updated_at: now,
            expires_at: now + ROOM_TTL_MS
          }
        )
      ),
      notePresence(db, code, member, now)
    ]);
    if (Array.isArray(patched) && patched.length === 1) {
      wakeRoom(code, "revision");
      const updatedRoom = {
        ...room,
        host_id: reduced.hostId,
        title: reduced.title,
        config: reduced.config,
        package: reduced.pkg,
        state: reduced.state,
        revision: nextRevision,
        updated_at: now
      };
      return Response.json(sanitizeRoomForViewer(
        updatedRoom,
        members.map((m) => m.account_id === account ? { ...m, last_seen: now } : m),
        account,
        now
      ));
    }
  }
  return Response.json({ error: "Gleichzeitige Änderung am Tisch — bitte kurz erneut versuchen." }, { status: 409 });
}

async function leaveRoom(request, db, account, code, sameOrigin) {
  if (!sameOrigin(request)) return Response.json({ error: "Ungültiger Ursprung" }, { status: 403 });
  const loaded = await loadRoomAndMembers(db, code);
  if (!loaded || awaitingHost(loaded.room)) return Response.json({ left: true });
  const wasMember = loaded.members.some((m) => m.account_id === account);
  await db.table("lr_together_members", { room_code: "eq." + code, account_id: "eq." + account }, { method: "DELETE", prefer: "return=minimal" });
  const remaining = loaded.members.filter((m) => m.account_id !== account);
  // Nicht-Host verlässt den Tisch, während der aktuelle Host noch da ist: kein Handover nötig.
  if (loaded.room.host_id !== account && remaining.some((m) => m.account_id === loaded.room.host_id)) {
    let bumped = false;
    if (wasMember && loaded.room.config?.mode === PATH_MODE) {
      let currentRoom = loaded.room;
      for (let n = 0; n < 4; n++) {
        if (n > 0) {
          const fresh = await loadRoomAndMembers(db, code);
          if (!fresh || fresh.room.config?.mode !== PATH_MODE) break;
          currentRoom = fresh.room;
        }
        const rev = currentRoom.revision;
        const now = Date.now();
        const changed = await db.table("lr_together_rooms", ...projectedWrite(
          { code: "eq." + code, revision: "eq." + rev },
          "revision",
          "PATCH",
          { revision: rev + 1, updated_at: now }
        ));
        if (Array.isArray(changed) && changed.length === 1) { bumped = true; break; }
      }
    }
    if (bumped) wakeRoom(code, "revision");
    else if (wasMember) wakeRoom(code, "presence");
    return Response.json({ left: true });
  }
  let handedOver = false;
  for (let n = 0; n < 4; n++) {
    const fresh = await loadRoomAndMembers(db, code);
    if (!fresh || fresh.members.some((m) => m.account_id === fresh.room.host_id) || !fresh.members.length) break;
    const now = Date.now(), next = fresh.members.find((m) => now - Number(m.last_seen) < PRESENCE_STALE_MS) ?? fresh.members[0];
    const changed = await db.table("lr_together_rooms", ...projectedWrite(
      { code: "eq." + code, revision: "eq." + fresh.room.revision },
      "revision",
      "PATCH",
      { host_id: next.account_id, state: { ...fresh.room.state, hostClaimedAt: now }, revision: fresh.room.revision + 1, updated_at: now }
    ));
    if (Array.isArray(changed) && changed.length === 1) { handedOver = true; break; }
  }
  if (handedOver) wakeRoom(code, "revision");
  else if (wasMember) wakeRoom(code, "presence");
  return Response.json({ left: true });
}

const missingLeagueSchema = error => ["42P01", "42703", "PGRST204", "PGRST205"].includes(error?.code);

async function readOwnLeague(db, account) {
  const filter = { account_id: "eq." + account, limit: 1 };
  const columns = "account_id,display_name,opt_in,updated_at";
  try {
    return { row: (await db.table("lr_together_social", { ...filter, select: columns + ",feed_epoch" }))[0], ready: true };
  } catch (error) {
    if (!missingLeagueSchema(error)) throw error;
    return { row: (await db.table("lr_together_social", { ...filter, select: columns }))[0], ready: false };
  }
}

function participationConflict() {
  return Response.json({ error: "Deine Teilnahme wurde in einem anderen Fenster geändert. Bitte lade die Lernliga neu." }, { status: 409 });
}
const epochMatches = epoch => epoch == null ? "is.null" : "eq." + epoch;
const validExpectedEpoch = input => input && Object.hasOwn(input, "expectedEpoch") &&
  (input.expectedEpoch === null || (typeof input.expectedEpoch === "string" && UUID_RE.test(input.expectedEpoch)));

const LEAGUE_PROGRESS_SELECT = "dailyLog:snapshot->dailyLog,skills:snapshot->skills";

function socialSnapshotFromRow(row) {
  if (!row || typeof row !== "object") return null;
  if (row.snapshot && typeof row.snapshot === "object") return row.snapshot;
  const snapshot = {};
  if (row.dailyLog && typeof row.dailyLog === "object") snapshot.dailyLog = row.dailyLog;
  if (row.skills && typeof row.skills === "object") snapshot.skills = row.skills;
  return snapshot;
}

async function readOwnProgressForLeague(db, account, { fallbackEmpty = false } = {}) {
  const query = db.table("lr_progress", {
    select: LEAGUE_PROGRESS_SELECT,
    account_id: "eq." + account,
    limit: 1
  });
  const rows = fallbackEmpty ? await query.catch(() => []) : await query;
  return socialSnapshotFromRow(rows?.[0]);
}

// Der Einstieg braucht nur die eigene Entscheidung, keine Liste anderer Konten.
async function handleOwnLeagueDecision(request, db, account, readBody, sameOrigin, sessionMember = null) {
  const existing = async () => (await readOwnLeague(db, account)).row;
  const response = row => Response.json({
    decided: Boolean(row), optIn: row ? Boolean(row.opt_in) : false,
    ...(row && Object.hasOwn(row, "feed_epoch") ? { feedEpoch: row.feed_epoch } : {})
  }, { headers: { "Cache-Control": "private, no-store" } });
  if (request.method === "GET") return response(await existing());
  if (request.method !== "POST") return Response.json({ error: "Methode nicht unterstützt" }, { status: 405 });
  if (!sameOrigin(request)) return Response.json({ error: "Ungültiger Ursprung" }, { status: 403 });
  const input = await readJson(request, readBody, 4096);
  if (typeof input?.optIn !== "boolean") {
    return Response.json({ error: "Bitte triff eine ausdrückliche Auswahl." }, { status: 400 });
  }
  const current = await readOwnLeague(db, account);
  if (current.row) return response(current.row);
  if (input.optIn && !current.ready) {
    return Response.json({ error: "Die Lernliga wird gerade aktualisiert. Du kannst unabhängig davon weiterlernen." }, { status: 503 });
  }

  // Eine Entscheidung aus einem anderen Tab oder Gerät niemals überschreiben.
  const row = {
    account_id: account,
    display_name: await resolveMemberName(db, account, input.displayName, { preferRequested: true, sessionMember }),
    opt_in: input.optIn,
    helper_courses: [],
    updated_at: Date.now()
  };
  if (row.opt_in) {
    const snapshot = await readOwnProgressForLeague(db, account);
    const derived = deriveSocialStatsFromSnapshot(snapshot, row.updated_at);
    row.daily_summary = derived.dailySummary;
    row.mastered_skills = derived.masteredSkills;
  }
  await db.table("lr_together_social", { on_conflict: "account_id" }, {
    method: "POST", body: row, prefer: "resolution=ignore-duplicates,return=minimal"
  });
  const saved = await existing();
  if (!saved) return Response.json({ error: "Auswahl konnte nicht bestätigt werden." }, { status: 503 });
  return response(saved);
}

// Um den Avatar zu lesen, muss die Datenbank den ganzen Lernstand (bis zu 3 MB) auspacken.
// Darum nur Lernstände öffnen, die sich seit dem letzten Aufruf in dieser Instanz geändert haben.
// Dabei kommen auch die Punkte mit: Sonst stünde jede Person mit dem Stand da, den sie beim
// letzten eigenen Öffnen der Lernliga hatte.
const leagueCache = new Map();
async function leagueStandings(db, accounts, now) {
  const standings = new Map();
  if (!accounts.length) return standings;
  const read = (select, ids) => db.table("lr_progress", {
    select, account_id: "in.(" + ids.join(",") + ")", limit: 200
  }).catch(() => []);
  const current = await read("account_id,revision", accounts) ?? [];
  const today = berlinIso(now);
  const changed = current.filter((row) => {
    const known = leagueCache.get(row.account_id);
    return !Number.isInteger(row.revision) || known?.revision !== row.revision || known.today !== today;
  });
  if (changed.length) {
    if (leagueCache.size > 1000) leagueCache.clear();
    for (const row of await read("account_id,revision,avatar:snapshot->>avatar," + LEAGUE_PROGRESS_SELECT, changed.map((row) => row.account_id)) ?? []) {
      leagueCache.set(row.account_id, { revision: row.revision, today, avatar: cleanAvatar(row.avatar),
        ...deriveSocialStatsFromSnapshot(socialSnapshotFromRow(row), now) });
    }
  }
  for (const { account_id: id } of current) if (leagueCache.has(id)) standings.set(id, leagueCache.get(id));
  return standings;
}

async function handleSocial(request, db, account, readBody, sameOrigin, sessionMember = null) {
  if (request.method === "GET") {
    const [optedIn, selfState, feedState] = await Promise.all([
      db.table("lr_together_social", {
        select: "account_id,display_name,opt_in,daily_summary,mastered_skills,updated_at",
        opt_in: "eq.true",
        limit: 200
      }),
      readOwnLeague(db, account),
      db.table("lr_visible_together_feed", {
        select: "id,account_id,display_name,kind,course_id,text,cheers,created_at",
        order: "created_at.desc",
        limit: 30
      }).catch(error => {
        if (!missingLeagueSchema(error)) throw error;
        return null;
      })
    ]);
    const { row: self, ready } = selfState;
    const feedReady = ready && feedState !== null;
    const feedRows = feedReady ? feedState : [];
    const optedInIds = new Set(optedIn.map((p) => p.account_id));
    const now = Date.now();
    const standings = await leagueStandings(db, [...optedInIds], now);
    return Response.json({
      feedReady,
      self: self ? {
        optIn: Boolean(self.opt_in),
        feedEpoch: self.feed_epoch ?? null,
        displayName: self.display_name,
        updatedAt: Number(self.updated_at ?? 0)
      } : { optIn: false, displayName: "", updatedAt: 0 },
      members: optedIn.map((p) => {
        const standing = standings.get(p.account_id);
        return {
          accountId: p.account_id,
          isSelf: p.account_id === account,
          displayName: p.display_name,
          avatar: standing?.avatar ?? null,
          dailySummary: standing?.dailySummary ?? p.daily_summary ?? {},
          masteredSkills: Number(standing?.masteredSkills ?? p.mastered_skills ?? 0),
          updatedAt: Number(p.updated_at ?? 0)
        };
      }),
      feed: feedRows.filter((row) => optedInIds.has(row.account_id)).map((row) => {
        const cheers = Array.isArray(row.cheers) ? row.cheers : [];
        return {
          id: row.id,
          displayName: row.display_name,
          kind: row.kind,
          courseId: row.course_id,
          text: row.text,
          cheersCount: cheers.length,
          cheered: cheers.includes(account),
          createdAt: Number(row.created_at ?? 0)
        };
      }),
      now
    });
  }
  const progressOnly = request.method === "PATCH";
  if (!progressOnly && request.method !== "PUT") return Response.json({ error: "Methode nicht unterstützt" }, { status: 405 });
  if (!sameOrigin(request)) return Response.json({ error: "Ungültiger Ursprung" }, { status: 403 });
  const input = await readJson(request, readBody, 32_768);
  // Ein Abgleich aus einem älteren Tab darf eine inzwischen beendete Teilnahme nicht reaktivieren.
  if (progressOnly) {
    const now = Date.now();
    // Serverseitige Auswertung aus dem echten Lernstand in lr_progress (verhindert gefälschte Punkte)
    const snapshot = await readOwnProgressForLeague(db, account, { fallbackEmpty: true });
    const derived = deriveSocialStatsFromSnapshot(snapshot, now);
    const progress = {
      daily_summary: derived.dailySummary,
      mastered_skills: derived.masteredSkills,
      streak_days: 0,
      updated_at: now
    };
    const patched = await db.table(
      "lr_together_social",
      ...projectedWrite(
        { account_id: "eq." + account, opt_in: "eq.true" },
        "account_id",
        "PATCH",
        progress
      )
    );
    if (!Array.isArray(patched) || patched.length === 0) {
      return Response.json({ saved: false });
    }
    return Response.json({
      saved: true,
      dailySummary: derived.dailySummary,
      masteredSkills: derived.masteredSkills,
      updatedAt: now
    });
  }
  if (typeof input?.optIn !== "boolean") {
    return Response.json({ error: "Bitte triff eine ausdrückliche Auswahl." }, { status: 400 });
  }
  if (!validExpectedEpoch(input)) return participationConflict(); // Older tabs cannot republish.
  const optIn = input.optIn;
  const now = Date.now();
  const [current, snapshot] = await Promise.all([
    readOwnLeague(db, account),
    optIn ? readOwnProgressForLeague(db, account, { fallbackEmpty: true }) : Promise.resolve(null)
  ]);
  if (!current.ready && optIn) {
    return Response.json({ error: "Die Lernliga wird gerade aktualisiert. Deine Teilnahme wurde nicht verändert." }, { status: 503 });
  }
  if ((current.row?.feed_epoch ?? null) !== input.expectedEpoch) return participationConflict();
  // Serverseitige Auswertung aus dem echten Lernstand in lr_progress (verhindert gefälschte Punkte)
  let progress = { daily_summary: {}, mastered_skills: 0, streak_days: 0, updated_at: now }; // streak_days: alte Serie, wird nur noch geleert
  if (optIn) {
    const derived = deriveSocialStatsFromSnapshot(snapshot, now);
    progress = {
      daily_summary: derived.dailySummary,
      mastered_skills: derived.masteredSkills,
      streak_days: 0,
      updated_at: now
    };
  }
  const displayName = await resolveMemberName(db, account, input?.displayName, { preferRequested: true, sessionMember });
  const data = { account_id: account, display_name: displayName, opt_in: optIn, helper_courses: [], ...progress };
  // Fällt das Schema aus, bleibt der Austritt möglich; es gibt aber keinen
  // Rückfall auf ungeschützte Veröffentlichungen oder ein unbedingtes JOIN.
  const saved = current.row
    ? await db.table("lr_together_social", {
      account_id: "eq." + account, ...(current.ready ? { feed_epoch: epochMatches(input.expectedEpoch) } : {})
    }, { method: "PATCH", body: data, prefer: "return=representation" })
    : await db.table("lr_together_social", { on_conflict: "account_id" }, {
      method: "POST", body: data, prefer: "resolution=ignore-duplicates,return=representation"
    });
  if (!saved?.length) return participationConflict();
  return Response.json({ saved: true, optIn, displayName, updatedAt: progress.updated_at, feedEpoch: saved[0].feed_epoch ?? null });
}

async function handleFeed(request, db, account, readBody, sameOrigin) {
  if (request.method !== "POST") return Response.json({ error: "Methode nicht unterstützt" }, { status: 405 });
  if (!sameOrigin(request)) return Response.json({ error: "Ungültiger Ursprung" }, { status: 403 });
  const input = await readJson(request, readBody, 8192);
  if (input?.action === "cheer") {
    const id = String(input?.id ?? "");
    if (!UUID_RE.test(id)) return Response.json({ error: "Ungültiger Eintrag." }, { status: 400 });
    // Bedingtes Schreiben: nur wenn die Jubel-Liste seit dem Lesen unverändert ist (sonst neu versuchen).
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const rows = await db.table("lr_visible_together_feed", { select: "id,cheers", id: "eq." + id, limit: 1 }).catch(error => {
        if (!missingLeagueSchema(error)) throw error;
        return [];
      });
      if (!rows.length) return Response.json({ error: "Eintrag nicht gefunden." }, { status: 404 });
      const current = Array.isArray(rows[0].cheers) ? rows[0].cheers : [];
      const next = current.includes(account) ? current.filter((x) => x !== account) : [...new Set([...current, account])].slice(-50);
      const patched = await db.table("lr_together_feed", ...projectedWrite(
        { id: "eq." + id, cheers: "eq." + JSON.stringify(current) },
        "id",
        "PATCH",
        { cheers: next }
      ));
      if (Array.isArray(patched) && patched.length === 1) {
        return Response.json({ id, cheered: next.includes(account), cheersCount: next.length });
      }
    }
    return Response.json({ error: "Gleichzeitige Änderung — bitte erneut tippen." }, { status: 409 });
  }
  if (!validExpectedEpoch(input)) return Response.json({ skipped: true });
  const { row: profile, ready } = await readOwnLeague(db, account);
  if (!ready || !profile?.opt_in || profile.feed_epoch !== input.expectedEpoch) return Response.json({ skipped: true });
  const valid = validateFeedEvent(input);
  if (!valid) return Response.json({ error: "Ungültige Aktivität." }, { status: 400 });

  // Einfacher Cooldown gegen Doppel-Posts / Spam
  const now = Date.now();
  const recent = await db.table("lr_together_feed", {
    select: "id", account_id: "eq." + account,
    feed_epoch: profile.feed_epoch ? "eq." + profile.feed_epoch : "is.null", created_at: "gt." + (now - FEED_COOLDOWN_MS), limit: 1
  });
  if (recent.length) return Response.json({ skipped: true });

  const id = randomUUID();
  await db.table("lr_together_feed", {}, {
    method: "POST",
    body: { id, account_id: account, display_name: profile.display_name, ...valid, feed_epoch: profile.feed_epoch ?? null, cheers: [], created_at: now },
    prefer: "return=minimal"
  });
  return Response.json({ id, saved: true }, { status: 201 });
}

// Long polling: Eine erfolgreiche Aktion weckt die wartenden Geräte auf derselben
// Instanz. Für andere Instanzen teilen alle Wartenden je Raum eine schmale Abfrage.
// Hier fließen nur Änderungssignale. Jede Antwort braucht eine frische Mitgliedsprüfung.
const roomWaiters = new Map();
const WAIT_STEPS = [400, 800, 1500];
function wakeRoom(code, kind = "revision") {
  roomWaiters.get(code)?.finish(kind);
}

function waitForRevision(db, code, revision, signal = null) {
  if (signal?.aborted) return Promise.resolve(false);
  let entry = roomWaiters.get(code);
  if (entry && entry.revision !== revision) {
    entry.finish("revision");
    entry = null;
  }
  if (!entry) {
    const waiters = new Set();
    let timer = null;
    let step = 0;
    let closed = false;
    const finish = (reason = "revision") => {
      if (closed) return;
      closed = true;
      clearTimeout(deadline);
      clearTimeout(timer);
      if (roomWaiters.get(code) === entry) roomWaiters.delete(code);
      for (const waiter of waiters) waiter.done(reason);
      waiters.clear();
    };
    const deadline = setTimeout(() => finish(false), 5000);
    const check = async () => {
      try {
        const [row] = await db.table("lr_together_rooms", { select: "revision", code: "eq." + code, limit: 1 });
        if (closed) return;
        if (row?.revision !== revision) return finish("revision");
        step += 1;
        if (roomWaiters.get(code) === entry && !closed) {
          timer = setTimeout(check, WAIT_STEPS[Math.min(step, WAIT_STEPS.length - 1)]);
        }
      } catch {
        finish("revision");
      }
    };
    entry = { revision, waiters, finish };
    roomWaiters.set(code, entry);
    timer = setTimeout(check, WAIT_STEPS[0]);
  }
  return new Promise((resolve) => {
    const waiter = {
      done(reason) {
        if (signal) signal.removeEventListener("abort", onAbort);
        resolve(reason);
      }
    };
    const onAbort = () => {
      entry.waiters.delete(waiter);
      if (entry.waiters.size === 0) entry.finish(false);
      resolve(false);
    };
    entry.waiters.add(waiter);
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function handleTogether(request, path, db, account, readBody, sameOrigin, sessionMember = null) {
  if (!account) return Response.json({ error: "Anmeldung erforderlich" }, { status: 401 });
  try {
    // Pre-receipt clients grade a GET again on every reload. Do not feed stale
    // tabs raw evidence; a normal reload upgrades them. Not an auth control.
    if ((path === "/api/together/rooms" || path.startsWith("/api/together/rooms/")) &&
        request.headers?.["x-lernraum-room"] !== "2") {
      return Response.json({error:"Die Gruppenbewertung wurde aktualisiert. Bitte lade den Lernraum neu."},{status:426});
    }
    if (path === "/api/together/rooms" && request.method === "POST") {
      return await createRoom(request, db, account, readBody, sameOrigin, sessionMember);
    }
    const roomMatch = /^\/api\/together\/rooms\/([A-Za-z0-9]{6})(?:\/(join|action|leave))?$/.exec(path);
    if (roomMatch) {
      const code = validRoomCode(roomMatch[1]);
      if (!code) return Response.json({ error: "Ungültiger Raumcode." }, { status: 400 });
      const sub = roomMatch[2];
      if (!sub && request.method === "GET") {
        const n=Number(request.headers?.["x-lernraum-room-revision"]);
        let now=Date.now();
        let loaded=await loadRoomAndMembers(db,code,Number.isSafeInteger(n) && n>0 ? n : 0,{account,now});
        if (loaded?.unchanged && request.headers["x-lernraum-wait"] === "1" &&
            !awaitingHost(loaded.room) && loaded.members.some(m => m.account_id === account)) {
          const wakeKind = await waitForRevision(db, code, n, request.signal);
          now = Date.now();
          if (wakeKind) {
            loaded = await loadRoomAndMembers(db, code, wakeKind === "presence" ? n : 0, { account, now });
            if (loaded) loaded.unchanged = loaded.room.revision === n;
          }
        }
        if (!loaded || awaitingHost(loaded.room)) return Response.json({ error:"Dieser Raum existiert nicht mehr oder ist abgelaufen." },{status:404});
        const self=loaded.members.find(m=>m.account_id===account);
        if (!self) return Response.json({code:loaded.room.code,title:loaded.room.title,memberCount:loaded.members.length,isMember:false});
        if (!loaded.presenceNoted) {
          const presencePromise = notePresence(db, code, self, now);
          const waitUntil = loaded.unchanged
            ? globalThis[Symbol.for("@vercel/request-context")]?.get?.()?.waitUntil
            : null;
          if (typeof waitUntil === "function") waitUntil(presencePromise);
          else await presencePromise;
        }
        self.last_seen=now;
        if (loaded.unchanged) return Response.json({code,revision:n,viewerId:account,now,unchanged:true,
          hostCanBeTaken:canTakeHost(loaded.room,loaded.members,account,now),
          members:loaded.members.map(m=>({accountId:m.account_id,displayName:m.display_name,joinedAt:Number(m.joined_at),online:now-Number(m.last_seen)<PRESENCE_STALE_MS}))});
        return Response.json(sanitizeRoomForViewer(loaded.room, loaded.members, account, now));
      }
      if (sub === "join" && request.method === "POST") {
        return await joinRoom(request, db, account, code, readBody, sameOrigin, sessionMember);
      }
      if (sub === "action" && request.method === "POST") return await applyRoomAction(request, db, account, code, readBody, sameOrigin);
      if (sub === "leave" && request.method === "POST") {
        return await leaveRoom(request, db, account, code, sameOrigin);
      }
      return Response.json({ error: "Methode nicht unterstützt" }, { status: 405 });
    }
    if (path === "/api/together/social/entscheidung") return await handleOwnLeagueDecision(request, db, account, readBody, sameOrigin, sessionMember);
    if (path === "/api/together/social") return await handleSocial(request, db, account, readBody, sameOrigin, sessionMember);
    if (path === "/api/together/feed") return await handleFeed(request, db, account, readBody, sameOrigin);
    return Response.json({ error: "Nicht gefunden" }, { status: 404 });
  } catch (error) {
    if (error.requestError) return Response.json({ error: "Anfrage ungültig" }, { status: error.requestError });
    if (error.status === 404 || error.code === "42P01" || error.code === "PGRST205") {
      return Response.json({ error: "Gemeinsam-Tabellen sind in Supabase noch nicht eingerichtet (vercel/together.sql)." }, { status: 503 });
    }
    throw error;
  }
}
