import assert from 'node:assert/strict';
import {test} from 'node:test';
import {TaskRouter,InMemoryCheckpointStore,isStructuredQuotaRejection,selectCandidates,validateStoredCheckpoint} from '../src/backend/ai/hayal/taskRouter.ts';
import {createVideoConsentGate,validateVideoCheckpoint} from '../src/backend/ai/hayal/videoStudioPolicy.ts';
const ctx={taskId:'job-1',checkpointRef:'turn:1',modality:'code',sensitivity:'private',consentedProviders:['p1','p2'],maxAttempts:2,paidApproval:null};
const c=(id,provider)=>({id,provider,model:id,modality:'code',capabilities:['code'],quotaPool:provider,price:'free',verifiedFree:true});
test('private code cannot select or route to a second provider',async()=>{
 assert.deepEqual(selectCandidates(ctx,[c('a','p1'),c('b','p2')]),[]);
 let sent=0;
 const router=new TaskRouter(new InMemoryCheckpointStore(),{p1:{run:async()=>{sent++;return {kind:'quota-rejected',httpStatus:429}}},p2:{run:async()=>{sent++;return {kind:'completed',resultRef:'local:1'}}}});
 assert.equal((await router.run({...ctx,consentedProviders:['p1']},[c('a','p1'),c('b','p2')])).state,'blocked');assert.equal(sent,1);
});
test('quota detector denies unknown explicit statuses and partial or conflicting acceptance',()=>{
 for(const err of [{status:429,cause:{status:418}},{status:429,partial:true},{status:429,accepted:'unknown'},{status:429,jobId:null}])assert.equal(isStructuredQuotaRejection(err),false);
});
test('corrupt local checkpoint and malformed provider identity fail closed',()=>{
 const row={taskId:'job-1',checkpointRef:'turn:1',modality:'code',sensitivity:'private',state:'pending',attempts:0,attemptedIds:[],exhaustedPools:[],reservedPaidMicros:0};
 assert.equal(validateStoredCheckpoint(row,'job-1'),true);
 assert.equal(validateStoredCheckpoint({...row,state:'accepted'},'job-1'),false);
 assert.equal(validateStoredCheckpoint({...row,attempts:-1},'job-1'),false);
 assert.equal(validateStoredCheckpoint({...row,unexpected:'private prompt'},'job-1'),false);
});
test('video confirmation is exclusive, single-use and bound to current account and prompt',()=>{
 const gate=createVideoConsentGate();const req={taskId:'a',accountRef:'b',promptText:'boat',ratio:'1280:720',duration:5};
 const token=gate.begin(req,100);assert.ok(token);assert.equal(gate.begin(req,101),null);
 assert.equal(gate.consume(token,{accountRef:'other',promptText:'boat',verified:true},101),false);
 const second=gate.begin(req,102);assert.equal(gate.consume(second,{accountRef:'b',promptText:'boat',verified:true},103),true);
 assert.equal(gate.consume(second,{accountRef:'b',promptText:'boat',verified:true},103),false);
 const third=gate.begin(req,1000);assert.equal(gate.consume(third,{accountRef:'b',promptText:'boat',verified:true},601001),false);
});
test('video store rejects invalid completed/accepted/downloaded metadata and extra private fields',()=>{
 const base={taskId:'a',accountRef:'b',model:'seedance2_5',ratio:'1280:720',duration:5,state:'submitting',reservedCredits:150,nextPollAt:0,failures:0};
 assert.equal(validateVideoCheckpoint(base,'a'),true);
 assert.equal(validateVideoCheckpoint({...base,state:'accepted'},'a'),false);
 assert.equal(validateVideoCheckpoint({...base,promptText:'secret'},'a'),false);
 assert.equal(validateVideoCheckpoint({...base,nextPollAt:-1},'a'),false);
});
test('video byte reuse must compare contents, not merely length',async()=>{
 const {sameVideoBytes}=await import('../src/backend/ai/hayal/videoStudioPolicy.ts');
 assert.equal(sameVideoBytes(new Uint8Array([1,2]),new Uint8Array([1,3])),false);
 assert.equal(sameVideoBytes(new Uint8Array([1,2]),new Uint8Array([1,2])),true);
});
test('quota evidence with unexamined diagnostic tail or depth is not safe for cross-provider fallback',()=>{
 const tail=Array.from({length:32},()=>({status:429}));tail.push({status:403});
 assert.equal(isStructuredQuotaRejection({status:429,diagnostics:tail}),false);
 let nested={status:403};for(let i=0;i<70;i++)nested={cause:nested};
 assert.equal(isStructuredQuotaRejection({status:429,cause:nested}),false);
 assert.equal(isStructuredQuotaRejection({status:429,cause:{partial:'unknown'}}),false);
});
test('untrusted candidate metadata must not be retained in a provider checkpoint',async()=>{
 const row={taskId:'job-1',checkpointRef:'turn:1',modality:'code',sensitivity:'private',state:'pending',attempts:1,attemptedIds:['a'],exhaustedPools:[],reservedPaidMicros:0,provider:'p1',candidate:c('a','p1'),idempotencyKey:'hayal:job-1:1:a'};
 assert.equal(validateStoredCheckpoint(row,'job-1'),true);
 assert.equal(validateStoredCheckpoint({...row,candidate:{...row.candidate,privatePrompt:'should not persist'}},'job-1'),false);
 assert.equal(validateStoredCheckpoint({...row,idempotencyKey:'secret data'},'job-1'),false);
 assert.equal(validateStoredCheckpoint({...row,reason:'secret data'},'job-1'),false);
 assert.deepEqual(selectCandidates({...ctx,consentedProviders:['p1']},[{...c('a','p1'),privatePrompt:'secret'}]),[]);
});
test('structured adapter quota cannot contradict another authentication or acceptance signal',async()=>{
 const {classifyQuota}=await import('../src/backend/ai/hayal/taskRouter.ts');
 for(const e of [{accepted:'unknown'},{global:null},{partial:true},{status:403},{cause:{status:401}},{code:'SAFETY_BLOCKED'}])assert.equal(classifyQuota({kind:'quota-rejected',httpStatus:429,...e}),false);
});
