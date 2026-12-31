// Freitext-Entwürfe sind keine Kompetenzbelege. Der Austausch übernimmt ganze
// Versuche, niemals Ticket und Korrektur aus unterschiedlichen Antworten.
const dict = x => x && typeof x === "object" && !Array.isArray(x) ? x : {};
const safe = k => typeof k === "string" && !["__proto__","prototype","constructor"].includes(k) && k.length > 0 && k.length <= 160;
const n = v => Number.isSafeInteger(v) && v >= 0 && v < Number.MAX_SAFE_INTEGER ? v : 0;
const sort = entries => Object.fromEntries(entries.sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0));
const newest = (a,b) => !a ? b : !b ? a : a.at !== b.at ? (a.at > b.at ? a : b) : JSON.stringify(a) > JSON.stringify(b) ? a : b;
const valid = t => t && safe(t.attemptId) && safe(t.taskId) && Number.isSafeInteger(t.rubricVersion) && typeof t.answer === "string" && t.answer.length <= FREITEXT_ANSWER_LIMIT;
const same = (x,y) => x.attemptId === y.attemptId && x.taskId === y.taskId && x.answer === y.answer && x.rubricVersion === y.rubricVersion;
const ticket = t => ({attemptId:t.attemptId, taskId:t.taskId, rubricVersion:t.rubricVersion, answer:t.answer});
const receipt = v => typeof v === "string" && v.length <= 15000 ? v : "";
export const FREITEXT_ANSWER_LIMIT = 6000;
export const FREITEXT_ATTEMPT_LIMIT = 12;
const isPilot = d => !!(d?.freitextBook || d?.freitextTicket);

function book(d) {
  const b = dict(d?.freitextBook), attempts = new Map(), gone = new Set((Array.isArray(b.gone) ? b.gone : []).filter(safe));
  const text = new Map(), seen = new Map();
  for (const [k,v] of Object.entries(dict(b.seen))) if (safe(k)) seen.set(k,n(v));
  for (const [k,v] of Object.entries(dict(b.text))) if (safe(k) && typeof v?.value === "string" && n(v.seq) === seen.get(k))
    text.set(k,{seq:n(v.seq),at:n(v.at),value:v.value});
  for (const [k,v] of Object.entries(dict(b.attempts))) if (safe(k) && valid(v?.ticket) && v.ticket.attemptId === k && !gone.has(k))
    attempts.set(k,{at:n(v.at),ticket:ticket(v.ticket),receipt:receipt(v.receipt),graded:n(v.graded)});
  if (!d?.freitextBook) {
    const t=d?.freitextTicket;
    if (valid(t)) attempts.set(t.attemptId,{at:0,ticket:ticket(t),receipt:receipt(d.freitextReceipt),graded:0});
    if (typeof d?.caseText === "string" && d.caseText) {
      // Unversioned legacy drafts have no ordering: preserve distinct variants.
      let h=2166136261; for(const c of d.caseText) h=Math.imul(h ^ c.codePointAt(0),16777619);
      const k="legacy-"+(h>>>0).toString(36); seen.set(k,1); text.set(k,{seq:1,at:0,value:d.caseText});
    }
  }
  return {attempts,gone,text,seen};
}

