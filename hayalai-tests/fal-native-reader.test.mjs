import {test} from 'node:test';import assert from 'node:assert/strict';
import {makeFalReader,falConnection,falOutputId} from '../src/backend/ai/hayal/falNativeReader.ts';
const endpoint='https://video.example.com',token='fixture-session-0123456789-abcdef-XYZ',connection=falConnection(endpoint,token);
const row={taskId:'task-1',state:'accepted',reservedCents:35,nextPollAt:0,outputAvailable:false};
const completed={...row,state:'completed',outputAvailable:true};
const json=(value)=>Response.json(value);
const browser=(handler)=>{let calls=[];return {calls,fetch:async(url,init)=>{calls.push([url,init]);return handler(url,JSON.parse(init.body),init)}}};
test('strict HTTPS origin, no credentials/query/path and no arbitrary tasks or route',async()=>{
 for(const x of ['http://video.example.com','https://u:p@video.example.com','https://video.example.com/path','https://video.example.com?token=abc','https://127.0.0.1','https://app.local'])assert.throws(()=>falConnection(x,token));
 assert.throws(()=>falConnection(endpoint,'too-short'));
 const b=browser(()=>json({tasks:[row],nextCursor:null}));const r=makeFalReader(connection,b.fetch);
 assert.deepEqual(await r.history(''),{tasks:[row],nextCursor:null});assert.equal(b.calls[0][0],endpoint+'/v1/video/history');assert.equal(b.calls[0][1].headers.Authorization,'Bearer '+token);assert.equal(b.calls[0][1].redirect,'error');assert.deepEqual(JSON.parse(b.calls[0][1].body),{cursor:''});assert(!('submit' in r));
 await assert.rejects(()=>r.history('../private'));assert.equal(b.calls.length,1);
});
test('history rejects malformed/private fields, repeats and nonadvancing cursor',async()=>{
 for(const x of [{tasks:[{...row,jobId:'secret'}],nextCursor:null},{tasks:[row,row],nextCursor:null},{tasks:[row],nextCursor:'same'},{tasks:[{...row,reservedCents:99}],nextCursor:null}]){
  const r=makeFalReader(connection,async()=>json(x));await assert.rejects(()=>r.history('same'));
 }
});
test('poll is exact task only and rejects regressions or conflicting id',async()=>{
 const b=browser(()=>json(completed));const r=makeFalReader(connection,b.fetch);
 assert.deepEqual(await r.poll(row),completed);assert.deepEqual(JSON.parse(b.calls[0][1].body),{taskId:row.taskId});
 await assert.rejects(()=>r.poll(completed));assert.equal(b.calls.length,1);
 await assert.rejects(()=>makeFalReader(connection,async()=>json({...completed,taskId:'other'})).poll(row));
 await assert.rejects(()=>makeFalReader(connection,async()=>json({...row,state:'submitting'})).poll(row));
});
test('MP4 retrieval requires exact completed output, bounded real header and no redirect',async()=>{
 const bytes=new Uint8Array(24);new DataView(bytes.buffer).setUint32(0,16);bytes.set([102,116,121,112],4);
 const b=browser(()=>new Response(bytes,{headers:{'Content-Type':'video/mp4'}}));const r=makeFalReader(connection,b.fetch);
 await assert.rejects(()=>r.download(row));assert.equal(b.calls.length,0);
 assert.deepEqual(await r.download(completed),bytes);assert.equal(b.calls[0][0],endpoint+'/v1/video/result');
 for(const resp of [new Response(bytes,{status:302}),new Response(bytes,{headers:{'content-type':'image/png'}}),new Response(new Uint8Array(24),{headers:{'content-type':'video/mp4'}}),new Response(bytes,{headers:{'content-type':'video/mp4','content-length':'33554433'}})]){
  await assert.rejects(()=>makeFalReader(connection,async()=>resp).download(completed));
 }
});
test('cached output identity derives from connection/task digest without raw identifiers',async()=>{
 const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
 const a=await falOutputId(connection,completed.taskId,digest),b=await falOutputId(falConnection(endpoint,'other-session-9876543210-fedcba-XYZ'),completed.taskId,digest);
 assert.notEqual(a,b);assert.match(a,/^[a-f0-9-]{36}$/);assert(!a.includes('task-1'));assert(!a.includes(token));
});
test('read-only client interoperates with actual proxy handler and never consumes approval',async()=>{
 const {makeFalProxy}=await import('../src/backend/ai/hayal/falVideoProxy.ts');
 let approvals=0,polls=0,downloads=0;
 const bytes=new Uint8Array(24);new DataView(bytes.buffer).setUint32(0,16);bytes.set([102,116,121,112],4);
 const proxy=makeFalProxy({authenticate:async t=>t===token?{accountRef:'owner'}:null,allow:async()=>true,consumeApproval:async()=>{approvals++;throw Error('unexpected')},listTasks:async(account,cursor,limit)=>{assert.equal(account,'owner');assert.equal(cursor,'');assert.equal(limit,20);return {tasks:[row],nextCursor:null}},controller:{submit:async()=>{throw Error('unexpected')},poll:async(id,account)=>{polls++;assert.equal(id,row.taskId);assert.equal(account,'owner');return completed},download:async(id,account)=>{downloads++;assert.equal(id,row.taskId);assert.equal(account,'owner');return bytes}}});
 const client=makeFalReader(connection,(url,init)=>proxy(new Request(url,init)));
 const history=await client.history('');const result=await client.poll(history.tasks[0]);assert.deepEqual(await client.download(result),bytes);assert.equal(approvals,0);assert.equal(polls,1);assert.equal(downloads,1);
});
test('native studio actual entry and locale scope match safe reader',async()=>{
 const {readFileSync}=await import('node:fs');
 const ui=readFileSync(new URL('../src/frontend/features/settings/video/FalRemoteVideoCard.tsx',import.meta.url),'utf8');
 const studio=readFileSync(new URL('../src/frontend/features/settings/video/VideoStudioScreen.tsx',import.meta.url),'utf8');
 assert.ok(studio.includes('<FalRemoteVideoCard/>'));
 for(const x of ['secureTextEntry','operation.current?.abort()','connection.current=null','setToken(\'\')','Alert.alert(t(\'falStudio.confirmTitle\')','nativeFalReader(c).history','nativeFalReader(c).poll','nativeFalReader(c).download','saveFalLocal(c,row,bytes,signal)','openFalLocal(c,row)'])assert.ok(ui.includes(x),x);
 assert.ok(!/\.submit\(|\/v1\/video\/submit/.test(ui));
 for(const locale of ['de-de','el-gr','en-us','es-es','fr-fr','it-it','ja-jp','pt-pt','ro-ro','ru-ru','tr-tr','vi-vn','zh-cn','zh-tw']){
  const x=JSON.parse(readFileSync(new URL('../src/frontend/i18n/locales/'+locale+'.json',import.meta.url),'utf8'));
  for(const k of ['title','hint','address','token','invalid','confirmTitle','confirmBody','cancel','connect','disconnect','refresh','error','check','reconcile','download','share','state.submitting','state.accepted','state.uncertain','state.rejected','state.completed'])assert.ok(x['falStudio.'+k],locale+':'+k);
  assert.ok(x['falStudio.confirmBody'].includes('{{origin}}'));
 }
});
