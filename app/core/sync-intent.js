// Merge user intent against the last state this browser actually acknowledged.
// Timestamps from different laptops cannot tell an edit from an unchanged copy.

import { examEpoch } from "./exam-history.js";
import { contentMark, snapshotOpenWork } from "./open-work.js";

const lists = ["bookmarks", "notes", "own"];
const forbidden = new Set(["__proto__", "prototype", "constructor"]);
const object = value => value && typeof value === "object" && !Array.isArray(value) ? value : {};
const field = (value, key) => Object.hasOwn(value, key) ? value[key] : undefined;
const listMap = value => new Map((Array.isArray(value) ? value : [])
  .filter(e => typeof e?.id === "string" && !forbidden.has(e.id)).map(e => [e.id, e]));
const signature = value => (value === undefined ? undefined : JSON.stringify(value, (_key, v) =>
  v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v));
const same = (a,b) => signature(a) === signature(b);
const focus = state => ({selected: state?.focusSelected === true, ids: Array.isArray(state?.focusCourses)
  ? [...new Set(state.focusCourses)].sort() : null});
const examMap = state => object(state?.examDates);
const listRevision = item => item ? Number(item.updatedAt ?? item.addedAt ?? item.createdAt ?? 0) : undefined;

// A legacy note or exercise often has no timestamp at all. Track content,
// not wall-clock order, and avoid storing a second copy of the user's text.
function itemMark(item) {
  if (item) return contentMark(item);
}

export function snapshotSyncIntent(state) {
  return {
    work: snapshotOpenWork(state),
    focus: focus(state),
    avatar: state?.avatar ?? null,
    exams: structuredClone(examMap(state)),
    lists: Object.fromEntries(lists.map(name => [name, Object.fromEntries(
      [...listMap(state?.[name])].map(([id,item]) => [id, itemMark(item)]))]))
  };
}

export function mergeSyncIntent(local, remote, base, prefer = null) {
  const le = examEpoch(local), re = examEpoch(remote);
  if (le !== re) {
    const source = le > re ? local : remote;
    const chosenFocus = focus(source);
    const values = {
      focusSelected: chosenFocus.selected,
      focusCourses: chosenFocus.ids,
      examDates: Object.fromEntries(Object.entries(examMap(source))
        .filter(([id]) => !forbidden.has(id))
        .map(([id, val]) => [id, structuredClone(val)])),
      bookmarks: [...listMap(source?.bookmarks).values()].map(item => structuredClone(item))
        .sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0)),
      notes: [...listMap(source?.notes).values()].map(item => structuredClone(item)),
      own: [...listMap(source?.own).values()].map(item => structuredClone(item)),
      generatorHistory: Object.fromEntries(Object.entries(object(source?.generatorHistory))
        .filter(([id]) => !forbidden.has(id))
        .map(([id, val]) => [id, structuredClone(val)]))
    };
    return { values, conflicts: [] };
  }
  const values = {};
  const conflicts = new Set();
  const threeWay = (a,b,old,key,isEqual = same) => {
    if (isEqual(a,b)) return b;
    if (isEqual(a,old)) return b;
    if (isEqual(b,old)) return a;
    conflicts.add(key);
    return prefer === "local" ? a : b;
  };
  if (base) {
    const chosen = threeWay(focus(local), focus(remote), base.focus, "Lernfokus");
    values.focusSelected = chosen.selected;
    values.focusCourses = chosen.ids;
    const a=examMap(local), b=examMap(remote), old=object(base.exams);
    values.examDates=Object.fromEntries([...new Set([...Object.keys(a),...Object.keys(b),...Object.keys(old)])]
      .filter(id=>!forbidden.has(id)).flatMap(id=>{
        const chosen=threeWay(field(a,id), field(b,id), field(old,id), "Prüfungstermine");
        return chosen === undefined ? [] : [[id, structuredClone(chosen)]];
      }));
    for (const name of lists) {
      const a=listMap(local?.[name]), b=listMap(remote?.[name]), old=object(base.lists?.[name]);
      values[name]=[...new Set([...b.keys(),...a.keys()])].flatMap(id=>{
        const left=a.get(id), right=b.get(id);
        const baseHad=Object.hasOwn(old,id);
        if (!left || !right) {
          const present=left??right;
          // With a common baseline, an absence is a real removal only if the
          // ID was previously present. An independent edit is a conflict.
          if (!baseHad) return present ? [structuredClone(present)] : [];
          if (!present || itemMark(present)===old[id]) return [];
          conflicts.add(name === "bookmarks" ? "Lesezeichen" : name === "notes" ? "Notizen" : "Eigene Aufgaben");
          const chosen = prefer === "local" ? left : right;
          return chosen ? [structuredClone(chosen)] : [];
        }
        if (same(left,right)) return [structuredClone(right)];
        if (baseHad) {
          const aOld=itemMark(left)===old[id], bOld=itemMark(right)===old[id];
          if (aOld!==bOld) return [structuredClone(aOld ? right : left)];
          if (name!=="bookmarks" && !aOld && !bOld) {
            conflicts.add(name === "notes" ? "Notizen" : "Eigene Aufgaben");
            return [structuredClone(prefer === "local" ? left : right)];
          }
        }
        return [structuredClone(listRevision(left)>=listRevision(right)?left:right)];
      });
      if (name === "bookmarks") values[name].sort((a,b)=>(b.addedAt??0)-(a.addedAt??0));
    }
  }
  // Existing histories are cumulative, not append-only events. Do not invent
  // a sum for a shared generator, but do preserve independent generator IDs.
  const a=object(local?.generatorHistory), b=object(remote?.generatorHistory);
  values.generatorHistory=Object.fromEntries([...new Set([...Object.keys(b),...Object.keys(a)])]
    .filter(id=>!forbidden.has(id)).map(id=>{
      const left=field(a,id),right=field(b,id);
      if (!left || !right) return [id,structuredClone(left??right)];
      const l=Number(left.attempts??0),r=Number(right.attempts??0);
      return [id,{...(l>r?left:right),attempts:Math.max(l,r),
        solvedByLevel:[0,1,2,3].map(i=>Math.max(Number(left.solvedByLevel?.[i]??0),Number(right.solvedByLevel?.[i]??0)))}];
    }));
  return {values, conflicts:[...conflicts]};
}
