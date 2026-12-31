// Embed ES modules as an import map. No network, bundler or file server needed.
import { readFile, writeFile } from "node:fs/promises";
import { posix } from "node:path";
import { validate } from "../app/content/validate.js";
const demo=process.argv.includes("--demo");
const read=file=>readFile(new URL("../app/"+file,import.meta.url),"utf8");
const imports={};
async function visit(path) {
  const key="room/"+path;
  if (key in imports) return;
  imports[key]=null;
  let source=await read(demo && path==="content/course.json"?"../tests/demo.json":path);
  const type=path.endsWith(".json")?"json":"javascript";
  if(type==="json") validate(JSON.parse(source));
  else {
    const children=[];
    source=source.replace(/^(import|export)([^\n]*? from )"(\.[^"]+)"/gm,(_,kind,prefix,name)=>{
      const child=posix.join(posix.dirname(path),name);
      children.push(child);
      return kind+prefix+'"room/'+child+'"';
    });
    for(const child of children) await visit(child);
  }
  imports[key]="data:application/"+type+";base64,"+Buffer.from(source).toString("base64");
}
await visit("app.js");
const html=(await read("index.html"))
  .replace('<link rel="stylesheet" href="./style.css">',"<style>"+await read("style.css")+"</style>")
  .replace('<script type="module" src="./app.js"></script>',
    '<script type="importmap">'+JSON.stringify({imports})+'</script><script type="module">import "room/app.js"</script>');
const name=demo?"demo.local.html":"lernraum.local.html";
await writeFile(name,html);
console.log(name+" kann jetzt im Browser geöffnet werden.");
