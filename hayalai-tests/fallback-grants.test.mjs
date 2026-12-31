import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decodeFallbackGrant,grantAlternative,revokeAlternative,activeFallbackChoices,choiceUsable,consentEpochMatches,FALLBACK_TTL_MS} from '../src/shared/utils/hayalFallbackPolicy.ts';
const z={providerId:'zhipu',presetId:'zhipu',modelId:'glm-4.7-flash',wireModelId:'glm-4.7-flash',name:'GLM Flash',lane:'zai',keyId:'key1',credentialEpoch:'initial'};
const g={providerId:'groq',presetId:'groq',modelId:'gpt-oss',wireModelId:'openai/gpt-oss-120b',name:'GPT OSS',lane:'groq',keyId:'key2',credentialEpoch:'initial'};
const n='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
test('adding another provider never extends the older approval; expiry is per choice',()=>{
 let grant=grantAlternative(null,z,n,1000);
 grant=grantAlternative(grant,g,n,2000);
 assert.equal(grant.choices[0].expiresAt,1000+FALLBACK_TTL_MS);
 assert.equal(grant.choices[1].expiresAt,2000+FALLBACK_TTL_MS);
 assert.deepEqual(activeFallbackChoices(grant,1001+FALLBACK_TTL_MS).map(c=>c.lane),['groq']);
 assert.equal(choiceUsable(grant.choices[0],999),false);
});
test('invalid identities, duplicate lanes and corrupt metadata fail closed',()=>{
 let grant=grantAlternative(null,z,n,1000);
 assert.throws(()=>grantAlternative(grant,{...g,wireModelId:'paid'},n,2000));
 assert.equal(decodeFallbackGrant(JSON.stringify({...grant,choices:[...grant.choices,...grant.choices]})),null);
 assert.equal(decodeFallbackGrant(JSON.stringify({...grant,choices:[{...grant.choices[0],expiresAt:9999999}]})),null);
 assert.equal(decodeFallbackGrant(JSON.stringify({...grant,leak:'secret'})),null);
});
test('explicit removal preserves other choice and expires it at its own time',()=>{
 let grant=grantAlternative(grantAlternative(null,z,n,1000),g,n,2000);
 const next=revokeAlternative(grant,'zai',2100);assert.equal(next.choices.length,1);assert.equal(next.choices[0].expiresAt,2000+FALLBACK_TTL_MS);
 assert.equal(revokeAlternative(next,'groq',2200),null);
});
test('legacy turn keeps durable nonce only; no future alternative grant survives migration',()=>{
 const {keyId,credentialEpoch,...legacy}=z;
 const old=decodeFallbackGrant(JSON.stringify({nonce:n,choices:[legacy],expires:601000}));
 assert.equal(old.nonce,n);assert.equal(old.choices[0].providerId,'zhipu');assert.equal(activeFallbackChoices(old,1001).length,0);
});
test('grant tied to the one enabled key identity and credential epoch',()=>{
 const c=grantAlternative(null,z,n,1000).choices[0];
 assert.equal(consentEpochMatches(c,[{id:'key1',isEnabled:true}],'initial',1001),true);
 assert.equal(consentEpochMatches(c,[{id:'key2',isEnabled:true}],'initial',1001),false);
 assert.equal(consentEpochMatches(c,[{id:'key1',isEnabled:true},{id:'key2',isEnabled:true}],'initial',1001),false);
 assert.equal(consentEpochMatches(c,[{id:'key1',isEnabled:true}],'updated',1001),false);
});
test('dispatch-time credential guard runs before network and refuses a late change without a retry',async()=>{
 const {createAlternativeFreeFetch}=await import('../src/backend/ai/hayal/freeAlternative.ts');
 let calls=0,guard=0;
 const f=createAlternativeFreeFetch(async()=>{calls++;return new Response('ok')},'groq','openai/gpt-oss-120b',async()=>{guard++;throw Error('credential changed')});
 const req={method:'POST',headers:{Authorization:'Bearer gsk_abcdefghijklmnopqrstuvwxyz'},body:JSON.stringify({model:'openai/gpt-oss-120b',messages:[{role:'user',content:'hello'}]})};
 await assert.rejects(()=>f('https://api.groq.com/openai/v1/chat/completions',req),/credential changed/);
 await assert.rejects(()=>f('https://api.groq.com/openai/v1/chat/completions',req));assert.equal(calls,0);assert.equal(guard,1);
});
test('actual resolver and UI enforce per-credential grants and 14 locale labels',async()=>{
 const {readFile}=await import('node:fs/promises');
 const source=async path=>readFile(new URL('../'+path,import.meta.url),'utf8');
 const resolver=await source('src/backend/ai/agent/runtime/pi/piModelResolver.ts');
 assert.match(resolver,/consumeHayalAlternativePermit\(provider.id,connection.wireModelId,lane,provider.apiKeys,sessionId\)/);
 assert.match(resolver,/verifyHayalAlternativeCredential\(alternativeApproval,current.apiKeys/);
 const secure=await source('src/backend/ai/hayal/secureKeys.ts');assert.match(secure,/invalidateHayalCredentialEpoch\(providerId\)/);
 const routing=await source('src/backend/ai/agent/runtime/pi/piDurableModels.ts');assert.match(routing,/!choiceUsable\(choice\)/);assert.match(routing,/withHayalAlternativePermit\(choice,options.sessionId/);
 const lease=await source('src/shared/utils/hayalFallbackConsent.ts');assert.match(lease,/lease.sessionId!==sessionId.*throw Error/);
 const ui=await source('src/frontend/features/settings/model/ModelSettingsScreen.tsx');
 for(const x of ['removeHayalAlternative(choice.lane)','credentialEpoch','keys.length!==1','choice.expiresAt'])assert.ok(ui.includes(x));
 for(const lng of ['tr-tr','en-us','de-de','el-gr','es-es','fr-fr','it-it','ja-jp','pt-pt','ro-ro','ru-ru','vi-vn','zh-cn','zh-tw']){
  const data=JSON.parse(await source('src/frontend/i18n/locales/'+lng+'.json'));
  for(const key of ['oneKey','changed','approved','expiry','revoke','revokeHint','cancel','clearAll','none'])assert.ok(data['hayalFallback.'+key],lng+':'+key);
  assert.match(data['hayalFallback.approved'],/\{\{model\}\}/);assert.match(data['hayalFallback.expiry'],/\{\{time\}\}/);
 }
});
