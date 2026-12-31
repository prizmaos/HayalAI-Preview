import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {makeOpenCodeTask} from '../src/backend/ai/hayal/openCodeTask.ts';
import {createOpenCodeClient} from '../src/backend/ai/hayal/openCodeClient.ts';
const token='a'.repeat(64);
const task=makeOpenCodeTask({id:'0a4cbd3b-1111-4aaa-8ddd-987654321abc',project:'hayalos',model:'openai/gpt',mode:'review',prompt:'Inspect UI'});
const receipt={id:task.id,project:task.project,model:task.model,mode:task.mode,sha256:createHash('sha256').update(JSON.stringify(task)).digest('hex'),status:'pending_approval',exitCode:null};
test('client pins HTTPS origin and sends exact job, no redirect or automatic retry',async()=>{
 const calls=[];
 const c=createOpenCodeClient('https://coding.example.com',token,async(url,init)=>{calls.push([url,init]);return Response.json(receipt)});
 assert.deepEqual(await c.stage(task),receipt);
 assert.equal(calls[0][0],'https://coding.example.com/v1/code/jobs');
 assert.equal(calls[0][1].headers.Authorization,'Bearer '+token);
 assert.equal(calls[0][1].redirect,'error');
 assert.deepEqual(JSON.parse(calls[0][1].body),task);
 await c.status(task.id);assert.equal(calls[1][1].method,'GET');assert.equal(calls[1][0],'https://coding.example.com/v1/code/jobs/'+task.id);
});
test('rejects insecure origins, credentials, redirects and malformed receipts',async()=>{
 for(const origin of ['http://coding.example.com','https://u:p@coding.example.com','https://coding.example.com/other','https://127.0.0.1','https://coding.example.com?token=x'])assert.throws(()=>createOpenCodeClient(origin,token,()=>assert.fail()));
 const bad=createOpenCodeClient('https://coding.example.com',token,async()=>Response.json({...receipt,project:'other'}));
 await assert.rejects(()=>bad.stage(task));
 const wrongHash=createOpenCodeClient('https://coding.example.com',token,async()=>Response.json({...receipt,sha256:'0'.repeat(64)}));
 await assert.rejects(()=>wrongHash.stage(task));
 const redirect=createOpenCodeClient('https://coding.example.com',token,async()=>new Response('',{status:302,headers:{location:'https://outside.example.com'}}));
 await assert.rejects(()=>redirect.stage(task));
});
test('ambiguous connection failure returns error without resubmission',async()=>{
 let calls=0;const c=createOpenCodeClient('https://coding.example.com',token,async()=>{calls++;throw Error('timeout')});
 await assert.rejects(()=>c.stage(task));assert.equal(calls,1);
});
