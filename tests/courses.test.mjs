import test from "node:test";
import assert from "node:assert/strict";
import { cp, mkdtemp, writeFile, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import {validate} from "../app/content/validate.js";
import demo from "./demo.json" with {type:"json"};

async function fixture(t,data) {
  const dir=await mkdtemp(join(tmpdir(),"lernraum-kurs-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  for(const path of ["app","scripts","package.json"]) await cp(path,join(dir,path),{recursive:true});
  await writeFile(join(dir,"app/content/course.json"),JSON.stringify(data));
  return {dir,use:path=>import(pathToFileURL(join(dir,"app",path+".js")))};
}
test("Reine Kartenlektionen, reine Übungslektionen und mehrere Fächer mit Voraussetzungen",async t=>{
  const data=structuredClone(demo);
  const c=data.courses[0];
  const second=structuredClone(c.lessons[0]);
  second.id="aufbau";second.requires=["schritte"];second.cards=[];
  second.tasks.forEach(x=>{x.id="neu-"+x.id;x.prompt="Zweiter Fall. "+x.prompt;});
  c.lessons.push(second);
  data.courses.push({id:"kartenfach",title:"Kartenfach",lessons:[{
    id:"anfang",title:"Einstieg",source:"Test",body:"Test",tasks:[],cards:[{id:"abruf",front:"Frage",back:"Antwort"}]
  }]});
  const {use}=await fixture(t,data);
  const g=await use("core/guided-learning"), l=await use("core/learning-engine"), cata=await use("content/catalog");
  const now=Date.parse("2031-01-05T08:00:00Z");
  for(const examDates of [{},{muster:{date:"2031-01-12"},kartenfach:{date:"2031-01-14"}}]) {
    const state=l.upgradeState({examDates});
    for(const course of ["","muster","kartenfach"]) {
      const ctx=g.getGuidedContext(state,"tag",g.dayId(course,now),{now});
      assert.ok(ctx?.steps.length,course);
      for(const s of ctx.steps) {
        assert.ok(!cata.protectedCase(s.id));
        if(s.path==="aufbau") assert.ok(ctx.steps.slice(0,ctx.steps.indexOf(s)).some(x=>x.id==="schritte"));
      }
    }
  }
});
test("Offline-Datei enthält einen geschlossenen Modulgraphen und exakt den eigenen Kurs",async t=>{
  const {dir}=await fixture(t,demo);
  execFileSync(process.execPath,["scripts/offline.mjs"],{cwd:dir});
  const html=await readFile(join(dir,"lernraum.local.html"),"utf8");
  const {imports}=JSON.parse(html.match(/<script type="importmap">(.*?)<\/script>/)[1]);
  const decode=s=>Buffer.from(s.split(",")[1],"base64").toString();
  assert.deepEqual(JSON.parse(decode(imports["room/content/course.json"])),demo);
  assert.ok(imports["room/app.js"]);
  for(const [name,data] of Object.entries(imports)) {
    assert.ok(!name.includes("server/"));
    if(name.endsWith(".js")) for(const [,id] of decode(data).matchAll(/^(?:import|export).*? from "([^"]+)"/gm))
      assert.ok(imports[id],name+" → "+id);
  }
});

test("Auch über Lektionsgrenzen bleibt der Prüfungsfall reserviert",()=>{
  const data=structuredClone(demo);
  const lesson=data.courses[0].lessons[0];
  const duplicate={...lesson.tasks.at(-1),id:"zweite-aufgabe",exam:false};
  data.courses[0].lessons.push({...lesson,id:"zweite-lektion",tasks:[duplicate],cards:[]});
  assert.throws(()=>validate(data),/überschneidet/);
});
