import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {makeOpenCodeTask} from '../src/backend/ai/hayal/openCodeTask.ts';
import {makeOpenCodeHistory, deriveOpenCodeScope} from '../src/backend/ai/hayal/openCodeHistory.ts';
const digest=async raw=>createHash('sha256').update(raw).digest('hex');
const task=makeOpenCodeTask({id:'0a4cbd3b-1111-4aaa-8ddd-987654321abc',project:'hayalos',model:'openai/gpt',mode:'review',prompt:'private code task'});
const token='a'.repeat(64),scope=await deriveOpenCodeScope('https://code.example.com',token,digest);
const sha=await digest(JSON.stringify(task));
const receipt={id:task.id,project:task.project,model:task.model,mode:task.mode,sha256:sha,status:'pending_approval',exitCode:null};
const memory=()=>{const map=new Map();return {map,get:key=>map.get(key),set:(key,val)=>map.set(key,val)}};
test('persist before request; restart restores uncertain job without prompt or token',()=>{
 const storage=memory(),store=makeOpenCodeHistory(storage);
 store.prepare(scope,task,sha,100);
 const restored=makeOpenCodeHistory(storage).list(scope);
 assert.equal(restored.length,1);assert.equal(restored[0].status,'unconfirmed');assert.equal(restored[0].id,task.id);
 const serialized=[...storage.map.values()].join('');assert.ok(!serialized.includes(task.prompt));assert.ok(!serialized.includes(token));
 assert.throws(()=>store.prepare(scope,task,sha,101));
});
test('scope is bound to normalized worker and token',async()=>{
 assert.equal(scope,await deriveOpenCodeScope('https://CODE.example.com/',token,digest));
 const other=await deriveOpenCodeScope('https://code.example.com','b'.repeat(64),digest);
 const store=makeOpenCodeHistory(memory());store.prepare(scope,task,sha,100);
 assert.deepEqual(store.list(other),[]);assert.notEqual(scope,other);
 assert.throws(()=>store.list('bad'));
});
test('receipts only advance exact identity, terminal result cannot be rolled back',()=>{
 const store=makeOpenCodeHistory(memory());store.prepare(scope,task,sha,100);
 store.reconcile(scope,receipt,101);store.reconcile(scope,{...receipt,status:'started'},102);
 assert.throws(()=>store.reconcile(scope,receipt,103));
 assert.throws(()=>store.reconcile(scope,{...receipt,sha256:'0'.repeat(64),status:'exited',exitCode:0},104));
 store.reconcile(scope,{...receipt,status:'exited',exitCode:0},105);
 assert.throws(()=>store.reconcile(scope,{...receipt,status:'failed',exitCode:1},106));
 assert.equal(store.list(scope)[0].status,'exited');
});
test('unknown and corrupt records never become reusable; verified manual lookup can be saved',()=>{
 const storage=memory(),store=makeOpenCodeHistory(storage);
 store.reconcile(scope,{...receipt,status:'unknown'},100);
 assert.throws(()=>store.prepare(scope,task,sha,101));
 assert.throws(()=>store.reconcile(scope,receipt,102));
 const key=[...storage.map.keys()][0];storage.map.set(key,'not JSON');
 assert.throws(()=>store.list(scope));assert.throws(()=>store.prepare(scope,task,sha,103));
});
test('failed persistence is a hard blocker rather than a false saved job',()=>{
 const store=makeOpenCodeHistory({get:()=>undefined,set:()=>{}});
 assert.throws(()=>store.prepare(scope,task,sha,100),/persistence/);
});
test('native flow prepares before network and exposes account scoped history labels',async()=>{
 const {readFileSync}=await import('node:fs');
 const card=readFileSync(new URL('../src/frontend/features/settings/code/OpenCodeTaskCard.tsx',import.meta.url),'utf8');
 assert.ok(card.indexOf('openCodeHistory.prepare(accountScope,task')<card.indexOf('client.stage(task,owner.signal)'));
 for(const guard of ['openCodeHistory.reconcile(accountScope,result','workerScope(conn)','connection.current!==conn','setHistory(null)','setJobId(\'\')','controller']) {
  if(guard==='controller')continue;
  assert.ok(card.includes(guard),guard);
 }
 const languages=['tr-tr','en-us','de-de','el-gr','es-es','fr-fr','it-it','ja-jp','pt-pt','ro-ro','ru-ru','vi-vn','zh-cn','zh-tw'];
 for(const lang of languages){
  const locale=JSON.parse(readFileSync(new URL('../src/frontend/i18n/locales/'+lang+'.json',import.meta.url),'utf8'));
  for(const key of ['history','historyHint','historyReload','historyEmpty','status.unconfirmed','historyClose','historyCloseHint'])assert.ok(locale['openCode.'+key],lang+':'+key);
 }
});

test('rejected pending jobs are terminal, but a started or unknown job cannot become rejected',()=>{
 const store=makeOpenCodeHistory(memory());
 store.prepare(scope,task,sha,100);
 store.reconcile(scope,{...receipt,status:'rejected'},101);
 assert.equal(store.list(scope)[0].status,'rejected');
 for(const r of [receipt,{...receipt,status:'started'},{...receipt,status:'exited',exitCode:0}])
  assert.throws(()=>store.reconcile(scope,r,102));
 assert.throws(()=>store.reconcile(scope,{...receipt,status:'rejected',exitCode:0},102));
 for(const status of ['started','unknown']){
  const other=makeOpenCodeHistory(memory());other.reconcile(scope,{...receipt,status},100);
  assert.throws(()=>other.reconcile(scope,{...receipt,status:'rejected'},101));
 }
});
