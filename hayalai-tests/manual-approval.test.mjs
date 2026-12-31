import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createManualApproval, decodeManualApproval, isManualApprovalUsable, manualRouteMaterial, matchesManualApproval, manualPurposeForSetting } from '../src/shared/utils/hayalManualApprovalPolicy.ts';
import { createHayalManualFetch } from '../src/backend/ai/hayal/freePolicy.ts';

const UUID = '11111111-1111-4111-8111-111111111111';
const route = { providerId:'p', modelId:'m', wireModelId:'m', authType:'api-key', endpointType:'openai-chat-completions', adapterFamily:'openai-compatible', baseUrl:'https://example.test/v1', headers:{'X-Example':'fixture-raw-value'}, enabledKeyIds:['k'], credentialEpoch:'initial', providerEnabled:true, modelEnabled:true, modelHidden:false };
const identity = { providerId:'p',modelId:'m',wireModelId:'m',purpose:'agent',routeDigest:'a'.repeat(64) };

test('one exact route, exact purpose, bounded lifetime; no secret material is persisted', ()=>{
 const permit=createManualApproval(identity,UUID,1000);
 assert.deepEqual(decodeManualApproval(JSON.stringify(permit),1001),permit);
 assert.equal(matchesManualApproval(permit,identity,1001),true);
 for(const change of [{purpose:'naming'},{purpose:'translation'},{purpose:'image'},{routeDigest:'b'.repeat(64)},{providerId:'other'},{wireModelId:'other'},{modelId:'other'}])assert.equal(matchesManualApproval(permit,{...identity,...change},1001),false);
 assert.equal(isManualApprovalUsable(permit,1000+600000),false);
 assert.equal(isManualApprovalUsable(permit,999),false);
 assert.equal(decodeManualApproval(JSON.stringify({...permit,rawEndpoint:route.baseUrl}),1001),null);
 assert.equal(decodeManualApproval(JSON.stringify({providerId:'p',wireModelId:'m',modality:'text',expires:90000}),1001),null,'legacy unscoped grant must not migrate');
 assert.doesNotMatch(JSON.stringify(permit),/https:|fixture-raw-value|credentialEpoch|enabledKeyIds/);
});

test('canonical route changes on endpoint, exact credential configuration, provider/model state and headers',()=>{
 const material=manualRouteMaterial(route);
 assert.equal(material,manualRouteMaterial({...route,headers:{'x-example':'fixture-raw-value'}}));
 for(const change of [{baseUrl:'https://other.test/v1'},{endpointType:'anthropic-messages'},{adapterFamily:'anthropic'},{wireModelId:'different'},{enabledKeyIds:['other']},{credentialEpoch:'changed'},{headers:{'X-Example':'different'}},{authType:'iam-gcp'}])assert.notEqual(manualRouteMaterial({...route,...change}),material);
 assert.throws(()=>manualRouteMaterial({...route,providerEnabled:false}));
 assert.throws(()=>manualRouteMaterial({...route,modelHidden:true}));
 assert.throws(()=>manualRouteMaterial({...route,headers:{A:'x',a:'y'}}));
 assert.equal(manualPurposeForSetting('default'),'agent');assert.equal(manualPurposeForSetting('translate'),'translation');assert.equal(manualPurposeForSetting('naming'),'naming');assert.equal(manualPurposeForSetting('painting'),'image');
});

test('manual transport guards before any provider call and never replays a denied grant', async()=>{
 let sent=0, checked=0;
 const f=createHayalManualFetch(async()=>{sent++;return new Response('ok')},async()=>{checked++;throw Error('route changed')});
 await assert.rejects(()=>f('https://example.test/v1/chat/completions',{method:'POST'}),/route changed/);
 await assert.rejects(()=>f('https://example.test/v1/chat/completions',{method:'POST'}));
 assert.equal(checked,1);assert.equal(sent,0);
});

