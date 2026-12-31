import assert from 'node:assert/strict';import {test} from 'node:test';
import { RunwayVideoAdapter, RunwayVideoController, MemoryRunwayJobStore, estimateRunwayCredits } from '../src/backend/ai/hayal/runwayVideo.ts'
const ID='17f20503-6c24-4c16-946b-35dbbce2af2f', URL='https://api.dev.runwayml.com/v1', CDN='https://dnznrvs05pmza.cloudfront.net/output.mp4?_jwt=fixture';
const approval=()=>({taskId:'clip-1',accountRef:'user-runway-1',model:'seedance2_5',ratio:'1280:720',duration:5,maxCredits:150,confirmed:true,providerBudgetVerified:true,approvedPrompt:request.promptText,expiresAt:Date.now()+10000})
const request={taskId:'clip-1',accountRef:'user-runway-1',promptText:'A paper boat floats along a stream in daylight',ratio:'1280:720',duration:5}
const res=(obj,status=200)=>new Response(JSON.stringify(obj),{status,headers:{'Content-Type':'application/json'}})
test('documented 720p five-second tariff and explicit budget; no network before approval',async()=>{
 assert.equal(estimateRunwayCredits(),150);
 let calls=0;const a=new RunwayVideoAdapter(async()=>{calls++;return res({id:ID})},async()=> 'fixture_secret_key_1234567890');
 const c=new RunwayVideoController(new MemoryRunwayJobStore(),a);
 await assert.rejects(()=>c.submit(request,{...approval(),maxCredits:149}));assert.equal(calls,0)
 await assert.rejects(()=>c.submit(request,{...approval(),confirmed:false}));assert.equal(calls,0)
 await assert.rejects(()=>c.submit({...request,promptText:'token: secret-fixture-key'},approval()));assert.equal(calls,0)
})
test('fixed POST path, only one task submitted, accepted ID remains on polling/restarts',async()=>{
 let now=1000,called=[];const adapter=new RunwayVideoAdapter(async(u,i)=>{
  called.push([u,i]);if(i.method==='POST')return res({id:ID});
  return res({id:ID,status:called.length===2?'PENDING':'SUCCEEDED',output:[CDN]})
 },async()=> 'fixture_secret_key_1234567890');
 const store=new MemoryRunwayJobStore(),c=new RunwayVideoController(store,adapter,()=>now)
 let s=await c.submit(request,approval());assert.equal(s.state,'accepted');assert.equal(s.jobId,ID);assert.equal(called.length,1)
 const b=JSON.parse(called[0][1].body);assert.deepEqual(b,{model:'seedance2_5',promptText:request.promptText,ratio:'1280:720',duration:5})
 assert.equal(called[0][0],URL+'/text_to_video');assert.equal(called[0][1].headers['X-Runway-Version'],'2024-11-06')
 assert.equal((await c.submit(request,approval())).jobId,ID);assert.equal(called.length,1)
 now+=6000;assert.equal((await c.poll('clip-1')).state,'accepted');assert.equal(called.length,2)
 now+=6000;const rebuilt=new RunwayVideoController(store,adapter,()=>now);s=await rebuilt.poll('clip-1');assert.equal(s.state,'completed');assert.equal(called[2][0],URL+'/tasks/'+ID)
 assert.equal(JSON.stringify(s).includes(CDN),false);assert.equal(JSON.stringify(s).includes(request.promptText),false)
})
test('ambiguous POST timeout or malformed response cannot be resubmitted',async()=>{
 for(const fail of [async()=>{throw Error('timeout')},async()=>res({oops:true}),async()=>res({error:'server'},503)]){
  let n=0;const a=new RunwayVideoAdapter(async()=>{n++;return fail()},async()=> 'fixture_secret_key_1234567890'),store=new MemoryRunwayJobStore();
  const c=new RunwayVideoController(store,a);assert.equal((await c.submit(request,approval())).state,'uncertain');assert.equal((await c.submit(request,approval())).state,'uncertain');assert.equal(n,1)
 }
})
test('auth/quota rejection is terminal for this request, no automatic fallback/redo',async()=>{
 for(const code of [401,402,403,429]){let n=0;const a=new RunwayVideoAdapter(async()=>{n++;return res({error:'bad'},code)},async()=> 'fixture_secret_key_1234567890'),c=new RunwayVideoController(new MemoryRunwayJobStore(),a)
 assert.equal((await c.submit(request,approval())).state,'rejected');assert.equal((await c.submit(request,approval())).state,'rejected');assert.equal(n,1)}
})
test('poll backoff and failed accepted task never submit again',async()=>{
 let now=1000,n=0,posts=0;
 const a=new RunwayVideoAdapter(async(u,i)=>{if(i.method==='POST'){posts++;return res({id:ID})}n++;if(n===1)return res({},429);return res({id:ID,status:'FAILED'})},async()=> 'fixture_secret_key_1234567890');
 const c=new RunwayVideoController(new MemoryRunwayJobStore(),a,()=>now)
 await c.submit(request,approval());await c.poll('clip-1');assert.equal(n,0);now+=6000;assert.equal((await c.poll('clip-1')).state,'accepted');assert.equal(n,1)
 now+=1000;await c.poll('clip-1');assert.equal(n,1);now+=100000;assert.equal((await c.poll('clip-1')).state,'failed')
 await c.submit(request,approval());assert.equal(posts,1)
})
test('result URL download no Authorization or signed URL persistence; exact documented CDN + bounded video bytes',async()=>{
 let now=1000,calls=[];const a=new RunwayVideoAdapter(async(u,i)=>{calls.push([u,i]);if(u===CDN)return new Response(new Uint8Array([0,0,0,24,102,116,121,112]),{headers:{'Content-Type':'video/mp4'}});
  return i.method==='POST'?res({id:ID}):res({id:ID,status:'SUCCEEDED',output:[CDN]})
 },async()=> 'fixture_secret_key_1234567890');
 const c=new RunwayVideoController(new MemoryRunwayJobStore(),a,()=>now);await c.submit(request,approval());now+=6000;await c.poll('clip-1');now+=6000
 let saved=0;let state=await c.download('clip-1',async(data)=>{saved=data.length;return 'local:clip1.mp4'});assert.equal(saved,8);assert.equal(state.resultRef,'local:clip1.mp4')
 const last=calls.at(-1);assert.equal(last[0],CDN);assert.equal(last[1].headers.Authorization,undefined);assert.equal(last[1].redirect,'error')
})
test('unsupported provider output host is not fetched; job remains completed, no generation redo',async()=>{
 let now=1000,n=0;const a=new RunwayVideoAdapter(async(u,i)=>{n++;return i.method==='POST'?res({id:ID}):res({id:ID,status:'SUCCEEDED',output:['https://evil.test/x.mp4']})},async()=> 'fixture_secret_key_1234567890')
 const c=new RunwayVideoController(new MemoryRunwayJobStore(),a,()=>now);await c.submit(request,approval());now+=6000;await c.poll('clip-1');now+=6000
 await assert.rejects(()=>c.download('clip-1',async()=>{throw Error('must not save')}));assert.equal(n,3);assert.equal((await c.submit(request,approval())).state,'completed')
})
