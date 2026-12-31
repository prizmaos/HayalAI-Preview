import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync,readFileSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {makeOpenCodeTask} from '../src/backend/ai/hayal/openCodeTask.ts';
import {createOpenCodeGateway} from '../server/hayalai/openCodeGateway.mjs';
const token='a'.repeat(64),id='0a4cbd3b-1111-4aaa-8ddd-987654321abc';
const raw=JSON.stringify(makeOpenCodeTask({id,project:'hayalos',model:'openai/gpt',mode:'review',prompt:'Review tests'}));
function setup(t){
 const root=mkdtempSync(join(tmpdir(),'hayal-gateway-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const incoming=join(root,'jobs'),state=join(root,'state');mkdirSync(incoming);mkdirSync(state);
 const handle=createOpenCodeGateway({token,incomingDir:incoming,stateDir:state,projects:['hayalos'],models:['openai/gpt']});
 return {handle,incoming,state};
}
const req=(path,body,auth=token)=>new Request('http://127.0.0.1'+path,{method:body===undefined?'GET':'POST',headers:{authorization:'Bearer '+auth,'content-type':'application/json'},body});
test('explicit staged task is durable and never runs from HTTP request',async t=>{
 const f=setup(t);
 const response=await f.handle(req('/v1/code/jobs',raw));assert.equal(response.status,201);
 const job=await response.json();assert.equal(job.status,'pending_approval');assert.equal(job.id,id);
 assert.equal(readFileSync(join(f.incoming,id+'.json'),'utf8'),raw);
 assert.equal(readdirSync(f.state).length,0);
 const repeat=await f.handle(req('/v1/code/jobs',raw));assert.equal(repeat.status,200);
 assert.equal((await repeat.json()).sha256,job.sha256);
 assert.equal((await f.handle(req('/v1/code/jobs',raw.replace('Review tests','Change tests')))).status,409);
});
test('authentication, invalid model, malformed path and oversized body fail before storing',async t=>{
 const f=setup(t);
 assert.equal((await f.handle(req('/v1/code/jobs',raw,'wrong'))).status,401);
 assert.equal((await f.handle(req('/v1/code/jobs',raw.replace('openai/gpt','another/model')))).status,403);
 assert.equal((await f.handle(req('/v1/code/jobs','x'.repeat(360001)))).status,413);
 assert.equal((await f.handle(req('/v1/code/jobs/../bad'))).status,404);
 assert.deepEqual(readdirSync(f.incoming),[]);
});
test('status projects only exact checked receipt and never reveals task text',async t=>{
 const f=setup(t);await f.handle(req('/v1/code/jobs',raw));
 const path='/v1/code/jobs/'+id;
 let result=await (await f.handle(req(path))).json();
 assert.equal(result.status,'pending_approval');assert.ok(!JSON.stringify(result).includes('Review tests'));
 const sha256=createHash('sha256').update(raw).digest('hex');
 writeFileSync(join(f.state,id+'.json'),JSON.stringify({id,project:'hayalos',model:'openai/gpt',mode:'review',sha256,status:'exited',exitCode:0}));
 result=await (await f.handle(req(path))).json();assert.equal(result.status,'exited');assert.equal(result.exitCode,0);
 writeFileSync(join(f.state,id+'.json'),JSON.stringify({...result,sha256:'0'.repeat(64)}));
 assert.equal((await f.handle(req(path))).status,409);
});
test('mobile protocol talks directly to gateway, stages and checks receipt without execution',async t=>{
 const f=setup(t);
 const {createOpenCodeClient}=await import('../src/backend/ai/hayal/openCodeClient.ts');
 const client=createOpenCodeClient('https://worker.example.com',token,(url,init)=>f.handle(new Request(url,init)));
 const task=JSON.parse(raw);
 const staged=await client.stage(task);
 assert.equal(staged.status,'pending_approval');
 assert.deepEqual(await client.status(id),staged);
 assert.deepEqual(readdirSync(f.state),[]);
});
