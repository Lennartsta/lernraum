import { createServer } from "node:http";
import { join, relative, sep } from "node:path";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { validate } from "../app/content/validate.js";

const demo = process.argv.includes("--demo");
const dir = fileURLToPath(new URL("../app/",import.meta.url));
const types = {js:"text/javascript",html:"text/html",css:"text/css",json:"application/json"};
const files = new Map();
for (const file of await readdir(dir,{recursive:true,withFileTypes:true})) {
  if (!file.isFile()) continue;
  const path = join(file.parentPath,file.name);
  const url = "/"+relative(dir,path).split(sep).join("/");
  if (!/^\/(?:[a-z-]+\.(js|html|css)|(?:core|features|content)\/[a-z-]+\.js|content\/course\.json)$/.test(url)) continue;
  files.set(url,path);
}
if (demo) files.set("/content/course.json",new URL("../tests/demo.json",import.meta.url));
validate(JSON.parse(await readFile(files.get("/content/course.json"))));
const port = Number(process.env.PORT || (demo ? 4174 : 4173));
const host = "127.0.0.1:"+port;
export async function serve(req,res) {
  const path = req.url.split("?")[0];
  const url = path === "/" ? "/index.html" : path;
  if (req.headers.host!==host || req.method !== "GET" || !files.has(url)) return res.writeHead(404).end();
  try {
    const bytes = await readFile(files.get(url));
    res.writeHead(200,{"Content-Type":types[url.split(".").pop()]+"; charset=utf-8",
      "Cache-Control":"no-store","X-Content-Type-Options":"nosniff",
      "Content-Security-Policy":"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"});
    res.end(bytes);
  } catch { res.writeHead(500).end(); }
}
if (process.argv[1]===fileURLToPath(import.meta.url)) createServer(serve).listen(port,"127.0.0.1",()=>console.log("Lernraum auf http://"+host+"/"));
