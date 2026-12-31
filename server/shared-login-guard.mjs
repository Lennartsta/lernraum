import {createHmac} from "node:crypto";
const deadlineMs=650, fallbackMs=30_000;

export function createSharedLoginGuard({now=Date.now,onDegraded=()=>{}}={}) {
  let pausedUntil=0;
  let notifiedBadConfig=false;
  return async function waitBeforePasswordCheck(db,env,email,ip) {
    // A verified, canonical Vercel address comes from clientIp(). No "unknown"
    // key: without it a learner uses the existing local/Provider protections.
    if (env.LEARNING_SHARED_LOGIN_LIMIT!=="1" || !ip) return 0;
    const hex=env.LEARNING_SHARED_LOGIN_LIMIT_KEY;
    if (typeof hex!=="string" || !/^[0-9a-f]{64}$/i.test(hex)) {
      if (!notifiedBadConfig) { notifiedBadConfig=true; onDegraded(); }
      return 0;
    }
    if (now()<pausedUntil) return 0;
    const pair=createHmac("sha256",Buffer.from(hex,"hex"))
      .update("lernraum:login-guard:v1\0").update(JSON.stringify([email,ip])).digest("hex");
    try {
      const after=await db.rpc("lr_reserve_login_check",{p_pair_key:pair},{timeoutMs:deadlineMs});
      if (!Number.isInteger(after) || after<0 || after>900) throw new Error("Unusable login guard response");
      return after;
    } catch {
      // A limiter outage must not become an outage of the learning app. No
      // address, key, backend diagnostics or other user data in this warning.
      if (now()>=pausedUntil) { pausedUntil=now()+fallbackMs; onDegraded(); }
      return 0;
    }
  };
}
export const waitBeforePasswordCheck=createSharedLoginGuard({
  onDegraded:()=>console.warn("Shared password login guard unavailable; local and Auth limits remain in use.")
});