function join(a,b) {
  const gone = new Set([...a.gone,...b.gone]), attempts=new Map();
  for (const [k,next] of [...a.attempts,...b.attempts]) {
    if(gone.has(k)) continue;
    const prev=attempts.get(k);
    if(!prev) { attempts.set(k,next); continue; }
    // UUID reuse must never attach another answer's feedback to this ticket.
    if(!same(prev.ticket,next.ticket)) { attempts.set(k,newest(prev,next)); continue; }
    const best = !prev.receipt ? next : !next.receipt ? prev : prev.graded !== next.graded ? (prev.graded > next.graded ? prev : next) : (prev.receipt >= next.receipt ? prev : next);
    attempts.set(k,{...best,at:Math.max(prev.at,next.at)});
  }
  const seen=new Map(), text=new Map();
  for(const k of new Set([...a.seen.keys(),...b.seen.keys()])) {
    const av=a.seen.get(k)||0, bv=b.seen.get(k)||0;
    seen.set(k,Math.max(av,bv));
    // A seen value with no matching head was explicitly superseded.
    const ah=a.text.get(k), bh=b.text.get(k);
    const v=av===bv ? (ah && bh ? newest(ah,bh) : null) : av>bv ? ah : bh;
    if(v) text.set(k,v);
  }
  return {attempts,gone,text,seen};
}
function write(d,b) {
  const {freitextTicket:_t,freitextReceipt:_r,freitextBook:_b,caseText:_c,...rest}=dict(d);
  const text=sort([...b.text]), heads=Object.values(text);
  return {...rest,caseText:heads.reduce(newest,null)?.value ?? "",freitextBook:{attempts:sort([...b.attempts]),gone:[...b.gone].sort(),seen:sort([...b.seen]),text}};
}
const nextTime = b => Math.max(Date.now(), ...[...b.text.values(),...b.attempts.values()].map(v=>Math.max(v.at,v.graded||0)+1));
export function mergeRichDrafts(local,remote,{pilotOnly=false}={}) {
  const result=[];
  for(const id of new Set([...Object.keys(dict(remote)),...Object.keys(dict(local))])) {
    if(!safe(id)) continue;
    const l=local?.[id],r=remote?.[id];
    if(isPilot(l)||isPilot(r)) result.push([id,write({...dict(l),...dict(r)},join(book(l),book(r)))]);
    else if(r!==undefined || (!pilotOnly && l!==undefined)) result.push([id,structuredClone(r??l)]);
  }
  return sort(result);
}
export function editFreitext(d, value, writer) {
  if(!safe(writer) || typeof value !== "string" || value.length > FREITEXT_ANSWER_LIMIT) throw new Error("Ungültiger Entwurf.");
  const b=book(d), at=nextTime(b), seq=(b.seen.get(writer)||0)+1;
  b.seen.set(writer,seq); b.text=new Map([[writer,{seq,at,value}]]); return write(d,b);
}
export function textAlternatives(d) {
  return [...new Set([...book(d).text.values()].map(v=>v.value))].filter(s=>s!==d?.caseText && s!=="");
}
export function savedAttempts(d) {
  return [...book(d).attempts.values()].sort((a,b)=> b.at-a.at || (a.ticket.attemptId < b.ticket.attemptId ? 1:-1));
}
export function prepareDraft(d,t) {
  if(!valid(t)) throw new Error("Ungültiger Versuch.");
  const b=book(d);
  if(b.gone.has(t.attemptId) || b.attempts.has(t.attemptId)) throw new Error("Dieser Versuch existiert bereits.");
  if(b.attempts.size >= FREITEXT_ATTEMPT_LIMIT) throw new Error("Für diese Aufgabe sind schon 12 Versuche gespeichert. Entferne unter „Versuche und Entwürfe verwalten“ einen alten Versuch, bevor du einen neuen vorbereitest.");
  b.attempts.set(t.attemptId,{at:nextTime(b),ticket:ticket(t),receipt:"",graded:0});return write(d,b);
}
export function gradeDraft(d,t,r) {
  const b=book(d), v=b.attempts.get(t?.attemptId);
  if(!v || !same(t,v.ticket) || !receipt(r)) throw new Error("Dieser Versuch wurde geändert oder gelöscht. Die Rückmeldung wurde nicht gespeichert.");
  b.attempts.set(t.attemptId,{...v,receipt:r,graded:nextTime(b)});return write(d,b);
}
export function removeFreitextAttempt(d, attemptId) {
  const b=book(d);
  if (!b.attempts.has(attemptId)) return d;
  b.attempts.delete(attemptId);
  b.gone.add(attemptId);
  return write(d,b);
}
export function clearFreitext(d,writer) {
  const b=book(editFreitext(d,"",writer));
  for(const k of b.attempts.keys()) b.gone.add(k);
  b.attempts.clear();return write({},b);
}
