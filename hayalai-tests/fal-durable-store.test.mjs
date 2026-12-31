import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {FalDurableStore} from '../server/hayalai/falDurableStore.mjs';
import {FalVideoController,FAL_MODEL} from '../src/backend/ai/hayal/falVideoServer.ts';
import {makeFalProxy} from '../src/backend/ai/hayal/falVideoProxy.ts';
const req={taskId:'job-1',accountRef:'owner',prompt:'Paper boats at sunrise'};
const consent=(r=req)=>({...r,model:FAL_MODEL,duration:5,aspect:'16:9',audio:false,maxCents:35,confirmed:true,providerBudgetVerified:true,expiresAt:Date.now()+60000});
const state={taskId:req.taskId,accountRef:req.accountRef,model:FAL_MODEL,reservedCents:35,state:'submitting',nextPollAt:0};
function fixture(t){const dir=mkdtempSync(join(tmpdir(),'hayal-fal-'));const path=join(dir,'jobs.sqlite');const a=new FalDurableStore(path),b=new FalDurableStore(path);t.after(()=>{a.close();b.close();rmSync(dir,{recursive:true,force:true})});return {a,b,path}}
test('approval consumption is durable and bound to exact account, task, prompt',async t=>{const {a,b,path}=fixture(t);a.recordVerifiedApproval('approval-1',consent());assert.equal(await b.consumeApproval('other','approval-1', {...req,accountRef:'other'}),null);assert.equal(await b.consumeApproval('owner','approval-1',{...req,prompt:'changed'}),null);assert.equal(await b.consumeApproval('owner','approval-1',{...req,taskId:'different'}),null);const matches=await Promise.all([a.consumeApproval('owner','approval-1', req),b.consumeApproval('owner','approval-1',req)]);assert.equal(matches.filter(Boolean).length,1);assert.equal(matches.find(Boolean).prompt,req.prompt);const c=new FalDurableStore(path);try{assert.equal(await c.consumeApproval('owner','approval-1',req),null)}finally{c.close()}const db=new DatabaseSync(path,{readOnly:true});try{const row=db.prepare('SELECT * FROM approvals').get();assert(!JSON.stringify(row).includes(req.prompt));assert.throws(()=>a.recordVerifiedApproval('approval-1',consent()));}finally{db.close()}});
test('rejects expired, unverified and changed-price approvals',async t=>{const {a}=fixture(t);for(const c of [{...consent(),expiresAt:Date.now()-1},{...consent(),providerBudgetVerified:false},{...consent(),maxCents:36},{...consent(),confirmed:false}])assert.throws(()=>a.recordVerifiedApproval('x',c));assert.equal(await a.consumeApproval('owner','x',req),null)});
test('exclusive database task lock prevents overlap and enforces scope',async t=>{const {a,b}=fixture(t);await assert.rejects(a.write(state));let release;const hold=new Promise(r=>release=r);let began;const started=new Promise(r=>began=r);const first=a.withTask(req.taskId,async()=>{await a.write(state);began();await hold;assert.equal((await a.read(req.taskId)).state,'submitting')});await started;await assert.rejects(b.withTask(req.taskId,async()=>assert.fail('overlap')));await assert.rejects(a.withTask('other-task',async()=>{await a.write(state)}));release();await first;await b.withTask(req.taskId,async()=>assert.equal((await b.read(req.taskId)).accountRef,'owner'))});
test('failed callback releases lock but keeps write; provider POST never repeats',async t=>{const {a,b}=fixture(t);await assert.rejects(a.withTask(req.taskId,async()=>{await a.write(state);throw Error('process callback')}));let n=0;const c=new FalVideoController(b,async()=>{n++;throw Error('unexpected')},async()=>{throw Error('key')});const r=await c.submit(req,consent());assert.equal(r.state,'uncertain');assert.equal(n,0);assert.equal((await c.submit(req,consent())).state,'uncertain');assert.equal(n,0)});
test('persistent lock left by crashed owner fails closed after reopen',async t=>{const {a,b,path}=fixture(t);const db=new DatabaseSync(path);db.prepare('INSERT INTO task_locks(task_id,owner_token) VALUES (?,?)').run(req.taskId,'fixture-dead-owner');db.close();await assert.rejects(a.withTask(req.taskId,async()=>assert.fail('should not unlock')));await assert.rejects(b.withTask(req.taskId,async()=>assert.fail('should not unlock')))});
test('durable action rate limit shared by instances; account and operation independent',async t=>{const {a,b}=fixture(t);for(let i=0;i<3;i++)assert.equal(await (i%2?a:b).allow('owner','submit'),true);assert.equal(await b.allow('owner','submit'),false);assert.equal(await b.allow('other','submit'),true);assert.equal(await a.allow('owner','poll'),true);assert.equal(await a.allow('owner','unknown'),false)});
test('real proxy with durable adapter uses one exact approval and one provider POST',async t=>{const {a,b}=fixture(t);a.recordVerifiedApproval('approval-1',consent());let n=0;const controller=new FalVideoController(b,async()=>{n++;return new Response(null,{status:422})},async()=> 'fixture-key');const proxy=makeFalProxy({authenticate:async x=>x==='fixture-session'?{accountRef:'owner'}:null,allow:a.allow.bind(a),consumeApproval:a.consumeApproval.bind(a),controller});const request=()=>new Request('https://example.invalid/v1/video/submit',{method:'POST',headers:{Authorization:'Bearer fixture-session','Content-Type':'application/json'},body:JSON.stringify({taskId:req.taskId,prompt:req.prompt,approvalId:'approval-1'})});assert.equal((await proxy(request())).status,200);assert.equal((await proxy(request())).status,409);assert.equal(n,1)});

