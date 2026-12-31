// A revision describes content, not presence. Only the matching room/account
// can receive a delta; equal revisions may still carry attendance updates.
export function nextRoomSnapshot(current, incoming) {
  if (!current || !incoming || incoming.code !== current.code || incoming.viewerId !== current.viewerId ||
      !Number.isSafeInteger(incoming.revision) || incoming.revision < current.revision ||
      (incoming.revision === current.revision && incoming.now < current.now)) return null;
  if (!incoming.unchanged) return incoming;
  if (incoming.revision !== current.revision || !Array.isArray(incoming.members)) return null;
  const old = new Map(current.members.map(m=>[m.accountId,m]));
  return {...current,now:incoming.now,hostCanBeTaken:incoming.hostCanBeTaken ?? current.hostCanBeTaken,members:incoming.members.map(m=>({...old.get(m.accountId),...m}))};
}
export function createRoomPoll({active,read,apply,fail,live=()=>false,clock=Date.now}) {
  let busy=false, next=0, delay=0;
  return async function poll(force=false) {
    if (busy || !active() || (!force && clock()<next)) return;
    busy=true;
    try {
      const room=await read();
      if (!active()) return;
      if (room?.isMember===false) throw Object.assign(new Error("Du bist nicht mehr an diesem Tisch."),{status:403});
      delay=apply(room) || live() ? 0 : Math.min(8000,(delay || 1200)*2);
    } catch (e) {
      delay=Math.min(12000,(delay || 2400)*2);
      if (active()) fail(e);
    } finally { busy=false;next=clock()+delay; }
  };
}
