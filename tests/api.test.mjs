import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { createApi } from "../server/api.mjs";
import { upgradeState } from "../app/core/learning-engine.js";

test("Zugriffsprüfung, Revision, paralleles Schreiben und privater Gerätestand",async()=>{
  const host="raum.example", origin="https://"+host;
  const rows=new Map();
  const db={async table(name,filter,options={}) {
    assert.equal(name,"lr_progress");
    const id=options.body?.account_id ?? filter.account_id.slice(3);
    const row=rows.get(id);
    if(options.method==="POST" && row) return [];
    if(options.method==="PATCH" && filter.revision!=="eq."+row?.revision) return [];
    if(options.body) rows.set(id,options.body);
    return rows.has(id)?[rows.get(id)]:[];
  }};
  let user=null;
  const api=createApi({db,origin,authenticate:async()=>user});
  const request=(body,source=origin)=>api(Object.assign(Readable.from(body?[Buffer.from(JSON.stringify(body))]:[]),{
    method:body?"PUT":"GET",url:"/api/progress",headers:{host,origin:source,"content-type":"application/json","x-lernraum-sync":"4"}
  }));
  assert.equal((await request()).status,401);
  user={active:true,account_id:"one"};
  const payload={account:"one",revision:0,state:{...upgradeState({}),_deviceDraft:"private"}};
  assert.equal((await request(payload,"https://other.example")).status,403);
  assert.equal((await request(payload)).status,200);
  assert.equal((await request(payload)).status,409);
  const read=await (await request()).json();
  assert.equal(read.revision,1);assert.ok(!("_deviceDraft" in read.state));
  assert.equal((await request({...payload,revision:1})).status,200);
  user={active:true,account_id:"two"};
  assert.equal((await request(payload)).status,409);
  assert.equal((await (await request()).json()).state,null);
});
