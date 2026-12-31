import test from "node:test";
import assert from "node:assert/strict";
import { cp, mkdtemp, copyFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { validate } from "../app/content/validate.js";
import demo from "./demo.json" with {type:"json"};
import { grade } from "../app/core/grade.js";
import { serve } from "../scripts/start.mjs";
import { renderBlocks } from "../app/core/math-render.js";
import { validRoomCode, sanitizeDailySummary } from "../server/together.mjs";

const dir=await mkdtemp(join(tmpdir(),"lernraum-"));
test.after(()=>rm(dir,{recursive:true,force:true}));
await cp("app",join(dir,"app"),{recursive:true});
await copyFile("package.json",join(dir,"package.json"));
await copyFile("tests/demo.json",join(dir,"app/content/course.json"));
const use=path=>import(pathToFileURL(join(dir,"app",path+".js")));
const g=await use("core/guided-learning"), l=await use("core/learning-engine");
const c=await use("content/catalog");
const {setGuidedAttemptTarget}=await use("core/guided-progress");
const {recordPracticeAttempt}=await use("core/practice-evidence");
const {mergeStates}=await use("core/account-sync");
const start=Date.parse("2030-05-04T12:00:00Z");

test("Leerer Raum und vollständiger Probekurs",()=>{
  assert.deepEqual(validate({id:"raum",title:"Raum",courses:[]}),[]);
  assert.ok(validate(demo).length);
  assert.equal(c.FLASHCARDS.length,2);
  assert.equal(c.tasks.length,4);
});
for(const [name,edit] of [
  ["Doppelte ID",l=>l.cards[0].id=l.id],["Unbekannte Voraussetzung",l=>l.requires=["fehlt"]],
  ["Schlüssel außerhalb der Auswahl",l=>l.tasks[2].fields[0].answer=[9]],
  ["Prüfungsfall im Übungspool",l=>l.tasks.at(-1).prompt=l.tasks[0].prompt],
  ["Reservierter Schlüssel",l=>l.id="constructor"],["Nicht endliche Zahl",l=>l.tasks[0].fields[0].answer=Infinity]
]) test(name,()=>{const x=structuredClone(demo);edit(x.courses[0].lessons[0]);assert.throws(()=>validate(x));});
test("Eingaben, Dezimalstellen, Einheiten und Freitext",()=>{
  const field={type:"number",answer:-1.5};
  for(const [v,result] of [["−1,5","correct"],["-1.5","correct"],["","empty"],["-1,5h","invalid"],["-1","wrong"]]) assert.equal(grade(field,v),result);
  assert.equal(grade({...field,tolerance:0.01},"-1.51"),"correct");
  assert.equal(grade({type:"essay"},"Text"),"manual");
  assert.equal(grade({type:"text",answer:["Grün"]}," GRÜN "),"correct");
  assert.equal(grade({type:"choice",answer:0},"0"),"correct");
  assert.equal(grade({type:"multi",answer:[2,0]},["0","2"]),"correct");
  assert.equal(grade({type:"multi",answer:[2,0]},["2"]),"wrong");
});
test("Formeln, Tabellen und maskiertes HTML",()=>{
  const html=renderBlocks("<script>1</script>\n\n\\(x^2\\)\n\n|a|b|\n|1|2|");
  assert.match(html,/math/);assert.match(html,/table/);assert.ok(!html.includes("<script>"));
});
test("Heute vollständig durchlaufen, zwischen jedem Schritt neu laden",()=>{
  let s=l.upgradeState({}), done=[];
  for(let i=0;i<10;i++) {
    const now=start+i*1000, ctx=g.getGuidedContext(s,"tag",g.dayId("",now),{now});
    if(!ctx?.step) break;
    const {key,run,index,step}=ctx;
    s.guided.sessions[key]=run;
    done.push(step.kind);
    assert.ok(!c.protectedCase(step.id));
    if(step.kind==="basics") s.basicsDone[step.id]={pathFinishedAt:now};
    if(step.kind==="quick") {
      setGuidedAttemptTarget({key,index,itemId:step.id,startedAt:run.startedAt});
      recordPracticeAttempt(s,{itemId:step.id,skillId:step.path,courseId:"muster",correct:true,fadingLevel:3,now});
      setGuidedAttemptTarget(null);
    }
    if(step.cards) {
      for(const cid of step.cards) l.rateFlashcard(s,cid,3,"muster",now,{trackReceipt:true});
      run.steps[index].correct=true;
    }
    assert.ok(g.advanceGuidedStep(s,g.getGuidedContext(s,"tag",run.id,{now}),now));
    s=l.upgradeState(JSON.parse(JSON.stringify(s)));
  }
  assert.deepEqual(done,["basics","quick","cards"]);
  assert.equal(s.skills.schritte.reps,1); assert.equal(s.flashcards.probe.reps,1);
});
test("Prüfungsnähe verändert den Plan, reservierte Aufgaben bleiben verborgen",()=>{
  for(const n of [0,1,3,8,20]) for(const budget of [10,20,45]) {
    const s=l.upgradeState({examDates:{muster:{date:l.shiftIsoDay(g.dayId("",start),n)}}});
    const ctx=g.getGuidedContext(s,"tag",g.dayId("",start),{now:start,budget});
    assert.ok(ctx?.steps.length);assert.ok(!ctx.steps.some(step=>c.protectedCase(step.id)));
    if(n===0) assert.equal(ctx.step.kind,"quick");
  }
});
test("Karten, Hilfe und Raten ergeben keine sichere Beherrschung",()=>{
  const s=l.upgradeState({});
  for(const card of c.FLASHCARDS) l.recordCardRecall(s,card,4);
  assert.equal(s.skills.schritte.level,1);
  for(const confidence of ["guessed","sure"]) recordPracticeAttempt(s,{itemId:"weiter",skillId:"schritte",correct:true,confidence,hintLevel:confidence==="sure"?1:0,fadingLevel:3,now:start});
  assert.ok(s.skills.schritte.level<3);
});
test("FSRS, Sicherung und doppelter Abgleich",()=>{
  const s=l.upgradeState({});
  const a=l.rateFlashcard(s,"probe",1,"muster",start,{trackReceipt:true});
  assert.equal(a.due,start+120000);
  const restored=l.importBackup(l.exportBackup(s));
  assert.ok(restored.ok);
  const merged=mergeStates(s,restored.state);
  assert.equal(merged.flashcards.probe.reps,1);
  assert.equal(l.importBackup('{"skills":[]}').ok,false);
});
test("Gruppencode und gekürzte Tagesübersicht",()=>{
  assert.equal(validRoomCode("  ABC234 "),"ABC234");
  assert.equal(validRoomCode("1"),null);
  assert.ok(!JSON.stringify(sanitizeDailySummary({notes:"private-note"})??{}).includes("private-note"));
});
test("Nur statische App-Dateien werden ausgeliefert",async()=>{
  for(const url of ["/","/app.js","/core/fsrs.js","/style.css","/content/course.json","/server/schema.sql","/../package.json","/.env"]) {
    const response={writeHead(status){this.status=status;return this;},end(data){this.data=data;}};
    await serve({url,method:"GET",headers:{host:"127.0.0.1:"+(process.env.PORT||4173)}},response);
    assert.equal(response.status,["/server/schema.sql","/../package.json","/.env"].includes(url)?404:200,url);
  }
});

test("App-Steuerung mit simulierten Eingaben von Heute bis zur Prüfungsabgabe",async()=>{
  const events={}, elements={}, storage=new Map(), values={};
  const el=selector=>elements[selector]??={focus(){},value:"",addEventListener(name,fn){events[name]=fn;}};
  const main=el("main");main.querySelector=el;
  const win={addEventListener(name,fn){events[name]=fn;},scrollTo(){}};
  const location={value:"",get hash(){return this.value;},set hash(v){this.value=v.startsWith("#")?v:"#"+v;}};
  const props={location,window:win,document:{querySelector:el},confirm:()=>true,
    localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},
    FormData:class{get(key){return values[key]??"";}getAll(key){return values[key]??[];}}};
  const previous=Object.getOwnPropertyDescriptors(globalThis);
  for(const [k,v] of Object.entries(props)) Object.defineProperty(globalThis,k,{value:v,configurable:true});
  try {
    await use("app");
    const event=async action=>{
      const hash=location.hash;
      if(action==="check") events.submit({preventDefault(){}});
      else if(action==="input") events.input({target:{id:""}});
      else {
        assert.ok(main.innerHTML.includes('data-action="'+action+'"'),main.innerHTML.slice(0,250));
        events.click({target:{closest:()=>({dataset:{action}})}});
      }
      await new Promise(r=>setImmediate(r));
      if(hash!==location.hash) events.hashchange();
      assert.doesNotMatch(main.innerHTML,/Speichern angehalten/);
    };
    const nav=hash=>{location.hash="#"+hash;events.hashchange();};
    await event("begin");await event("read");
    if(main.innerHTML.includes("rueckweg_0")) values.rueckweg_0="3";
    else {values.weiter_0="19";values.weiter_1="23";}
    await event("check");assert.match(main.innerHTML,/Richtig/);
    await event("next");
    for(let i=0;i<2;i++){
      await event("flip");await event("rate3");
      if (!i) {
        const partial=l.upgradeState(JSON.parse(storage.get("lernraum:v1:probelauf")));
        const ctx=g.getGuidedContext(partial,"tag",g.resumeDayId(partial));
        assert.equal(ctx.step.cards.length,2);
        assert.equal(partial.flashcardSprint.index,1);
        nav("heute");await event("begin");
      }
    }
    assert.equal(JSON.parse(storage.get("lernraum:v1:probelauf")).flashcards.probe.reps,1);
    assert.match(main.innerHTML,/Einheit beendet/);
    nav("stand");assert.match(main.innerHTML,/1 Versuch</);
    nav("kurse");assert.doesNotMatch(main.innerHTML,/Markierungen/);
    nav("aufgabe/weiter");values.weiter_0="12";values.weiter_1="23";
    await event("check");assert.match(main.innerHTML,/Noch nicht richtig/);
    const attempts=()=>JSON.parse(storage.get("lernraum:v1:probelauf")).skills.schritte.reps;
    const before=attempts();
    await event("check");assert.equal(attempts(),before);
    await event("solve");assert.match(main.innerHTML,/15 − 11/);
    nav("test");el("#duration").value="10";await event("start-muster");
    assert.doesNotMatch(main.innerHTML,/Ein Abstand misst/);
    values.test_0="6";await event("input");await event("check");
    assert.match(main.innerHTML,/1 von 1/);
  } finally {
    for(const k in props) if(previous[k]) Object.defineProperty(globalThis,k,previous[k]);else delete globalThis[k];
  }
});
