import assert from 'node:assert/strict';
import { test } from 'node:test';
import { routedStream } from '../src/backend/ai/hayal/nativeStreamRouting.ts';
import { InMemoryCheckpointStore } from '../src/backend/ai/hayal/taskRouter.ts';
const mk=(id,p)=>({id,provider:p,model:id,modality:'chat',capabilities:['chat'],quotaPool:p,price:'free',verifiedFree:true})
const ctx={taskId:'chat-001',checkpointRef:'turn:001',modality:'chat',sensitivity:'public',consentedProviders:['p1','p2'],maxAttempts:2,paidApproval:null}
const first=mk('a','p1'),second=mk('b','p2');
const classify=e=>e.type==='error'?(e.status===429?'quota':'error'):e.type==='done'?'done':e.type==='delta'?'content':'empty';
const make=async function*(...e){yield* e}
const collect=async(it)=>{let out=[];for await(const x of it)out.push(x);return out};
test('native event bridge drops pre-output quota failure and streams equivalent fallback same turn',async()=>{
 const seen=[],store=new InMemoryCheckpointStore()
 const stream=routedStream({store,ctx,candidates:[first,second],classify,start:async c=>{seen.push(c.id);return c.id==='a'?make({type:'start'},{type:'error',status:429}):make({type:'start'},{type:'delta',text:'Merhaba'},{type:'done'})},terminal:()=>({type:'terminal'})})
 assert.deepEqual(await collect(stream),[{type:'start'},{type:'delta',text:'Merhaba'},{type:'done'}]);assert.deepEqual(seen,['a','b'])
 assert.equal((await store.read(ctx.taskId)).state,'complete')
})
test('partial response routes no second provider, emits failure and preserves local checkpoint',async()=>{
 const seen=[],store=new InMemoryCheckpointStore()
 const out=await collect(routedStream({store,ctx,candidates:[first,second],classify,start:async c=>{seen.push(c.id);return make({type:'start'},{type:'delta',text:'partial'},{type:'error',status:429})},terminal:()=>({type:'terminal'})}))
 assert.deepEqual(out,[{type:'start'},{type:'delta',text:'partial'},{type:'error',status:429}]);assert.deepEqual(seen,['a'])
 assert.equal((await store.read(ctx.taskId)).state,'partial')
})
test('auth/unknown error or interruption does not trigger fallback',async()=>{
 for(const error of [{type:'error',status:401},{type:'error',status:504}]){
  const seen=[];const out=await collect(routedStream({store:new InMemoryCheckpointStore(),ctx,candidates:[first,second],classify,start:async c=>{seen.push(c.id);return make(error)},terminal:()=>({type:'terminal'})}))
  assert.deepEqual(seen,['a']);assert.deepEqual(out,[error])
 }
})
