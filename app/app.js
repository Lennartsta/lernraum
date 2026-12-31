import { room, courses, lessons, tasks, exams, FLASHCARDS, cardById } from "./content/catalog.js";
import { upgradeState, exportBackup, importBackup, getSkillMastery, getFlashcardQueue, flashcardIntervals, rateFlashcard, recordCardRecall, markSolutionSeen, hasSeenSolution, quickEvidenceLevel } from "./core/learning-engine.js";
import { getGuidedContext, advanceGuidedStep, followingDayBlock, resumeDayId } from "./core/guided-learning.js";
import { setGuidedAttemptTarget } from "./core/guided-progress.js";
import { recordPracticeAttempt, practiceEvidence, outcomeLabel } from "./core/practice-evidence.js";
import { dailyStudyPlan } from "./core/study-load.js";
import { renderBlocks } from "./core/math-render.js";
import { selfCheckPrompt } from "./core/self-check-prompt.js";
import { setStudyPage, studyActivity } from "./core/study-clock.js";
import { grade, keyFor } from "./core/grade.js";

const $ = s=>document.querySelector(s);
const main = $("main");
const key = "lernraum:v1:"+room.id;
const esc = v=>String(v ?? "").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const link = (to,label,kind="")=>`<a class="button ${kind}" href="#${to}">${esc(label)}</a>`;
const btn = (action,label,kind="")=>`<button type="button" class="${kind}" data-action="${action}">${esc(label)}</button>`;
const date = time=>new Date(time).toLocaleString("de-DE",{dateStyle:"short",timeStyle:"short"});
const routes = {heute:"Heute",kurse:"Fächer",karten:"Karten",test:"Prüfen",stand:"Lernstand"};
let stored = localStorage.getItem(key);
let state = upgradeState(stored ? JSON.parse(stored) : {});
let budget = 20, timer, handlers, context, follow, route, id;
$("#brand").textContent = room.title;
function save() {
  if (localStorage.getItem(key) !== stored) throw Error("Ein anderer Tab hat deinen Stand geändert. Bitte lade die Seite neu.");
  const next = JSON.stringify(state);
  localStorage.setItem(key,next);
  stored = next;
}
function issue(error) {
  clearInterval(timer);
  main.innerHTML = "<h1>Speichern angehalten</h1><p>"+esc(error.message)+"</p><p>Prüfe den verfügbaren Browserspeicher. Sichere vor dem Neuladen bei Bedarf diesen Stand.</p>"+btn("export","Stand herunterladen");
  handlers = { export:download };
}
function download() {
  const file = new Blob([JSON.stringify({...JSON.parse(exportBackup(state)),room:room.id})],{type:"application/json"});
  const a = document.createElement("a");
  a.href=URL.createObjectURL(file);
  a.download=room.id+"-lernstand.json";
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),10000);
}
function go(target) {
  if (location.hash==="#"+target) draw();
  else location.hash=target;
}
function empty() {
  return `<h1>Dein erster Kurs</h1><section><h2>Der Lernraum ist leer</h2>
    <p>Fülle <code>app/content/course.json</code> mit deinem Fach. In <code>docs/START.md</code> findest du die Anleitung und den ersten Auftrag für einen KI-Agenten.</p>
    <p>Mit <code>npm run demo</code> kannst du den Ablauf mit Testdaten ausprobieren. Dein eigener Kurs bleibt dabei unverändert.</p></section>`;
}
function today() {
  const day = follow ?? resumeDayId(state);
  context = getGuidedContext(state,"tag",day,{budget});
  const plan = dailyStudyPlan(state);
  const target = plan.dayGoal;
  const info = target.minutes ? `Tagesziel ca. ${target.minutes} Min. · ${target.left} Min. offen${target.capped?" · Planungsgrenze erreicht":""}` : "Wiederholen, Neues lernen und selbst üben";
  let html = `<h1>Heute</h1><p class="sub">${info}</p>`;
  if (!context) return html+`<section>Keine passende Einheit offen. Du kannst einzelne Aufgaben üben oder deine Termine einstellen.<div class="actions">${link("kurse","Fächer")}${link("stand","Termine")}</div></section>`;
  const ctx=context;
  if (!ctx.step) {
    handlers.more=()=>{follow=followingDayBlock(state,day);draw();};
    return html+`<article><h2>Einheit abgeschlossen</h2>${btn("more","Weitere Einheit","primary")} ${link("stand","Lernstand")}</article>`;
  }
  handlers.begin=()=>{state.guided.sessions[ctx.key]=ctx.run;save();go("lernen/"+day);};
  handlers.budget=()=>{budget=Number($("#budget").value);draw();};
  const active = !!state.guided.sessions[ctx.key];
  const time=ctx.steps.reduce((t,s)=>t+s.minutes,0);
  return html+`<article><small>${ctx.steps.length} Schritte · ca. ${time} Min.</small>
    <h2>${esc(ctx.step.title)}</h2>
    <progress max="${ctx.steps.length}" value="${ctx.index}" aria-label="Erledigte Schritte"></progress>
    <div class="actions">${btn("begin",active?"Weiterlernen":"Einheit starten","primary")}
    ${active?"":`<label>Budget <select id="budget">${[10,20,30,45,60].map(n=>`<option value="${n}" ${n===budget?"selected":""}>${n} Min.</option>`).join("")}</select></label>`}</div></article>
    <section><h2>Dein Lernweg</h2>${ctx.steps.map((s,i)=>`<div class="row"><span>${i<ctx.index?"✓":i+1+"."} ${esc(s.title)}</span><small>${s.minutes} Min.</small></div>`).join("")}</section>`;
}
function library() {
  const q=$("#search")?.value ?? "";
  handlers.search=()=>{
    for(const line of main.querySelectorAll("[data-entry]"))
      line.hidden=!line.textContent.toLocaleLowerCase().includes($("#search").value.toLocaleLowerCase());
  };
  return `<h1>Fächer</h1><label>Lektion oder Aufgabe suchen<input type="text" id="search" value="${esc(q)}"></label>`+courses.map(c=>
    `<section><h2>${esc(c.title)}</h2>${lessons.filter(l=>l.courseId===c.id).map(l=>
      `<details data-entry><summary>${esc(l.title)}</summary><p>${link("lesen/"+l.id,"Grundlagen")} ${l.cards.length?link("karten/"+l.id,"Karten"):""}</p>
      ${tasks.filter(t=>t.lessonId===l.id).map(t=>`<div class="row"><a href="#aufgabe/${t.id}">${esc(t.title)}</a><small>${esc(outcomeLabel[state.guided.observations[t.id]?.outcome])}</small></div>`).join("")}</details>`).join("")}</section>`).join("");
}
function advance() {
  if (!context) return go("kurse");
  const ctx=getGuidedContext(state,"tag",context.run.id);
  if (!ctx || !advanceGuidedStep(state,ctx)) return go("heute");
  save();
  draw();
}
function lesson(l) {
  handlers.read=()=>{
    state.basicsDone[l.id]={...state.basicsDone[l.id],completedAt:Date.now(),pathFinishedAt:Date.now()};
    save();advance();
  };
  return `<section><h2>${esc(l.title)}</h2>${renderBlocks(l.body)}
    <small>Quelle · ${esc(l.source)}</small><div class="actions">${btn("read","Gelesen und weiter","primary")}</div></section>`;
}
function fields(t,values=[]) {
  return t.fields.map((f,i)=>{
    const v=values[i] ?? "";
    const name=t.id+"_"+i;
    if (f.options) return `<fieldset><legend>${esc(f.label)} · ${f.type==="multi"?"Mehrfachauswahl":"Eine Antwort"}</legend>${f.options.map((o,j)=>
      `<label class="option"><input name="${name}" value="${j}" type="${f.type==="multi"?"checkbox":"radio"}" ${[v].flat().includes(String(j))?"checked":""}>${esc(o)}</label>`).join("")}</fieldset>`;
    return `<p><label>${esc(f.label)}${f.unit?" ("+esc(f.unit)+")":""}
      ${f.type==="essay"?`<textarea name="${name}" rows="5" maxlength="10000">${esc(v)}</textarea>`:
      `<input type="text" name="${name}" maxlength="500" value="${esc(v)}" ${f.type==="number"?'inputmode="decimal"':""}>`}</label></p>`;
  }).join("");
}
function answers(t) {
  const form=new FormData($("#work"));
  return t.fields.map((f,i)=>f.type==="multi"?form.getAll(t.id+"_"+i):form.get(t.id+"_"+i) ?? "");
}
const labels={empty:"Noch offen",invalid:"Zahl prüfen",wrong:"Noch nicht richtig",correct:"Richtig",manual:"Selbst prüfen"};
function feedback(t,values,showKey) {
  return t.fields.map((f,i)=>{
    const result=grade(f,values[i]);
    return `<p><strong class="${result==="correct"?"ok":result==="manual"?"":"bad"}">${esc(f.label)} · ${labels[result]}</strong>
    ${result==="wrong" && f.feedback ? esc(f.feedback):""}${showKey?" · "+esc(keyFor(f)):""}</p>`;
  }).join("")+(showKey?renderBlocks(t.solution):"");
}
function exercise(t) {
  const draftId=(context ? "guided:" + context.run.startedAt + ":" + context.index + ":" : "solo:") + t.id;
  const draft=state.drafts[draftId] ??= {};
  const hints=t.hints ?? [];
  const write=()=>{
    draft.values=answers(t);
    draft.confidence=$("#confidence").value;
    if (draft.checked && JSON.stringify(draft.lastValues)!==JSON.stringify(draft.values)) {
      draft.dirty=true;
      const result=$("#result");
      if(result) result.hidden=true;
    }
    save();
  };
  if (!draft.open) handlers.input=write;
  handlers.hint=()=>{write();draft.hints=(draft.hints||0)+1;save();draw();};
  handlers.solve=()=>{draft.open=true;draft.dirty=false;markSolutionSeen(state,t.id);save();draw();};
  handlers.retry=()=>{delete state.drafts[draftId];save();draw();};
  handlers.next=()=>{delete state.drafts[draftId];save();advance();};
  handlers.check=()=>{
    if (draft.open) return;
    write();
    if (draft.checked && JSON.stringify(draft.lastValues)===JSON.stringify(draft.values)) {
      $("#notice").textContent="Ändere erst eine Antwort oder öffne die Lösung.";
      return;
    }
    const result=t.fields.map((f,i)=>grade(f,draft.values[i]));
    const index=result.findIndex(r=>["invalid","empty"].includes(r));
    if(index>=0) {
      $("#notice").textContent=labels[result[index]]+" – "+t.fields[index].label;
      main.querySelector('[name="'+t.id+'_'+index+'"]').focus();
      return;
    }
    const manual=result.includes("manual");
    const correct=result.every(r=>r==="correct");
    const hintLevel=draft.open || draft.checked ? 2 : draft.hints || 0;
    if(context) setGuidedAttemptTarget({key:context.key,startedAt:context.run.startedAt,index:context.index,itemId:t.id});
    try {
      if (manual) {
        // Reading a rubric provides no automatically graded evidence.
        if (context) Object.assign(context.run.steps[context.index],{correct:false,assisted:true,skipped:true});
      } else recordPracticeAttempt(state,{itemId:t.id,variantId:t.family ?? t.id,skillId:t.skillId,courseId:t.courseId,
        correct,partialRatio:result.filter(r=>r==="correct").length/result.length,confidence:draft.confidence||null,
        hintLevel,seenSolution:hasSeenSolution(state,t.id),fadingLevel:quickEvidenceLevel(t)});
    } finally { setGuidedAttemptTarget(null); }
    draft.checked=true;
    draft.lastValues=structuredClone(draft.values);
    draft.dirty=false;
    draft.open=manual || correct;
    if (draft.open) markSolutionSeen(state,t.id);
    save();draw();
    const first=result.indexOf("wrong");
    if (first>=0 && !draft.open) main.querySelector('[name="'+t.id+'_'+first+'"]').focus();
    else $("#result")?.focus();
  };
  const values=draft.values ?? [];
  const ai = draft.open && t.fields.some(f=>f.type==="essay") ? selfCheckPrompt({
    course:courses.find(c=>c.id===t.courseId).title,kind:"Freitext",task:t.prompt,answer:values.join("\n"),
    scale:t.fields.map(keyFor).join("\n")+"\n"+t.solution}) : "";
  return `<section><h2>${esc(t.title)}</h2>${renderBlocks(t.prompt)}
    <form id="work"><fieldset ${draft.open?"disabled":""}>${fields(t,values)}
    <label>Sicherheit <select id="confidence"><option value="">Keine Angabe</option>${[["guessed","Geraten"],["unsure","Unsicher"],["sure","Sicher"]].map(([v,l])=>`<option value="${v}" ${draft.confidence===v?"selected":""}>${l}</option>`).join("")}</select></label></fieldset>
    ${hints.slice(0,draft.hints ?? 0).map(h=>`<p>Hinweis · ${esc(h)}</p>`).join("")}
    <p id="notice" role="alert"></p>
    ${draft.checked && !draft.dirty?`<article tabindex="-1" id="result">${feedback(t,values,draft.open)}
    ${ai?`<details><summary>KI-Prüfauftrag zum Kopieren</summary><p>Prüfe vor dem Teilen deine Angaben.</p><textarea readonly rows="8">${esc(ai)}</textarea></details>`:""}</article>`:""}
    <div class="actions">${!draft.open?`<button class="primary">Prüfen</button>${(draft.hints??0)<hints.length?btn("hint","Hinweis"):""}${draft.checked?btn("solve","Lösung zeigen"):""}`:""}
    ${draft.checked?btn("next",context?"Weiter":"Zu den Fächern",draft.open?"primary":""):""}
    ${draft.open&&!context?btn("retry","Neu versuchen"):""}</div></form></section>`;
}
function cards(ids) {
  const l=lessons.find(l=>l.id===id);
  const deck=l?FLASHCARDS.filter(c=>c.lessonId===l.id):FLASHCARDS;
  const queue=ids ? ids.map(i=>cardById.get(i)).filter(Boolean) : getFlashcardQueue(state,deck,{mode:"lernen",courseId:l?.courseId});
  const progressKey=context?"cards:"+context.key+":"+context.run.startedAt+":"+context.index:null;
  const checkpoint=state.flashcardSprint;
  const index=progressKey && checkpoint?.key===progressKey && checkpoint.queueIds.join(",")===ids.join(",")
    ? checkpoint.index : 0;
  const card=queue[index];
  function complete() {
    const raw=context.run.steps[context.index];
    raw.correct=!state.drafts[progressKey]?.miss;
    state.flashcardSprint=null;
    delete state.drafts[progressKey];
    advance();
  }
  if (!card) {
    handlers.finish=complete;
    return `<section><h2>Keine Karten offen</h2>${context?btn("finish","Weiter"):link("heute","Zu Heute")}</section>`;
  }
  const intervals=flashcardIntervals(state,card.id,card.courseId);
  handlers.flip=()=>{$("#back").hidden=false;$("#flip").hidden=true;$("#back").focus();};
  const buttons=["Nochmal","Schwer","Gut","Leicht"].map((label,i)=>{
    const rating=i+1;
    handlers["rate"+rating]=()=>{
      rateFlashcard(state,card.id,rating,card.courseId,Date.now(),{trackReceipt:true});
      recordCardRecall(state,card,rating);
      if (progressKey) {
        state.drafts[progressKey]={index:index+1,miss:rating<3 || !!state.drafts[progressKey]?.miss};
        if(index+1===queue.length) return complete();
        // Keep the original order while the planner reconciles ratings from other views.
        state.flashcardSprint={
          key:progressKey,mode:"tagesplan",blockId:"kartenblock:"+ids.join(","),
          queueIds:ids,index:index+1,updatedAt:Date.now(),
          origin:{key:context.key,startedAt:context.run.startedAt,index:context.index}
        };
      }
      save();draw();
    };
    const ms=intervals[rating].ms;
    const span=ms<3600000?Math.ceil(ms/60000)+" Min.":ms<86400000?Math.round(ms/3600000)+" Std.":Math.round(ms/86400000)+" T.";
    return btn("rate"+rating,label+" · "+span,rating===3?"primary":"");
  });
  return `<section><small>${queue.length-index} in dieser Runde</small><h2>${esc(card.front)}</h2>
    <div id="flip">${btn("flip","Antwort zeigen","primary")}</div>
    <div id="back" tabindex="-1" hidden>${renderBlocks(card.back)}<div class="actions">${buttons.join("")}</div></div></section>`;
}
function guided() {
  context=getGuidedContext(state,"tag",id,{budget});
  if (!context?.step) return `<h1>Einheit beendet</h1>${link("heute","Zu Heute","primary")}`;
  const {key,run,step,index,steps}=context;
  state.guided.sessions[key]=run;
  save();
  const l=lessons.find(l=>l.id===step.id);
  const task=tasks.find(t=>t.id===step.id);
  return `<h1>Schritt ${index+1} von ${steps.length}</h1>`+
    (l?lesson(l):task?exercise(task):step.cards?cards(step.cards):link("heute","Zurück"));
}
function progress() {
  handlers.export=download;
  handlers.restore=async()=>{
    const file=$("#restore").files[0];
    if(!file) return;
    const payload=await file.text();
    const result=importBackup(payload);
    if(!result.ok || JSON.parse(payload).room!==room.id) return alert(result.error || "Diese Sicherung gehört zu einem anderen Lernraum.");
    const e=result.state.exam;
    if((e && (!Array.isArray(e.items) || !e.items.length || !e.items.every(k=>exams.some(t=>t.id===k)) ||
      !e.answers || typeof e.answers!=="object" || !Number.isSafeInteger(e.deadline))) ||
      result.state.runs.some(r=>!Array.isArray(r.results) || r.results.some(item=>!Array.isArray(item?.rows))))
      return alert("Die Prüfungsdaten passen nicht zu diesem Lernraum.");
    if(confirm("Aktuellen Lernstand sichern und durch die gewählte Datei ersetzen?")) {
      download();state=result.state;save();draw();
    }
  };
  handlers.dates=()=>{
    state.examDates=Object.fromEntries(courses.flatMap(c=>{
      const value=$("#date-"+c.id).value;
      return value?[[c.id,{date:value}]]:[];
    }));
    follow=null;save();go("heute");
  };
  const history=practiceEvidence(state);
  return `<h1>Lernstand</h1>${courses.map(c=>`<section><h2>${esc(c.title)}</h2>
    ${lessons.filter(l=>l.courseId===c.id).map(l=>{
      const skill=getSkillMastery(state,l.id);
      return `<div class="row">${esc(l.title)}<span>${esc(skill.label)} · ${skill.reps} ${skill.reps===1?"Versuch":"Versuche"}</span></div>`;
    }).join("")}
    <label>Prüfungstermin <input type="date" id="date-${c.id}" value="${esc(state.examDates[c.id]?.date)}"></label></section>`).join("")}
    ${btn("dates","Termine übernehmen","primary")}
    <section><h2>Zuletzt geübt</h2>${history.map(h=>`<div class="row"><a href="#aufgabe/${esc(h.id)}">${esc(h.title)}</a>${esc(outcomeLabel[h.outcome])}</div>`).join("")||"Noch keine Aufgaben bearbeitet."}
    <p class="sub">Karten sind Selbsteinschätzungen. Für höhere Stufen zählen selbstständige Lösungen mit zeitlichem Abstand.</p></section>
    <section><h2>Sicherung</h2>${btn("export","Stand herunterladen")}<p><label>Sicherung laden <input type="file" id="restore" accept=".json"></label></p></section>`;
}
function exam() {
  const e=state.exam;
  if (!e) {
    for(const c of courses) handlers["start-"+c.id]=()=>{
      state.exam={sim:c.id,sharedAttemptId:crypto.randomUUID(),deadline:Date.now()+Number($("#duration").value)*60000,
        items:exams.filter(t=>t.courseId===c.id).map(t=>t.id),answers:{}};
      save();draw();
    };
    return `<h1>Probeprüfung</h1><section><p>Die Uhr läuft auch bei geschlossenem Tab. Du kannst die Prüfung hier fortsetzen.</p>
    ${exams.length?`<label>Dauer <select id="duration">${[10,20,45,60,90].map(n=>`<option value="${n}">${n} Min.</option>`).join("")}</select></label>
    <div class="actions">${courses.filter(c=>exams.some(t=>t.courseId===c.id)).map(c=>btn("start-"+c.id,c.title+" starten","primary")).join("")}</div>`:"Noch keine Prüfungsaufgaben hinterlegt."}</section>
    ${state.runs.slice().reverse().map(run=>`<section><h2>${esc(run.title)} · ${date(run.at)}</h2>
      <p>${Number(run.score)} von ${Number(run.total)} automatisch prüfbaren Feldern richtig</p>
      ${(run.results??[]).map(r=>`<details><summary>${esc(r.title)}</summary><p>${esc(r.prompt)}</p>${r.rows.map(row=>`<p>${esc(row)}</p>`).join("")}${renderBlocks(r.solution)}</details>`).join("")}</section>`).join("")}`;
  }
  const items=e.items.map(k=>exams.find(t=>t.id===k));
  if(items.some(t=>!t)) return "<p>Aufgaben fehlen. Stelle die ursprüngliche Kursversion wieder her, um fortzufahren.</p>";
  handlers.input=()=>{if(Date.now()<e.deadline){for(const t of items)e.answers[t.id]=answers(t);save();}};
  handlers.check=()=>{
    if (state.exam!==e || (Date.now()<e.deadline && !confirm("Prüfung jetzt abgeben?"))) return;
    let score=0,total=0;
    const results=items.map(t=>({
      title:t.title,prompt:t.prompt,solution:t.solution,rows:t.fields.map((f,i)=>{
        const value=e.answers[t.id]?.[i] ?? "";
        const result=grade(f,value);
        if(f.type!=="essay") {total++;if(result==="correct")score++;}
        const response=f.options?[value].flat().filter(x=>x!=="").map(j=>f.options[j]).join(", "):value;
        return [f.label,response||"–",labels[result],keyFor(f)].join(" · ");
      })
    }));
    state.runs.push({id:e.sharedAttemptId,sim:e.sim,at:Date.now(),title:courses.find(c=>c.id===e.sim).title,score,total,results});
    state.exam=null;save();go("test");
  };
  timer=setInterval(()=>{
    const seconds=Math.ceil((e.deadline-Date.now())/1000);
    if(seconds<=0) return handlers.check();
    $("#timer").textContent=Math.floor(seconds/60)+":"+String(seconds%60).padStart(2,"0")+" verbleibend";
  },300);
  return `<h1>Probeprüfung</h1><strong id="timer"></strong><form id="work">${items.map((t,i)=>
    `<section><h2>Aufgabe ${i+1}</h2>${renderBlocks(t.prompt)}${fields(t,e.answers[t.id])}</section>`).join("")}
    <button class="primary">Prüfung abgeben</button></form>`;
}
function draw() {
  clearInterval(timer);
  handlers={}; context=null;
  [route,id]=location.hash.slice(1).split("/");
  const page=({lesen:"kurse",aufgabe:"kurse",lernen:"heute"})[route] || route || "heute";
  $("nav").innerHTML=Object.entries(routes).map(([k,label])=>`<a href="#${k}" ${page===k?'aria-current="page"':""}>${label}</a>`).join("");
  const l=lessons.find(x=>x.id===id), t=tasks.find(x=>x.id===id);
  setStudyPage(["lernen","lesen","aufgabe","karten"].includes(route),Date.now(),{page:location.hash});
  const content=state.exam && route!=="test"?exam():!courses.length?empty():route==="lernen"?guided():route==="kurse"?library():
    route==="lesen"&&l?lesson(l):route==="aufgabe"&&t?exercise(t):route==="karten"?"<h1>Karten</h1>"+cards():
    route==="stand"?progress():route==="test"?exam():today();
  document.title=(routes[page]||"Heute")+" · "+room.title;
  main.innerHTML=content;
  main.focus();window.scrollTo(0,0);
}
function run(name) {
  studyActivity();
  Promise.resolve().then(()=>handlers[name]?.()).catch(issue);
}
main.addEventListener("click",e=>{const b=e.target.closest("button[data-action]");if(b) run(b.dataset.action);});
main.addEventListener("submit",e=>{e.preventDefault();run("check");});
main.addEventListener("input",e=>run(e.target.id==="search"?"search":e.target.id==="budget"?"budget":"input"));
main.addEventListener("change",e=>{if(e.target.id==="restore") run("restore");});
window.addEventListener("hashchange",()=>{follow=null;draw();});
window.addEventListener("storage",e=>{if(e.key===key && e.newValue!==stored) issue(Error("Dein Lernstand wurde in einem anderen Tab geändert. Lade diese Seite neu."));});
draw();
