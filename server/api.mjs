import { isDeepStrictEqual } from "node:util";
import { handleTogether } from "./together.mjs";
import { projectedWrite } from "./supabase.mjs";
import { preserveLessonRecalls } from "../app/core/lesson-recall-history.js";
import { losesFlashcardHistory, preserveFlashcardReceipts } from "../app/core/flashcard-history.js";

async function readBody(request, limit) {
  if (Number(request.headers["content-length"]) > limit) throw Object.assign(new Error(), { requestError: 413 });
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > limit) throw Object.assign(new Error(), { requestError: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}


function validSnapshot(state) {
  return state && typeof state === "object" && !Array.isArray(state) && Number.isSafeInteger(state.schemaVersion) &&
    state.records && typeof state.records === "object" && !Array.isArray(state.records);
}

const writerStamp = "_lrProgressWriter";
const progressBaseSelect = "revision,snapshot->_lrProgressWriter,snapshot->guidedEpoch,snapshot->runs,snapshot->flashcards,snapshot->basicsDone";
function priorFromRow(existing, includeGuided) {
  if (!existing) return null;
  if (existing.snapshot && typeof existing.snapshot === "object") return existing.snapshot;
  const prior = {};
  if (existing[writerStamp] != null) prior[writerStamp] = existing[writerStamp];
  if (existing.guidedEpoch != null) prior.guidedEpoch = existing.guidedEpoch;
  if (existing.runs != null) prior.runs = existing.runs;
  if (existing.flashcards != null) prior.flashcards = existing.flashcards;
  if (existing.basicsDone != null) prior.basicsDone = existing.basicsDone;
  if (includeGuided && existing.guided != null) prior.guided = existing.guided;
  return prior;
}
function publicProgressSnapshot(raw) {
  if (!raw) return null;
  const snapshot = {...raw};
  delete snapshot[writerStamp];
  // Browser-private resume metadata is never part of shared account data,
  // even when an older client submits unknown keys unchanged.
  for (const key of Object.keys(snapshot)) if (key.startsWith("_device")) delete snapshot[key];
  return snapshot;
}
// Old accounts should be able to keep syncing until they actually need the
// new contract. Include untagged preview data and learnings #35 could drop.
function needsCurrentWriter(prior, next) {
  if (!prior) return false;
  const g=prior.guided ?? {};
  if (prior[writerStamp]>=2 || prior.guidedEpoch>0 || Object.keys(g.comparisonChecks ?? {}).length) return true;
  if (Object.values(g.sessions ?? {}).some(run=>Array.isArray(run?.steps) && run.steps.some(s=>s?.coach || s?.sourceCoach || s?.examFormat))) return true;
  return Object.entries(g.reviews ?? {}).some(([id,r])=>{
    if (r?.refreshAt || r?.reviewPassedAt) return true;
    const incoming=next.guided?.reviews?.[id]?.retrievals;
    return Array.isArray(r?.retrievals) && r.retrievals.some(e=>!Array.isArray(incoming) ||
      !incoming.some(n=>n?.at===e?.at && n?.variant===e?.variant));
  });
}
export async function progress(request, db, account, sameOrigin) {
  if (!account) return Response.json({ error: "Anmeldung erforderlich" }, { status: 401 });
  const filter = { account_id: "eq." + account };
  if (request.method === "GET") {
    // Kennt der Browser diese Fassung schon, genügt die Nummer. Den ganzen Lernstand gibt es nur, wenn er neuer ist.
    const since = Number(new URL(request.url, "http://lernraum").searchParams.get("since") ?? NaN);
    if (Number.isSafeInteger(since) && since > 0) {
      const [head] = await db.table("lr_progress", { ...filter, select: "revision,updated_at" });
      if (head?.revision === since) return Response.json({ account, revision: since, unchanged: true, updatedAt: head.updated_at ?? null });
    }
    const [row] = await db.table("lr_progress", { ...filter, select: "revision,snapshot,updated_at" });
    const state=publicProgressSnapshot(row?.snapshot);
    return Response.json({ account, revision: row?.revision ?? 0, state, updatedAt: row?.updated_at ?? null });
  }
  if (request.method !== "PUT") return new Response(null, { status: 405 });
  if (!sameOrigin(request) || !["1","2","3","4"].includes(request.headers["x-lernraum-sync"]) ||
      request.headers["content-type"]?.split(";")[0] !== "application/json") {
    return Response.json({ error: "Ungültiger Ursprung" }, { status: 403 });
  }
  let input;
  try {
    input = JSON.parse(await readBody(request, 3_000_000));
  } catch (error) {
    if (error.requestError) throw error;
    return Response.json({ error: "Ungültiger Lernstand" }, { status: 400 });
  }
  const { revision, state } = input ?? {};
  if (!Number.isSafeInteger(revision) || revision < 0 || !validSnapshot(state)) return Response.json({ error: "Ungültiger Lernstand" }, { status: 400 });
  if (input.account !== account) return Response.json({ error: "Konto hat sich geändert" }, { status: 409 });
  const writerVersion=Number(request.headers["x-lernraum-sync"]);
  let prior;
  if (revision>0) {
    // Older, still-open builds can truncate exam history even with the current
    // CAS revision and sync protocol 2. Compare under CAS, never rewrite records.
    const includeGuided = writerVersion < 2;
    const select = includeGuided ? progressBaseSelect + ",snapshot->guided" : progressBaseSelect;
    const [existing]=await db.table("lr_progress",{...filter,select});
    if (existing?.revision!==revision) return Response.json({error:"Der Kontostand ist neuer"},{status:409});
    prior=priorFromRow(existing,includeGuided);
    if ((prior?.[writerStamp]>=3 && writerVersion<prior[writerStamp]) || (writerVersion<2 && needsCurrentWriter(prior,state))) return Response.json({
      error:"Bitte lade den Lernraum neu. Änderungen bleiben bis dahin auf diesem Gerät."
    },{status:426});
    const epoch=s=>Number.isSafeInteger(s?.guidedEpoch) && s.guidedEpoch>0 ? s.guidedEpoch : 0;
    if (epoch(state)<=epoch(prior)) {
      const ids=new Set((Array.isArray(state.runs)?state.runs:[]).map(run=>run?.id));
      if ((epoch(state)<epoch(prior) && (ids.size || prior?.runs?.length)) ||
          (Array.isArray(prior?.runs) && prior.runs.some(run=>run?.id && !ids.has(run.id)))) {
        return Response.json({error:"Im Konto liegen weitere Klausurversuche. Bitte führe die Lernstände zusammen."},{status:409});
      }
    }
    if (losesFlashcardHistory(state,prior)) return Response.json({
      error:"Bitte lade den Lernraum neu. Änderungen bleiben bis dahin auf diesem Gerät."
    },{status:426});
  }
  const snapshot=publicProgressSnapshot(state);
  const basics=preserveLessonRecalls(snapshot,prior);
  if (basics) snapshot.basicsDone=basics;
  if (state.flashcards && typeof state.flashcards==="object" && !Array.isArray(state.flashcards)) {
    snapshot.flashcards=preserveFlashcardReceipts(state,prior);
  }
  // Hat der Server nichts ergänzt, kennt der Browser den Kontostand und muss ihn nicht zurücklesen.
  const exact = isDeepStrictEqual(snapshot, publicProgressSnapshot(state));
  if (writerVersion>=2) snapshot[writerStamp]=writerVersion;
  const row = { revision: revision + 1, snapshot, updated_at: Date.now() };
  const rows = revision === 0
    ? await db.table("lr_progress", ...projectedWrite({ on_conflict: "account_id" }, "revision", "POST",
      { ...row, account_id: account }, "resolution=ignore-duplicates,return=representation"))
    : await db.table("lr_progress", ...projectedWrite({ ...filter, revision: "eq." + revision }, "revision", "PATCH", row));
  if (rows.length !== 1) return Response.json({ error: "Der Kontostand ist neuer" }, { status: 409 });
  return Response.json({ revision: row.revision, updatedAt: row.updated_at, exact });
}


// Node IncomingMessage in, Web Response out. Authentication belongs to the host.
export function createApi({origin, db, authenticate}) {
  const base = new URL(origin);
  if (base.origin !== origin || base.protocol !== "https:" || !db || typeof authenticate !== "function")
    throw Error("Expected HTTPS origin, database and session resolver");
  const sameOrigin = req => req.headers.origin === origin;
  return async function api(req) {
    try {
      if (req.headers.host !== base.host || (req.method !== "GET" && !sameOrigin(req)))
        return new Response(null,{status:403});
      const member = await authenticate(req);
      if (!member?.active || !member.account_id) return new Response(null,{status:401});
      const path = new URL(req.url,origin).pathname;
      const response = path === "/api/progress"
        ? await progress(req,db,member.account_id,sameOrigin)
        : await handleTogether(req,path,db,member.account_id,readBody,sameOrigin,member);
      if (!response) return new Response(null,{status:404});
      response.headers.set("Cache-Control","private, no-store");
      return response;
    } catch(error) {
      return new Response(null,{status:[400,403,413].includes(error.requestError)?error.requestError:503});
    }
  };
}
