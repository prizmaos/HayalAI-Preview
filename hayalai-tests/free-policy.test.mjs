import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rewriteFreeChat, readFreeAccount, authorizeHayalFetch, createHayalFreeFetch, createHayalManualFetch } from '../src/backend/ai/hayal/freePolicy.ts'
const URL='https://openrouter.ai/api/v1/chat/completions'
const BODY={model:'openrouter/free',messages:[{role:'user',content:'Merhaba'}]}
const key='sk-or-v1-'+'x'.repeat(64) // fixture only
const account=(remaining=50,free=true)=>new Response(JSON.stringify({data:{is_free_tier:free,free_model_daily_requests:{remaining,limit:50}}}),{status:200})
test('free policy removes untrusted pricing/plugin/tool/fallback fields',()=>{
 const r=rewriteFreeChat({...BODY,model:'openrouter/free',models:['paid'],plugins:[{}],tools:[{}],provider:{allow_fallbacks:true}})
 assert.equal(r.model,'openrouter/free');assert.equal(r.provider.allow_fallbacks,false)
 assert.deepEqual(r.provider.max_price,{prompt:0,completion:0,request:0})
 for(const k of ['models','plugins','tools'])assert.equal(k in r,false)
})
test('foreign endpoint, paid model, IP/private token, and image rejected',()=>{
 for(const input of [{...BODY,model:'openai/gpt'},{...BODY,messages:[{role:'user',content:'192.0.2.1'}]},{...BODY,messages:[{role:'user',content:'Bearer '+key}]},{...BODY,messages:[{role:'user',content:[{type:'image_url',image_url:{url:'x'}}]}]}])
  assert.throws(()=>rewriteFreeChat(input))
 assert.throws(()=>authorizeHayalFetch('https://evil.test/chat/completions','POST',JSON.stringify(BODY)))
})
test('verified free account / quota and fixed headers; only approved model',async()=>{
 let calls=[]
 let f=createHayalFreeFetch(async (u,i)=>{calls.push([u,i]);return calls.length===1?account():new Response('ok')})
 await f(URL,{method:'POST',headers:{Authorization:'Bearer '+key},body:JSON.stringify(BODY)})
 assert.equal(calls.length,2);assert.equal(calls[0][0],'https://openrouter.ai/api/v1/key')
 assert.equal(calls[1][0],URL);assert.equal(calls[1][1].redirect,'error');assert.equal(JSON.parse(calls[1][1].body).model,'openrouter/free')
 assert.equal(JSON.stringify(JSON.parse(calls[1][1].body)).includes(key),false)
})
test('quota exhausted or unverified free account sends no model POST',async()=>{
 for(const r of [account(0),account(50,false)]){
  let n=0;let f=createHayalFreeFetch(async()=>{n++;return r})
  await assert.rejects(()=>f(URL,{method:'POST',headers:{Authorization:'Bearer '+key},body:JSON.stringify(BODY)}));assert.equal(n,1)
 }
 assert.throws(()=>readFreeAccount({data:{is_free_tier:true}}))
})
test('manual approval wrapper cannot send a second request',async()=>{
 let n=0;let f=createHayalManualFetch(async()=>{n++;return new Response('ok')})
 await f(URL,{method:'POST'});await assert.rejects(()=>f(URL,{method:'POST'}));assert.equal(n,1)
})
