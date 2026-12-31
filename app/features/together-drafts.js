// Device/tab-local drafts, never sent with account sync. Include the run and
// round so switching accounts, reopening the room or a new turn cannot reuse
// the previous answer. Keep only a handful of drafts for the room lifetime.
const KEY="lernraum-together-drafts-v1", TTL=12*60*60*1000;
export function roomDraftKey(room) {
  if(!room?.viewerId || room.state?.phase!=="active") return null;
  const step=room.package?.[room.state.stepIndex];
  if(!step)return null;
  return JSON.stringify([room.viewerId,room.code,room.state.startedAt,step.id,room.state.stepStates?.[step.id]?.round ?? 1]);
}
export function draftShelf(storage,now=Date.now) {
  function read() {
    try{return Object.fromEntries(Object.entries(JSON.parse(storage?.getItem(KEY)||"{}")).filter(([,v])=>v?.at+TTL>now()));}
    catch{return {};}
  }
  return {
    get:key=>key ? read()[key]?.values ?? {} : {},
    set(key,values) {
      if(!key)return false;
      const shelf=read();
      shelf[key]={at:now(),values};
      try {
        storage.setItem(KEY,JSON.stringify(Object.fromEntries(Object.entries(shelf).sort((a,b)=>b[1].at-a[1].at).slice(0,12))));
        return true;
      } catch{return false;}
    }
  };
}
