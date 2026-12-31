import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TaskRouter, InMemoryCheckpointStore, classifyQuota, selectCandidates } from '../src/backend/ai/hayal/taskRouter.ts'
const candidate=(id,provider,modality,extra={})=>({id,provider,model:id,modality,price:'free',capabilities:[modality],quotaPool:provider,verifiedFree:true,...extra})
const a=candidate('a','p1','code'),b=candidate('b','p2','code'),c=candidate('c','p3','video')
const context={taskId:'task-001',checkpointRef:'conversation:001:turn:01',modality:'code',sensitivity:'public',consentedProviders:['p1','p2','p3'],maxAttempts:3,paidApproval:null}
const quota={kind:'quota-rejected',httpStatus:429}
test('only explicit structured provider quota qualifies; no auth/safety/timeout or partial accepted fallback',()=>{
 assert.equal(classifyQuota(quota),true)
 for(const err of [{kind:'auth',httpStatus:401},{kind:'auth',httpStatus:403},{kind:'timeout'},{kind:'unknown'},{kind:'quota-rejected',httpStatus:429,accepted:true},{kind:'quota-rejected',httpStatus:402},{kind:'quota-rejected',httpStatus:429,global:true},{kind:'quota-rejected',httpStatus:429,jobId:'job-1'}])assert.equal(classifyQuota(err),false)
})
test('same task capability, known free, consent and distinct quota pools; paid only exact approved budget',()=>{
 const wrong=candidate('wrong','p4','chat'),same=candidate('same','p1','code'),privateOne=candidate('private','p5','code')
 const paid=candidate('paid','p2','code',{price:'paid',verifiedFree:false,maxCostMicros:8})
 assert.deepEqual(selectCandidates(context,[paid,c,wrong,a,b,same,privateOne]).map(x=>x.id),['a','b','same'])
 const approved={...context,paidApproval:{candidateIds:['paid'],maxCostMicros:10,expiresAt:Date.now()+10000}}
 assert.deepEqual(selectCandidates(approved,[paid,a,b]).map(x=>x.id),['a','b','paid'])
 assert.deepEqual(selectCandidates({...context,sensitivity:'private'},[a,b]).map(x=>x.id),[])
})
test('code quota rejection switches provider, preserves checkpoint, no same pool retry or duplicate successful execution',async()=>{
 const store=new InMemoryCheckpointStore();let call=[]
 const router=new TaskRouter(store,{
 p1:{run:async (r)=>{call.push(r);return quota}},
 p2:{run:async (r)=>{call.push(r);return {kind:'completed',resultRef:'local-result:1'}}}
 })
 const result=await router.run(context,[a,candidate('same','p1','code'),b])
 assert.equal(result.state,'complete');assert.equal(result.resultRef,'local-result:1')
 assert.equal(call.length,2);assert.equal(call[0].checkpointRef,call[1].checkpointRef);assert.equal(call[0].taskId,call[1].taskId)
 assert.equal(call[1].candidate.id,'b');await router.run(context,[a,b]);assert.equal(call.length,2)
})
test('partial accepted response, unknown timeout and auth stop without fallback',async()=>{
 for(const response of [{kind:'accepted-partial',resultRef:'local:partial'},{kind:'unknown',httpStatus:504},{kind:'auth',httpStatus:401}]){
  let count=0;const r=new TaskRouter(new InMemoryCheckpointStore(),{p1:{run:async()=>response},p2:{run:async()=>{count++;return {kind:'completed',resultRef:'bad'}}}})
  const out=await r.run(context,[a,b]);assert.notEqual(out.state,'complete');assert.equal(count,0)
 }
})
test('video accepted job persists provider/id; resume polls same job only, never submits duplicate',async()=>{
 const v1=candidate('v1','p1','video',{supportsIdempotency:true}),v2=candidate('v2','p2','video',{supportsIdempotency:true})
 const ctx={...context,taskId:'video-001',checkpointRef:'local-video-prompt:01',modality:'video'}
 let submits=0,polls=0,other=0
 const r=new TaskRouter(new InMemoryCheckpointStore(),{p1:{submit:async()=>{submits++;return {kind:'accepted-job',jobId:'job-v1'}},poll:async job=>{polls++;assert.equal(job,'job-v1');return polls===1?{kind:'pending'}:{kind:'completed',resultRef:'video-local:01'}}},p2:{submit:async()=>{other++;return quota},poll:async()=>({kind:'pending'})}})
 assert.equal((await r.run(ctx,[v1,v2])).state,'accepted')
 assert.equal((await r.run(ctx,[v1,v2])).state,'accepted')
 assert.equal((await r.run(ctx,[v1,v2])).state,'complete');assert.equal(submits,1);assert.equal(other,0)
})
test('video submit ambiguous/exception preserves uncertain state, never submits any other job',async()=>{
 const ctx={...context,taskId:'video-002',modality:'video'}
 const v1=candidate('v1','p1','video',{supportsIdempotency:true}),v2=candidate('v2','p2','video',{supportsIdempotency:true});let n=0
 const r=new TaskRouter(new InMemoryCheckpointStore(),{p1:{submit:async()=>{n++;throw Error('connection lost')},poll:async()=>({kind:'pending'})},p2:{submit:async()=>{n++;return quota},poll:async()=>({kind:'pending'})}})
 assert.equal((await r.run(ctx,[v1,v2])).state,'uncertain');assert.equal((await r.run(ctx,[v1,v2])).state,'uncertain');assert.equal(n,1)
})
test('video 429 before acceptance may switch only to verified video idempotent candidate',async()=>{
 const ctx={...context,taskId:'video-003',modality:'video'}
 const v1=candidate('v1','p1','video',{supportsIdempotency:true}),v2=candidate('v2','p2','video',{supportsIdempotency:true});let keys=[]
 const r=new TaskRouter(new InMemoryCheckpointStore(),{p1:{submit:async r=>{keys.push(r.idempotencyKey);return quota},poll:async()=>({kind:'pending'})},p2:{submit:async r=>{keys.push(r.idempotencyKey);return {kind:'accepted-job',jobId:'job-2'}},poll:async()=>({kind:'pending'})}})
 const out=await r.run(ctx,[v1,b,v2]);assert.equal(out.state,'accepted');assert.equal(out.provider,'p2');assert.equal(keys.length,2);assert.notEqual(keys[0],keys[1])
})
test('unavailable adapter/unsupported video no fake support and no submit',async()=>{
 const ctx={...context,taskId:'video-004',modality:'video'};const r=new TaskRouter(new InMemoryCheckpointStore(),{})
 assert.equal((await r.run(ctx,[candidate('v','p1','video')])).state,'blocked')
})
test('paid budget reservation persists and excludes unauthorised paid candidates',async()=>{
 const p=candidate('paid','p2','code',{price:'paid',verifiedFree:false,maxCostMicros:6})
 const ctx={...context,taskId:'paid-001',paidApproval:{candidateIds:['paid'],maxCostMicros:10,expiresAt:Date.now()+10000}}
 const s=new InMemoryCheckpointStore();const r=new TaskRouter(s,{p1:{run:async()=>quota},p2:{run:async()=>({kind:'completed',resultRef:'paid:result'})}})
 const out=await r.run(ctx,[a,p]);assert.equal(out.reservedPaidMicros,6)
})
test('structured upstream boundary rejects guessed message text or forbidden mixed status',async()=>{
 const {isStructuredQuotaRejection}=await import('../src/backend/ai/hayal/taskRouter.ts')
 assert.equal(isStructuredQuotaRejection({diagnostics:[{error:{status:429,code:'RATE_LIMITED'}}]}),true)
 assert.equal(isStructuredQuotaRejection({message:'429 quota exceeded'}),false)
 assert.equal(isStructuredQuotaRejection({status:401,cause:{status:429}}),false)
 assert.equal(isStructuredQuotaRejection({status:429,accepted:true}),false)
})

