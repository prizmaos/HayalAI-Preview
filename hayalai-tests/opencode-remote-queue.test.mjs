import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync,readdirSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {makeOpenCodeTask} from '../src/backend/ai/hayal/openCodeTask.ts';
import {createOpenCodeGateway} from '../server/hayalai/openCodeGateway.mjs';
import {createOpenCodeClient,sameOpenCodeIdentity} from '../src/backend/ai/hayal/openCodeClient.ts';
const token='a'.repeat(64);
const id=i=>'0a4cbd3b-1111-4aaa-8ddd-'+i.toString(16).padStart(12,'0');
const raw=(i,project='hayalos')=>JSON.stringify(makeOpenCodeTask({id:id(i),project,model:'openai/gpt',mode:'review',prompt:'PRIVATE PROMPT '+i}));
const hash=s=>createHash('sha256').update(s).digest('hex');
function setup(t){
 const root=mkdtempSync(join(tmpdir(),'hayal-queue-api-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const incoming=join(root,'jobs'),state=join(root,'state');mkdirSync(incoming);mkdirSync(state);
 const config={token,incomingDir:incoming,stateDir:state,projects:['hayalos'],models:['openai/gpt']};
 const handle=createOpenCodeGateway(config);
 const client=createOpenCodeClient('https://worker.example.com',token,(url,init)=>handle(new Request(url,init)));
 return {handle,client,incoming,state};
}
const req=(path,auth=token,method='GET')=>new Request('http://127.0.0.1'+path,{method,headers:{authorization:'Bearer '+auth}});
test('remote queue requires authentication and strict bounded query; no execution/cancel route',async t=>{
 const f=setup(t);
 assert.equal((await f.handle(req('/v1/code/jobs','wrong'))).status,401);
 for(const q of ['?limit=0','?limit=11','?limit=01','?limit=1&limit=2','?cursor=broken','?foo=1','?cursor='+id(1)+'&cursor='+id(2)])assert.equal((await f.handle(req('/v1/code/jobs'+q))).status,400,q);
 assert.equal((await f.handle(req('/v1/code/jobs/'+id(1)+'/run'))).status,404);
 assert.equal((await f.handle(req('/v1/code/jobs/'+id(1)+'/cancel',token,'POST'))).status,404);
 assert.deepEqual(readdirSync(f.incoming),[]);assert.deepEqual(readdirSync(f.state),[]);
});
test('real gateway/client queue pages exact identities; corrupt/revoked/orphaned rows have no raw metadata',async t=>{
 const f=setup(t);
 for(let i=1;i<=13;i++)writeFileSync(join(f.incoming,id(i)+'.json'),raw(i,i===12?'revoked':'hayalos'));
 writeFileSync(join(f.state,id(2)+'.json'),JSON.stringify({id:id(2),project:'hayalos',model:'openai/gpt',mode:'review',sha256:hash(raw(2)),status:'exited',exitCode:0}));
 writeFileSync(join(f.state,id(11)+'.jsonl'),'RAW SECRET OUTPUT');
 writeFileSync(join(f.incoming,id(13)+'.json'),'malformed PRIVATE PROMPT');
 const first=await f.client.list(null,10);
 assert.equal(first.items.length,10);assert.equal(first.nextCursor,id(10));assert.equal(first.items[1].status,'exited');
 assert.equal(first.items[1].sha256,hash(raw(2)));assert.deepEqual(first.items.map(x=>x.id),Array.from({length:10},(_,i)=>id(i+1)));
 const second=await f.client.list(first.nextCursor,10);
 assert.deepEqual(second.items,[11,12,13].map(i=>({id:id(i),status:'blocked'})));assert.equal(second.nextCursor,null);
 assert.ok(!JSON.stringify([first,second]).includes('PRIVATE PROMPT'));assert.ok(!JSON.stringify([first,second]).includes('RAW SECRET'));assert.ok(!JSON.stringify(second).includes('revoked'));assert.ok(!JSON.stringify([first,second]).includes(token));
 assert.equal(readdirSync(f.state).length,2);
 for(const i of [11,12,13])assert.equal((await f.handle(req('/v1/code/jobs/'+id(i)))).status,409);
 await assert.rejects(()=>f.client.status(id(11)));

});
test('client rejects malformed page metadata, repeated/non-advancing cursors, wrong status and unexpected data',async()=>{
 const ok={id:id(2),project:'hayalos',model:'openai/gpt',mode:'review',sha256:hash(raw(2)),status:'pending_approval',exitCode:null};
 for(const value of [
  {items:[ok],nextCursor:id(2)}, // short page must be terminal
  {items:[ok,ok],nextCursor:null},
  {items:[{...ok,prompt:'secret'}],nextCursor:null},
  {items:[{id:id(1),status:'blocked',reason:'private'}],nextCursor:null},
  {items:[{...ok,status:'unknown',exitCode:0}],nextCursor:null},
  {items:[ok],nextCursor:null,token:'bad'}
 ]){
  const c=createOpenCodeClient('https://worker.example.com',token,async()=>Response.json(value));
  await assert.rejects(()=>c.list(null,2));
 }
 const c=createOpenCodeClient('https://worker.example.com',token,async()=>Response.json({items:[ok],nextCursor:null}));
 await assert.rejects(()=>c.list(id(2),2));
 assert.equal(sameOpenCodeIdentity(ok,{...ok,status:'started'}),true);
 assert.equal(sameOpenCodeIdentity(ok,{...ok,model:'wrong/model'}),false);
});
test('queue transport rejects oversized body, wrong URL and invalid arguments before fetch',async()=>{
 let calls=0;
 const client=createOpenCodeClient('https://worker.example.com',token,async()=>{calls++;return new Response('x'.repeat(8193));});
 await assert.rejects(()=>client.list(null,11));assert.equal(calls,0);
 await assert.rejects(()=>client.list(null,10));assert.equal(calls,1);
 const redirect=createOpenCodeClient('https://worker.example.com',token,async()=>({redirected:true,url:'https://other.example.com/',ok:true}));
 await assert.rejects(()=>redirect.list(null,10));
});
test('native remote queue is explicit, scoped, read-only until separate status check and translated',async()=>{
 const {readFileSync}=await import('node:fs');
 const text=readFileSync(new URL('../src/frontend/features/settings/code/OpenCodeTaskCard.tsx',import.meta.url),'utf8');
 for(const x of ['client.list(cursor,10,owner.signal)','onPress={()=>loadRemoteQueue(null)}','setRemotePage(null)','connection.current===conn','connection.current!==renderedConnection','row.status===\'blocked\'','sameOpenCodeIdentity(known,result)','onPress={()=>selectJob(row)}'])assert.ok(text.includes(x),x);
 const select=text.slice(text.indexOf(' const selectJob='),text.indexOf(' const exportTask='));
 assert.ok(!/client\.|reconcile\(|stage\(/.test(select)); // selection binds identity only, no write/fetch
 for(const lang of ['tr-tr','en-us','de-de','el-gr','es-es','fr-fr','it-it','ja-jp','pt-pt','ro-ro','ru-ru','vi-vn','zh-cn','zh-tw']){
  const locale=JSON.parse(readFileSync(new URL('../src/frontend/i18n/locales/'+lang+'.json',import.meta.url),'utf8'));
  for(const key of ['queueTitle','queueHint','queueRefresh','queueError','queueEmpty','queueBlocked'])assert.ok(locale['openCode.'+key],lang+':'+key);
 }
});
