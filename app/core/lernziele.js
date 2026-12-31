// Kleine fachunabhängige Lernziel-Engine. Der Katalog wird von der Ansicht übergeben.
// Gespeichert werden Meilensteine, keine Eingaben, Texte, Klicklisten oder FSRS-Daten.
import { safeTime as time, span, inWindow } from "./lernziel-zeiten.js";

import { isRoundingOf } from "./numeric-answer.js";
import { goalReapplication } from "../content/catalog.js";

export const DAY = 86_400_000;

const own = (map, key) => map != null && Object.hasOwn(map, key);
const object = value => Boolean(value && typeof value === "object" && !Array.isArray(value));
const goodKey = key => typeof key === "string" && /^[a-z0-9][a-z0-9_-]{0,95}$/i.test(key) &&
  !["__proto__", "constructor", "prototype"].includes(key);
const sharedKeys = (a,b) => [...new Set([a,b].flatMap(x => object(x) ? Object.keys(x) : []))].filter(goodKey).sort();
function mergeRow(a,b) {
  const rows = [a,b].filter(object);
  const marks = {...span(rows,"helped"), ...span(rows,"missed"), ...span(rows,"solved")};
  if (!(marks.helped || marks.missed || marks.solved)) return null;
  const details = rows.filter(r => time(r.updated)).map(r => ({
    updated:r.updated, kind:goodKey(r.kind) ? r.kind : "", chosen:r.chosen === true
  })).sort((x,y) => y.updated-x.updated || (x.kind < y.kind ? -1 : x.kind > y.kind ? 1 : 0) || Number(y.chosen)-Number(x.chosen));
  return {...marks, ...(details[0] || {updated:0,kind:"",chosen:false})};
}
function mergeCases(a,b) {
  const out = {};
  for (const id of sharedKeys(a,b)) {
    const row = mergeRow(a?.[id],b?.[id]);
    if (row) out[id] = row;
    if (Object.keys(out).length >= 32) break;
  }
  return out;
}

export function goalProgressOf(state) {

  return mergeGoalProgress(state?.learningGoals, null);
}
export function mergeGoalProgress(a,b) {
  const out = {};
  for (const id of sharedKeys(a,b)) {
    const cases = mergeCases(a?.[id],b?.[id]);
    if (Object.keys(cases).length) out[id] = cases;
    if (Object.keys(out).length >= 128) break;
  }
  return out;
}

const fieldsOf = task => Array.isArray(task.fields) ? task.fields : [];
const productive = task => task.productive !== false && (fieldsOf(task).length > 0 || Number.isFinite(task.expected));
const assisted = (r, at, from=0) => ["helped","missed"].some(k => inWindow(r,k,from,at));
const evidenceFor = (task, i, at, helped) => ({id:task.id, helped, at, transfer:i>=2,
  productive:productive(task), independent:productive(task) && !helped});

// Two cases today; transfer from the second case +24h, a fresh reserve case
// +24h after an assisted or recognition-only transfer, when one is available.
export function goalState(state, goal, now=Date.now()) {
  const evidence = [];
  let dueAt = null;
  if (!goodKey(goal?.id) || !Array.isArray(goal.cases) || !goal.cases.length) {
    return {status:"unavailable", task:null, record:{}, dueAt:null, evidence};
  }
  const rows = state?.learningGoals?.[goal.id];
  for (const [i,task] of goal.cases.entries()) {
    if (dueAt && now < dueAt) return {status:"waiting", task:null, dueAt, evidence};
    const row = own(rows,task.id) ? mergeRow(rows[task.id]) : null;
    const at = inWindow(row,"solved",dueAt || 0,now);
    if (!at) {
      // An obsolete completion cannot count, but an observed hint or error
      // must not be forgotten when devices disagree about the start time.
      const record = {};
      if (row) {
        for (const k of ["helped","missed"]) {
          const observed = inWindow(row,k,dueAt || 0,now);
          if (observed) record[k] = observed;
        }
        if ((record.helped || record.missed) && row.updated >= (dueAt || 0) && row.updated <= now) {
          record.updated = row.updated;
          record.kind = own(task.help,row.kind) ? row.kind : "";
          record.chosen = row.chosen;
        }
      }
      return {status:i>=2 ? "due" : i || record.helped || record.missed ? "active" : "new", task, record, dueAt, evidence};
    }
    const e = evidenceFor(task,i,at,assisted(row,at,dueAt || 0));
    evidence.push(e);
    if (e.transfer && e.independent) break;
    dueAt = i === 0 ? at : at + DAY;
  }
  return {status:"finished", task:null, dueAt:null, evidence};
}