test('quota rejects provider even if another model or account uses different pool label',async()=>{
 const other=candidate('same-new-account','p1','code',{quotaPool:'another-account'});
 let call=[];
 const router=new TaskRouter(new InMemoryCheckpointStore(),{
 p1:{run:async r=>{call.push(r.candidate.id);return quota}},
 p2:{run:async r=>{call.push(r.candidate.id);return {kind:'completed',resultRef:'safe:result'}}}
 });
 const out=await router.run(context,[a,other,b]);
 assert.equal(out.state,'complete');
 assert.deepEqual(call,['a','b']);
 assert.deepEqual(out.exhaustedProviders,['p1']);
})
test('restored pending checkpoint cannot retry previously exhausted provider or shared quota pool',async()=>{
 const store=new InMemoryCheckpointStore();
 await store.write({taskId:context.taskId,checkpointRef:context.checkpointRef,modality:'code',state:'pending',sensitivity:'public',attempts:1,attemptedIds:['a'],exhaustedPools:['p1'],exhaustedProviders:['p1'],reservedPaidMicros:0,provider:'p1',candidate:a,idempotencyKey:'hayal:'+context.taskId+':1:a',reason:'provider quota rejected before acceptance'});
 const same=candidate('other-key','p1','code',{quotaPool:'other-key'});
 const shared=candidate('shared-pool','p2','code',{quotaPool:'p1'});
 let seen=[];
 const router=new TaskRouter(store,{p1:{run:async r=>{seen.push(r.candidate.id);return quota}},p2:{run:async r=>{seen.push(r.candidate.id);return {kind:'completed',resultRef:'local:result'}}}});
 const out=await router.run(context,[same,shared,b]);
 assert.equal(out.state,'complete');
 assert.deepEqual(seen,['b']);
})
test('legacy pending checkpoint without provider exhaustion proof fails closed rather than rotate credentials',async()=>{
 const store=new InMemoryCheckpointStore();
 await store.write({taskId:context.taskId,checkpointRef:context.checkpointRef,modality:'code',state:'pending',sensitivity:'public',attempts:1,attemptedIds:['a'],exhaustedPools:['p1'],reservedPaidMicros:0,provider:'p1',candidate:a,idempotencyKey:'hayal:'+context.taskId+':1:a',reason:'provider quota rejected before acceptance'});
 let n=0;
 const router=new TaskRouter(store,{p2:{run:async()=>{n++;return {kind:'completed',resultRef:'local:result'}}}});
 assert.equal((await router.run(context,[b])).state,'blocked');
 assert.equal(n,0);
})
