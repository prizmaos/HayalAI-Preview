import assert from 'node:assert/strict';import{test}from'node:test';
import {freeLane,createAlternativeFreeFetch,plainPublicTurn,hasSingleEnabledFreeKey} from '../src/backend/ai/hayal/freeAlternative.ts';
const base={model:'glm-4.7-flash',messages:[{role:'user',content:'Sort an array'}],stream:true}
test('exact official free routes only',()=>{
 assert.equal(freeLane('openrouter','openrouter/free','https://openrouter.ai/api/v1'),'openrouter')
 assert.equal(freeLane('zhipu','glm-4.7-flash','https://api.z.ai/api/paas/v4'),'zai')
 assert.equal(freeLane('zhipu','glm-5','https://api.z.ai/api/paas/v4'),null)
 assert.equal(freeLane('groq','openai/gpt-oss-120b','https://evil.test/openai/v1'),null)
})
test('public turn eligibility: no tools, image, shell, IP or secret-looking input',()=>{
 assert.equal(plainPublicTurn([{role:'user',content:[{type:'text',text:'Write a generic sort function'}]}],false),true)
 for(const msgs of [[{role:'user',content:[{type:'image',data:'x'}]}],[{role:'user',content:'ssh root@server'}],[{role:'user',content:'192.0.2.1'}],[{role:'user',content:'Bearer abcdefghijklmnop'}],[{role:'toolResult',content:'x'}]])assert.equal(plainPublicTurn(msgs,false),false)
 assert.equal(plainPublicTurn([{role:'user',content:'ok'}],true),false)
})
test('ZAI fixed payload strips all tools/paid override, auth header does not enter model payload',async()=>{
 let calls=[];const fetcher=createAlternativeFreeFetch(async(u,i)=>{calls.push([u,i]);return new Response('stream')},'zai','glm-4.7-flash')
 await fetcher('https://api.z.ai/api/paas/v4/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+'z'.repeat(40)},body:JSON.stringify({...base,tools:[{type:'danger'}],plugins:[{}],models:['paid']})});
 assert.equal(calls.length,1);const p=JSON.parse(calls[0][1].body);assert.equal(p.model,'glm-4.7-flash');assert.equal('tools' in p,false);assert.equal('plugins' in p,false);assert.equal(p.thinking.type,'disabled');
 await assert.rejects(()=>fetcher('https://api.z.ai/api/paas/v4/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+'z'.repeat(40)},body:JSON.stringify(base)}));
})
test('Groq fixed model and route; no unauthorized request',async()=>{
 const f=createAlternativeFreeFetch(async()=>new Response('ok'),'groq','openai/gpt-oss-120b')
 await assert.rejects(()=>f('https://evil.test/openai/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer gsk_'+'x'.repeat(32)},body:JSON.stringify({...base,model:'openai/gpt-oss-120b'})}));
 await f('https://api.groq.com/openai/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer gsk_'+'x'.repeat(32)},body:JSON.stringify({...base,model:'openai/gpt-oss-120b'})});
})

test('automatic free route uses one selected enabled key; missing or ambiguous accounts require a choice',()=>{
 assert.equal(hasSingleEnabledFreeKey('api-key',[{isEnabled:true},{isEnabled:false}]),true);
 assert.equal(hasSingleEnabledFreeKey('api-key',[{isEnabled:true},{isEnabled:true}]),false);
 assert.equal(hasSingleEnabledFreeKey('api-key',[]),false);
 assert.equal(hasSingleEnabledFreeKey('oauth',[{isEnabled:true}]),false);
})
test('redirected free alternative is rejected and never retried with another request',async()=>{
 let calls=0;const request={method:'POST',headers:{Authorization:'Bearer '+'z'.repeat(40)},body:JSON.stringify(base)};
 let redirected=new Response('redirect');Object.defineProperty(redirected,'redirected',{value:true});
 const g=createAlternativeFreeFetch(async(_url,init)=>{calls++;assert.equal(init.redirect,'error');return redirected},'zai','glm-4.7-flash');
 await assert.rejects(()=>g('https://api.z.ai/api/paas/v4/chat/completions',request));
 await assert.rejects(()=>g('https://api.z.ai/api/paas/v4/chat/completions',request));
 assert.equal(calls,1);
})