export function delayedGoalPractice(state, goal, progress, now=Date.now()) {
  const target = goalReapplication[goal?.id];
  const last = progress?.evidence?.at(-1);
  if (!target || progress.status !== "finished" || !last || progress.evidence.some(e=>e.transfer && e.independent)) return null;
  const [base,title] = target;
  const itemId = base.split("/")[1];
  const lastSeed = state.generatorHistory?.[itemId]?.lastSeed;
  const href = base.startsWith("generator/") ? base+"/"+(100 + (Math.abs(Number(lastSeed)||0)+137)%8900) : base;
  const dueAt = last.at + 3*DAY;
  const observed = Math.max(state.guided?.observations?.[itemId]?.at || 0, state.records?.[itemId]?.lastAttempt || 0);
  if (observed >= dueAt && observed <= now) return {href,title,itemId,dueAt,due:false,attemptedAt:observed};
  return {href,title,itemId,dueAt,due:now>=dueAt};
}

export function goalRecommendation(state, goal, now=Date.now()) {
  const progress = goalState(state,goal,now);
  const {status,task,dueAt,evidence} = progress;
  const followup = delayedGoalPractice(state,goal,progress,now);
  if (followup?.due) return {status:"due",href:followup.href,followupHref:followup.href,title:followup.title,
    actionLabel:"Ohne Vorlage weiterüben",minutes:8,dueAt:followup.dueAt,
    reason:"Deine Lernzielfälle sind bearbeitet. Wende die Methode nach einer Pause noch einmal an. Das ist Übung, kein neuer Transfernachweis."};
  const reason = {
    new:"Ein erster Fall zum Einstieg.", active:evidence.length ? "Probiere den nächsten Fall ohne die erste Vorlage." : "Setze deinen angefangenen Fall fort.",
    due:"Seit dem letzten Fall ist mindestens ein Tag vergangen. Probiere einen neuen ohne Vorlage.",
    waiting:"Der nächste Fall öffnet mit zeitlichem Abstand.", finished:"Sieh nach, was du selbstständig gelöst hast und wo du Hilfe genutzt hast.",
    unavailable:"Für dieses Lernziel sind noch keine Fälle verfügbar."
  }[status];
  return {status, href:"lernziel/"+encodeURIComponent(goal?.id || "")+"/heute", title:task?.title || goal?.title || "Lernziel", reason, dueAt,
    minutes:task?.minutes || (evidence.length ? 5 : 8)};
}

export const goalAmountMatches = (value,expected,tolerance) => Number.isFinite(expected) && Number.isFinite(value) &&
  Math.abs(value-expected) <= (Number.isFinite(tolerance) && tolerance >= 0 ? tolerance : 0.01) + Number.EPSILON * Math.max(1,Math.abs(expected))*4;
const matches = (value,expected,tolerance) => goalAmountMatches(value,expected,tolerance) || isRoundingOf(value,expected);
function validChoice(options, value) { return !options?.length || options.some(([key]) => key === value); }
function numberHint(field,value) {
  return (field.errors || []).find(([n]) => goalAmountMatches(value,n,field.tolerance))?.[1] || "";
}
function grade(task,action) {
  const fields = fieldsOf(task);
  if (!validChoice(task.choices,action.pick) || !validChoice(task.methods,action.method)) return null;
  let wrong = false, hint = "";
  if (fields.length) {
    for (const f of fields) {
      if (!own(action.values,f.key) || !Number.isFinite(action.values[f.key]) || !Number.isFinite(f.expected)) return null;
      if (!matches(action.values[f.key],f.expected,f.tolerance)) {
        wrong = true;
        hint ||= numberHint(f,action.values[f.key]);
      }
    }
  } else if (Number.isFinite(task.expected)) {
    if (!Number.isFinite(action.amount)) return null;
    wrong = !matches(action.amount,task.expected,task.tolerance);
    if (wrong) hint = numberHint(task,action.amount);
  } else if (!task.choices?.length && !task.methods?.length) return null;
  const methodOk = !task.methods?.length || task.method === action.method;
  const pickOk = !task.choices?.length || task.answer === action.pick;
  const kind = !methodOk ? "verfahren" : wrong ? hint : !pickOk ? "entscheidung" : "";
  return {correct:methodOk && !wrong && pickOk, kind:own(task.help,kind) ? kind : ""};
}

export function actOnGoal(state, goal, action, now=Date.now()) {
  if (!time(now) || !object(state)) return null;
  const {task,record:r} = goalState(state,goal,now);
  if (!task || task.id !== action?.id || !goodKey(task.id)) return null;
  const row = {...r, updated:now};
  if (action.type === "hint") {
    if (!own(task.help,action.kind) || !goodKey(action.kind)) return null;
    Object.assign(row, {helped:r.helped || now, kind:action.kind, chosen:true});
  } else if (action.type === "answer") {
    const result = grade(task,action);
    if (!result) return null;
    if (action.consulted === true && task === goal.cases[0]) row.helped ||= now;
    if (result.correct) row.solved = now;
    else Object.assign(row,{missed:r.missed || now, kind:result.kind, chosen:false});
  } else return null;
  const all = mergeGoalProgress(state.learningGoals);
  all[goal.id] = {...all[goal.id], [task.id]:mergeRow(row)};
  state.learningGoals = all;
  const helped = assisted(row,now);
  return {solved:!!row.solved, helped, kind:row.kind || "", independent:!!row.solved && productive(task) && !helped};
}
