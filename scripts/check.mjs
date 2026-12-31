import { readdir, readFile } from "node:fs/promises";
import { courses, warnings, lessons, FLASHCARDS, exams, tasks } from "../app/content/catalog.js";
import { upgradeState } from "../app/core/learning-engine.js";
import { dayId, getGuidedContext } from "../app/core/guided-learning.js";
import { renderBlocks } from "../app/core/math-render.js";
for(const dir of ["app/core","app/features","server"]) {
  for (const path of await readdir(dir)) if (/\.m?js$/.test(path)) await import("../"+dir+"/"+path);
}
for (const c of ["",...courses.map(c=>c.id)]) {
  const ctx=getGuidedContext(upgradeState({}),"tag",dayId(c));
  if(ctx?.steps.some(s=>exams.some(t=>t.id===s.id))) throw Error("Prüfungsaufgabe in Heute");
  if (c && !ctx) console.warn("Einstieg manuell prüfen – "+c);
}
for (const l of lessons) renderBlocks(l.body);
const audit=process.argv.includes("--audit");
const rows=[...lessons,...tasks,...exams,...FLASHCARDS];
for(const item of rows) {
  if(audit) console.log([item.courseId,item.lessonId??item.id,item.id,item.exam?"Prüfung":item.fields?"Übung":item.front?"Karte":"Lektion"].join("\t"));
}
for(const t of tasks.concat(exams)) {
  for(const f of t.fields.filter(f=>f.options)) {
    const lengths=f.options.map(o=>o.length);
    if (f.type==="choice" && lengths.every((v,i)=>i===f.answer || v*1.6<lengths[f.answer])) warnings.push(t.id+" Schlüssel ist auffällig lang");
  }
}
for(const group of [tasks.map(t=>t.prompt),FLASHCARDS.map(c=>c.front)]) {
  const clean=group.map(v=>v.toLocaleLowerCase().replace(/\s+/g," ").trim());
  if(new Set(clean).size<clean.length) warnings.push("Doppelte Frage oder Kartenvorderseite prüfen");
}
console.log(courses.length+" Fächer · "+lessons.length+" Lektionen · "+tasks.length+" Übungen · "+FLASHCARDS.length+" Karten · "+exams.length+" Prüfungsaufgaben");
warnings.forEach(w=>console.warn("Hinweis – "+w));
const documents = await readdir(".");
for(const dir of ["docs","prompts","audit","server"]) {
  const files=await readdir(dir,{recursive:true});
  for(const file of files) documents.push(dir+"/"+file.replaceAll("\\","/"));
}
for(const name of documents) {
  if(!/^(?:server\/|docs\/|prompts\/|audit\/|[A-Z])[^:]*\.md$/.test(name)) continue;
  const md=await readFile(name,"utf8");
  for(const [,ref] of md.matchAll(/\]\(([^) #]+)(?:#[^)]*)?\)/g))
    if (!ref.includes(":")) await readFile(new URL(ref,new URL("../"+name,import.meta.url)));
}