test('native settings renew/revoke actual scoped consent; runtime names/translation cannot consume chat permission',async()=>{
 const read=(p)=>readFile(new URL('../'+p,import.meta.url),'utf8');
 const [settings,spending,pi,naming,translation,generate,image]=await Promise.all(['src/frontend/features/settings/model/ModelSettingsScreen.tsx','src/shared/utils/hayalSpending.ts','src/backend/ai/agent/runtime/pi/piModelResolver.ts','src/backend/ai/agent/host/AgentSessionNaming.ts','src/backend/services/translation/createTranslationModule.ts','src/backend/ai/agent/runtime/pi/generatePiText.ts','src/backend/ai/generation/providerConfig.ts'].map(read));
 assert.match(settings,/readHayalManualApproval/);assert.match(settings,/revokeHayalManualApproval/);assert.match(settings,/requestManualApproval/);assert.match(settings,/manualPurposeForSetting/);
 assert.match(spending,/store\.getString\(PERMIT\)\s*!==\s*raw/);assert.match(spending,/store\.remove\(PERMIT\)/);
 assert.match(pi,/await consumeHayalNextModel\(/);assert.match(pi,/verifyHayalManualApproval/);
 assert.match(naming,/hayalManualPurpose:\s*'naming'/);assert.match(translation,/hayalManualPurpose:\s*'translation'/);assert.match(generate,/request\.hayalManualPurpose/);
 assert.match(image,/await consumeHayalNextModel\(/);
});

test('image transport can read an accepted task but cannot create a second paid submission or forward cross-origin',async()=>{
 const {createHayalManualSubmissionFetch}=await import('../src/backend/ai/hayal/freePolicy.ts');
 const calls=[];let checks=0;
 const f=createHayalManualSubmissionFetch(async(input,init)=>{calls.push([String(input),init?.method,init?.redirect]);return new Response('ok')},'https://example.test/v1',async()=>{checks++});
 await assert.rejects(()=>f('https://example.test/v1/tasks/x',{method:'GET'}));
 await assert.rejects(()=>f('https://else.test/v1/images',{method:'POST'}));
 await f('https://example.test/v1/images',{method:'POST'});
 await f('https://example.test/v1/tasks/x',{method:'GET'});
 await assert.rejects(()=>f('https://example.test/v1/images',{method:'POST'}));
 await assert.rejects(()=>f('https://else.test/tasks/x',{method:'GET'}));
 await assert.rejects(()=>f('https://example.test/v1/tasks/x',{method:'DELETE'}));
 assert.equal(checks,2);assert.deepEqual(calls.map(x=>x.slice(1)),[['POST','error'],['GET','error']]);
 const denied=createHayalManualSubmissionFetch(async()=>new Response('denied',{status:403}),'https://example.test',async()=>{});
 await denied('https://example.test/images',{method:'POST'});await assert.rejects(()=>denied('https://example.test/tasks/x',{method:'GET'}));
});

test('an approved text route rejects cross-origin and non-POST transport before a network call',async()=>{
 let sent=0;const f=createHayalManualFetch(async()=>{sent++;return new Response('ok')},async()=>{},'https://example.test/v1');
 await assert.rejects(()=>f('https://evil.test/chat',{method:'POST'}));
 await assert.rejects(()=>f('https://example.test/chat',{method:'GET'}));
 assert.equal(sent,0);await f('https://example.test/chat',{method:'POST'});assert.equal(sent,1);
 await assert.rejects(()=>f('https://example.test/chat',{method:'POST'}));assert.equal(sent,1);
});

test('manual approval controls are localized in every supported language and encrypted route material is not displayed',async()=>{
 const keys=['title','freeMode','oneKey','warning','approve','changed','scope.agent','scope.translation','scope.naming','scope.image','scope.general','scope.probe','pending','none','unavailable','expiry','revoke','renew','hint'];
 for(const lang of ['de-de','el-gr','en-us','es-es','fr-fr','it-it','ja-jp','pt-pt','ro-ro','ru-ru','tr-tr','vi-vn','zh-cn','zh-tw']){
  const locale=JSON.parse(await readFile(new URL(`../src/frontend/i18n/locales/${lang}.json`,import.meta.url),'utf8'));
  for(const key of keys)assert.ok(locale[`hayalManual.${key}`],`${lang}:${key}`);
  assert.match(locale['hayalManual.expiry'],/\{\{time\}\}/);assert.match(locale['hayalManual.renew'],/\{\{purpose\}\}/);
 }
});

test('credential mutations, account changes and current-route status invalidate matching permits before submission',async()=>{
 const read=(p)=>readFile(new URL('../'+p,import.meta.url),'utf8');
 const [provider,accounts,accountRuntime,modelSettings,spending]=await Promise.all(['src/backend/data/services/ProviderService.ts','src/backend/data/services/ProviderAccountService.ts','src/backend/services/providers/account/ProviderAccountRuntime.ts','src/frontend/features/settings/model/ModelSettingsScreen.tsx','src/shared/utils/hayalSpending.ts'].map(read));
 assert.match(provider,/input\.authConfig !== undefined[^\n]+invalidateHayalCredentialEpoch\(providerId\)/);
 assert.match(accounts,/invalidateHayalCredentialEpoch\(providerId\)/);
 assert.match(accountRuntime,/finally \{ invalidateHayalCredentialEpoch\(pending\.providerId\); \}/);
 assert.match(modelSettings,/readHayalManualApproval\(\)\?\.id === manualApproval\.id/);
 assert.match(modelSettings,/verifyHayalManualApproval\(manualApproval, provider, model/);
 assert.match(spending,/expectedEpoch!==hayalCredentialEpoch\(provider\.id\)/);
});
