import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync,readFileSync,readdirSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {makeOpenCodeTask} from '../src/backend/ai/hayal/openCodeTask.ts';
import {createOpenCodeGateway} from '../server/hayalai/openCodeGateway.mjs';
import {createOpenCodeClient} from '../src/backend/ai/hayal/openCodeClient.ts';
import {publishOpenCodeResult} from '../server/hayalai/openCodeResult.mjs';
const token='a'.repeat(64);
const task=makeOpenCodeTask({id:'0a4cbd3b-1111-4aaa-8ddd-987654321abc',project:'hayalos',model:'openai/gpt',mode:'review',prompt:'Review code'});
const raw=JSON.stringify(task),sha=x=>createHash('sha256').update(x).digest('hex'),taskSha=sha(raw);
const text='Reviewed two files. Tests pass. No deployment.';
function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'hayal-result-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const state=join(root,'state'),incoming=join(root,'incoming');mkdirSync(state);mkdirSync(incoming);
 const config={stateDir:state,incomingDir:incoming,projects:[task.project],models:[task.model],token};
 const receipt={id:task.id,project:task.project,model:task.model,mode:task.mode,sha256:taskSha,status:'exited',exitCode:0};
 const job=join(incoming,task.id+'.json'),result=join(state,task.id+'.review.json');
 writeFileSync(job,raw);writeFileSync(join(state,task.id+'.json'),JSON.stringify(receipt));
 const handle=createOpenCodeGateway(config);
 const request=(path,method='GET',auth=token)=>handle(new Request('http://127.0.0.1'+path,{method,headers:{authorization:'Bearer '+auth}}));
 return {state,incoming,config,receipt,job,result,handle,request};
}
test('raw worker stdout is never fetched; only separately reviewed immutable summary is released',async t=>{
 const f=fixture(t),path='/v1/code/jobs/'+task.id+'/result';
 writeFileSync(join(f.state,task.id+'.jsonl'),'private raw stdout');
 assert.equal((await f.request(path)).status,404);
 assert.throws(()=>publishOpenCodeResult(raw,taskSha,text,'0'.repeat(64),f.config));
 const published=publishOpenCodeResult(raw,taskSha,text,sha(text),f.config);
 assert.equal(published.summary,text);assert.equal(published.summarySha256,sha(text));
 assert.equal((await f.request(path,'GET','wrong')).status,401);
 assert.equal((await f.request(path,'POST')).status,404);
 const r=await f.request(path);assert.equal(r.status,200);
 assert.deepEqual(await r.json(),published);
 assert.throws(()=>publishOpenCodeResult(raw,taskSha,'new',sha('new'),f.config),/already/);
 assert.ok(!readFileSync(f.result,'utf8').includes('private raw stdout'));
});
test('only terminal receipts and exact task identity can publish; unsafe summary rejected',t=>{
 const f=fixture(t);
 const receiptPath=join(f.state,task.id+'.json');
 assert.throws(()=>publishOpenCodeResult(raw,'0'.repeat(64),text,sha(text),f.config));
 for(const summary of ['api_key=secret12345','Bearer aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','\0bad','x'.repeat(4001)]){
  assert.throws(()=>publishOpenCodeResult(raw,taskSha,summary,sha(summary),f.config));
 }
 for(const status of ['started','unknown']){
  writeFileSync(receiptPath,JSON.stringify({...f.receipt,status,exitCode:null}));
  assert.throws(()=>publishOpenCodeResult(raw,taskSha,text,sha(text),f.config));
 }
 writeFileSync(receiptPath,JSON.stringify({...f.receipt,sha256:'0'.repeat(64)}));
 assert.throws(()=>publishOpenCodeResult(raw,taskSha,text,sha(text),f.config));
 assert.equal(readdirSync(f.state).filter(n=>n.endsWith('.review.json')).length,0);
});
test('mobile verifies result identity and summary bytes, no redirect and GET only',async t=>{
 const f=fixture(t);
 const result=publishOpenCodeResult(raw,taskSha,text,sha(text),f.config);
 const calls=[];
 const client=createOpenCodeClient('https://worker.example.com',token,(url,init)=>{calls.push(init);return f.handle(new Request(url,init));});
 assert.deepEqual(await client.result(f.receipt),result);
 assert.deepEqual(calls.map(c=>c.method),['GET']);assert.equal(calls[0].redirect,'error');
 await assert.rejects(()=>client.result({...f.receipt,sha256:'0'.repeat(64)}));
 const altered=createOpenCodeClient('https://worker.example.com',token,async()=>Response.json({...result,summary:'tampered'}));
 await assert.rejects(()=>altered.result(f.receipt));
});
test('gateway rejects tampered or symlink reviewed summary',async t=>{
 const f=fixture(t),path='/v1/code/jobs/'+task.id+'/result';
 const r=publishOpenCodeResult(raw,taskSha,text,sha(text),f.config);
 writeFileSync(f.result,JSON.stringify({...r,summary:'tampered'}));assert.equal((await f.request(path)).status,409);
 rmSync(f.result);symlinkSync(join(f.state,task.id+'.json'),f.result);assert.equal((await f.request(path)).status,409);
});
test('native result flow is an explicit terminal-result GET, with scoped clearing and all locales',()=>{
 const card=readFileSync(new URL('../src/frontend/features/settings/code/OpenCodeTaskCard.tsx',import.meta.url),'utf8');
 for(const required of ['client.result(selected,owner.signal)','onPress={loadReview}','selected.id!==jobId',"selected.status!=='exited'&&selected.status!=='failed'",'connection.current===conn','setReview(null)','review.receipt.sha256===status.sha256','<Text selectable style={S.body}>{review.summary}</Text>'])assert.ok(card.includes(required),required);
 for(const name of ['tr-tr','en-us','de-de','el-gr','es-es','fr-fr','it-it','ja-jp','pt-pt','ro-ro','ru-ru','vi-vn','zh-cn','zh-tw']){
  const locale=JSON.parse(readFileSync(new URL('../src/frontend/i18n/locales/'+name+'.json',import.meta.url),'utf8'));
  for(const key of ['resultTitle','resultHint','resultLoad','resultError'])assert.ok(locale['openCode.'+key],name+':'+key);
 }
});