test('checkpoint identity, transition and private-field boundaries enforced',async t=>{const {a,b}=fixture(t);await a.withTask(req.taskId,async()=>{await assert.rejects(a.write({...state,state:'rejected'}));await assert.rejects(a.write({...state,prompt:req.prompt}));await a.write(state);await assert.rejects(a.write({...state,accountRef:'other',state:'uncertain'}));await assert.rejects(a.write({...state,state:'accepted',jobId:'not-valid',statusUrl:'https://example.invalid',resultUrl:'https://example.invalid'}));await a.write({...state,state:'uncertain'});await assert.rejects(a.write(state))});await b.withTask(req.taskId,async()=>assert.equal((await b.read(req.taskId)).state,'uncertain'))});
test('escaped asynchronous work cannot access released task scope',async t=>{const {a}=fixture(t);let wake;const gate=new Promise(r=>wake=r);let late;await a.withTask(req.taskId,async()=>{await a.write(state);late=gate.then(()=>a.read(req.taskId))});wake();await assert.rejects(late)});

test('accepted task finishes through reopened store with account guard and no credential on output',async t=>{const {a,b,path}=fixture(t);let now=1000,posts=0;const id='764cabcf-b745-4b3e-ae38-1200304cf45b',base='https://queue.fal.run/fal-ai/kling-video/requests/'+id,cdn='https://v3b.fal.media/files/a/b/movie.mp4';const json=x=>new Response(JSON.stringify(x),{headers:{'content-type':'application/json'}});const f=async(u,i)=>{if(i.method==='POST'){posts++;return json({request_id:id,status_url:base+'/status',response_url:base,status:'IN_QUEUE'})}if(u.endsWith('/status'))return json({request_id:id,status:'COMPLETED'});if(u===cdn){assert.equal(i.headers.Authorization,undefined);return new Response(Uint8Array.from([0,0,0,8,102,116,121,112]),{headers:{'content-type':'video/mp4'}})}return json({video:{url:cdn,content_type:'video/mp4'}})};const original=new FalVideoController(a,f,async()=> 'fixture:key',()=>now);assert.equal((await original.submit(req,consent())).state,'accepted');const reloaded=new FalDurableStore(path);try{const c=new FalVideoController(reloaded,f,async()=> 'fixture:key',()=>now);now+=5000;await assert.rejects(c.poll(req.taskId,'wrong'));assert.equal((await c.poll(req.taskId,req.accountRef)).state,'completed');now+=5000;assert.equal((await c.download(req.taskId,req.accountRef)).byteLength,8);assert.equal((await c.submit(req,consent())).state,'completed');assert.equal(posts,1)}finally{reloaded.close()}});
test('task history survives restart, is account scoped, paginated and contains no provider locators',async t=>{
 const {a,b,path}=fixture(t),other={...state,taskId:'a-other',accountRef:'other'},one={...state,taskId:'b-owner'},two={...state,taskId:'c-owner'};
 for(const x of [other,one,two])await a.withTask(x.taskId,async()=>{await a.write(x);await a.write({...x,state:'uncertain'})});
 const reopened=new FalDurableStore(path);
 try{
  const page=await reopened.listTasks('owner','',1);
  assert.deepEqual(page,{tasks:[{taskId:'b-owner',state:'uncertain',reservedCents:35,nextPollAt:0,outputAvailable:false}],nextCursor:'b-owner'});
  assert.deepEqual(await b.listTasks('owner',page.nextCursor,1),{tasks:[{taskId:'c-owner',state:'uncertain',reservedCents:35,nextPollAt:0,outputAvailable:false}],nextCursor:null});
  assert.deepEqual(await b.listTasks('missing','',20),{tasks:[],nextCursor:null});
  await assert.rejects(b.listTasks('owner','/bad',20));await assert.rejects(b.listTasks('owner','',101));
 }finally{reopened.close()}
});
test('history proxy derives own account, accepts fixed page cursor, fails closed on extra fields and unavailable history',async t=>{
 const {a}=fixture(t);await a.withTask(state.taskId,async()=>{await a.write(state);await a.write({...state,state:'uncertain'})});
 let providerCalls=0;
 const deps={authenticate:async x=>x==='fixture-session'?{accountRef:'owner'}:null,allow:a.allow.bind(a),consumeApproval:a.consumeApproval.bind(a),listTasks:a.listTasks?.bind(a),controller:{submit:async()=>{providerCalls++},poll:async()=>{providerCalls++},download:async()=>{providerCalls++}}};
 const proxy=makeFalProxy(deps),request=(body,auth='fixture-session')=>new Request('https://fixture.invalid/v1/video/history',{method:'POST',headers:{authorization:'Bearer '+auth,'content-type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await proxy(request({cursor:''},'wrong'))).status,401);
 assert.equal((await proxy(request({cursor:'',accountRef:'other'}))).status,400);
 const r=await proxy(request({cursor:''}));assert.equal(r.status,200);assert.deepEqual(await r.json(),{tasks:[{taskId:'job-1',state:'uncertain',reservedCents:35,nextPollAt:0,outputAvailable:false}],nextCursor:null});
 assert.equal((await makeFalProxy({...deps,listTasks:undefined})(request({cursor:''}))).status,409);
 assert.equal(providerCalls,0);
});
test('history rate is separate from poll and shared by both processes',async t=>{
 const {a,b}=fixture(t);for(let i=0;i<20;i++)assert.equal(await (i%2?a:b).allow('owner','history'),true);
 assert.equal(await a.allow('owner','history'),false);assert.equal(await b.allow('other','history'),true);assert.equal(await b.allow('owner','poll'),true);
});
test('accepted or completed history never exposes private account, locator, model or provider job id',async t=>{
 const {a}=fixture(t),jobId='764cabcf-b745-4b3e-ae38-1200304cf45b',root='https://queue.fal.run/fal-ai/kling-video/requests/'+jobId;
 await a.withTask(state.taskId,async()=>{await a.write(state);await a.write({...state,state:'accepted',jobId,statusUrl:root+'/status',resultUrl:root});await a.write({...state,state:'completed',jobId,statusUrl:root+'/status',resultUrl:root,outputAvailable:true})});
 assert.deepEqual(await a.listTasks(req.accountRef),{tasks:[{taskId:state.taskId,state:'completed',reservedCents:35,nextPollAt:0,outputAvailable:true}],nextCursor:null});
});
