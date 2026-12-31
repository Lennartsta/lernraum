// Local, short-lived failure window in one function process. No clear-text identifiers in
// storage/logs. Shared throttling, when enabled, is guarded separately.
import {createHmac,randomBytes} from "node:crypto";
import {isIP} from "node:net";
const windowMs=15*60*1000, limit=8;
export function clientIp(request, env=process.env) {
  // A local or custom host does not share the Vercel proxy trust boundary.
  if (env.VERCEL !== "1") return "";
  const raw=request.headers["x-vercel-forwarded-for"];
  if (typeof raw!=="string") return "";
  const address=raw.trim();
  if (address.includes("%")) return "";
  const version=isIP(address);
  return version===6 ? new URL("http://["+address+"]/").hostname.slice(1,-1) : version===4 ? address : "";
}
export function normalizedRetryAfter(value,now=Date.now()){
  const raw=typeof value==="string" ? value.trim() : "";
  if (/^\d{1,8}$/.test(raw)) return Math.max(1,Math.min(86_400,Number(raw)));
  // Standard IMF-fixdate only; Date.parse also accepts unrelated loose formats.
  if (!/^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(raw)) return 60;
  const time=Date.parse(raw);
  return Number.isFinite(time) ? Math.max(1,Math.min(86_400,Math.ceil((time-now)/1000))) : 60;
}
export function createLoginThrottle({secret=randomBytes(32),capacity=5000,maxPending=128}={}) {
  const entries=new Map();
  const pending=new Set();
  function key(type,raw){return type+":"+createHmac("sha256",secret).update(raw).digest("base64url");}
  function identifiers(email) {return {subject:key("user",String(email).trim().toLowerCase())};}
  function get(id,now,create=false) {
    if(!id)return null;
    let v=entries.get(id);
    if(v && now>=v.until){entries.delete(id);v=undefined;}
    if(!v && create){
      // Insertion order is window-start order. Evict one oldest record at a time,
      // not every active restriction when one new identifier appears.
      while(entries.size>=capacity && entries.size) entries.delete(entries.keys().next().value);
      v={until:now+windowMs,count:0};entries.set(id,v);
    }
    return v;
  }
  function retryAfter({subject},now=Date.now()) {
    const entry=get(subject,now);
    return entry && entry.count>=limit ? Math.ceil((entry.until-now)/1000) : 0;
  }
  function note({subject},now=Date.now()){
    const principal=get(subject,now,true);
    principal.count=Math.min(limit,principal.count+1);
  }
  // Never deny this local request solely because other accounts share its network.
  function begin({subject}) {
    // At most one password verification per account at a time in this process;
    // a healthy neighbouring account is unaffected on shared networks.
    if(pending.has(subject)||pending.size>=maxPending)return null;
    pending.add(subject);
    return () => pending.delete(subject);
  }
  return {identifiers,retryAfter,note,begin};
}
export const localLoginThrottle=createLoginThrottle();
