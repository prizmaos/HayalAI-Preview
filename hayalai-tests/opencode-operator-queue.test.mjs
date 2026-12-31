import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { makeOpenCodeTask } from '../src/backend/ai/hayal/openCodeTask.ts';
import { createOpenCodeGateway } from '../server/hayalai/openCodeGateway.mjs';
import { createOpenCodeOperatorQueue } from '../server/hayalai/openCodeOperatorQueue.mjs';

const id='0a4cbd3b-1111-4aaa-8ddd-987654321abc';
const id2='1a4cbd3b-1111-4aaa-8ddd-987654321abc';
const draft={id,project:'hayalos',model:'openai/gpt-6.1-sol',mode:'review',prompt:'Private approved task content'};
const hash=s=>createHash('sha256').update(s,'utf8').digest('hex');
function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'hayal-operator-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const project=join(root,'hayalos'),incomingDir=join(root,'incoming'),stateDir=join(root,'state');
 for(const dir of [project,incomingDir,stateDir])mkdirSync(dir);
 const config={workspaceRoot:root,incomingDir,stateDir,binary:'/usr/bin/opencode',models:[draft.model],projects:[draft.project],timeoutMs:1000,token:'a'.repeat(64)};
 const raw=JSON.stringify(makeOpenCodeTask(draft));
 const stage=(d=draft)=>{const raw=JSON.stringify(makeOpenCodeTask(d));writeFileSync(join(incomingDir,d.id+'.json'),raw,{mode:0o600});return raw;};
 return {config,root,project,raw,stage,receiptPath:join(stateDir,id+'.json')};
}
test('local operator paginates staged job metadata, never lists prompt and review requires exact id',t=>{
 const f=fixture(t);
 f.stage({...draft,id:id2});f.stage();
 const q=createOpenCodeOperatorQueue(f.config);
 const first=q.list({limit:1});
 assert.equal(first.items.length,1);assert.equal(first.items[0].id,id);
 assert.equal(first.items[0].status,'pending_approval');
 assert.equal(first.items[0].sha256,hash(f.raw));assert.equal(first.nextCursor,id);
 assert.ok(!JSON.stringify(first).includes(draft.prompt));
 const second=q.list({limit:1,cursor:first.nextCursor});
 assert.equal(second.items[0].id,id2);assert.equal(second.nextCursor,null);
 assert.equal(q.inspect(id).task.prompt,draft.prompt);
 assert.throws(()=>q.inspect('../incoming/'+id));
 assert.throws(()=>q.list({limit:101}));
});
test('exact reviewed staged task executes once, and result is verified by durable receipt readback',async t=>{
 const f=fixture(t);
 const gateway=createOpenCodeGateway(f.config);
 const staged=await gateway(new Request('http://localhost/v1/code/jobs',{method:'POST',headers:{Authorization:'Bearer '+f.config.token,'Content-Type':'application/json'},body:f.raw}));
 assert.equal(staged.status,201);
 const q=createOpenCodeOperatorQueue(f.config),calls=[];
 const execute=(bin,args,opts)=>{calls.push({bin,args,opts});return {status:0,stdout:'test\n'};};
 assert.throws(()=>q.run(id,'0'.repeat(64),execute));assert.equal(calls.length,0);
 const receipt=q.run(id,q.inspect(id).sha256,execute);
 assert.equal(receipt.status,'exited');assert.equal(receipt.sha256,hash(f.raw));assert.equal(calls.length,1);
 assert.equal(calls[0].opts.cwd,f.project);assert.equal(calls[0].opts.shell,false);
 assert.deepEqual(receipt,JSON.parse(readFileSync(f.receiptPath,'utf8')));
 assert.equal(q.list().items[0].status,'exited');
 assert.throws(()=>q.run(id,hash(f.raw),execute));assert.equal(calls.length,1);
 const response=await gateway(new Request('http://localhost/v1/code/jobs/'+id,{headers:{Authorization:'Bearer '+f.config.token}}));
 assert.deepEqual(await response.json(),receipt);
});
test('staged bytes changed after review, revoked allowlist and malformed/symlink jobs fail closed',t=>{
 const f=fixture(t);f.stage();
 const q=createOpenCodeOperatorQueue(f.config),approved=q.inspect(id).sha256;
 f.stage({...draft,prompt:'Different private task'});
 assert.throws(()=>q.run(id,approved,()=>assert.fail('must not run')));
 const disallowed=createOpenCodeOperatorQueue({...f.config,models:[]});
 assert.equal(disallowed.list().items[0].status,'blocked');
 assert.throws(()=>disallowed.run(id,hash(f.raw),()=>assert.fail('must not run')));
 rmSync(join(f.config.incomingDir,id+'.json'));
 writeFileSync(join(f.root,'external'),f.raw);
 symlinkSync(join(f.root,'external'),join(f.config.incomingDir,id+'.json'));
 assert.equal(q.list().items[0].status,'blocked');
 assert.throws(()=>q.inspect(id));
});
test('started or unknown receipts, malformed receipt and orphaned result artifacts are never replayed',t=>{
 const f=fixture(t);f.stage();const q=createOpenCodeOperatorQueue(f.config);
 const identity={id,project:draft.project,model:draft.model,mode:draft.mode,sha256:hash(f.raw)};
 for(const receipt of [{...identity,status:'started'},{...identity,status:'unknown',exitCode:null},{...identity,status:'exited',exitCode:1},{...identity,sha256:'0'.repeat(64),status:'exited',exitCode:0}]){
  writeFileSync(f.receiptPath,JSON.stringify(receipt));
  assert.notEqual(q.list().items[0].status,'pending_approval');
  assert.throws(()=>q.run(id,hash(f.raw),()=>assert.fail('must not run')));
 }
 rmSync(f.receiptPath);
 for(const suffix of ['.jsonl','.json.final','.review.json']){
  const path=join(f.config.stateDir,id+suffix);writeFileSync(path,'orphan');
  assert.equal(q.list().items[0].status,'blocked');
  assert.throws(()=>q.run(id,hash(f.raw),()=>assert.fail('must not run')));
  rmSync(path);
 }
});
test('HTTP queue remains read-only; never accepts operator approve, run or cancellation routes',async t=>{
 const f=fixture(t),g=createOpenCodeGateway(f.config);f.stage();
 for(const suffix of ['/approve','/run','/cancel']){
  const r=await g(new Request('http://localhost/v1/code/jobs/'+id+suffix,{method:'POST',headers:{Authorization:'Bearer '+f.config.token}}));
  assert.equal(r.status,404);
 }
 const list=await g(new Request('http://localhost/v1/code/jobs',{headers:{Authorization:'Bearer '+f.config.token}}));
 assert.equal(list.status,200);
 const page=await list.json();assert.equal(page.items[0].status,'pending_approval');assert.ok(!JSON.stringify(page).includes(draft.prompt));
 assert.equal(createOpenCodeOperatorQueue(f.config).list().items[0].status,'pending_approval');
});
test('a competing operator sees exclusive start marker and cannot execute the same job',t=>{
 const f=fixture(t);f.stage();const a=createOpenCodeOperatorQueue(f.config),b=createOpenCodeOperatorQueue(f.config);
 let count=0;
 const r=a.run(id,hash(f.raw),()=>{
  count++;
  assert.equal(b.inspect(id).status,'started');
  assert.throws(()=>b.run(id,hash(f.raw),()=>assert.fail('duplicate execution')));
  return {status:null,error:new Error('timeout'),stdout:'partial'};
 });
 assert.equal(r.status,'unknown');assert.equal(count,1);
 assert.throws(()=>b.run(id,hash(f.raw),()=>assert.fail('retry denied')));
});
test('readback mismatch does not claim success or release the exclusive receipt',t=>{
 const f=fixture(t);f.stage();const q=createOpenCodeOperatorQueue(f.config);
 assert.throws(()=>q.run(id,hash(f.raw),()=>{
  f.stage({...draft,prompt:'Operator changed task mid-execution'});
  return {status:0,stdout:'test'};
 }));
 const receipt=JSON.parse(readFileSync(f.receiptPath,'utf8'));
 assert.equal(receipt.sha256,hash(f.raw));
 assert.equal(q.list().items[0].status,'blocked');
 assert.throws(()=>q.run(id,hash(f.raw),()=>assert.fail('replay')));
});
test('queue scan has a hard bound and oversized files never appear eligible',t=>{
 const f=fixture(t),q=createOpenCodeOperatorQueue(f.config);
 writeFileSync(join(f.config.incomingDir,id+'.json'),Buffer.alloc(360001,32));
 assert.equal(q.list().items[0].status,'blocked');
 for(let n=0;n<1000;n++)writeFileSync(join(f.config.incomingDir,'extra-'+n),'');
 assert.throws(()=>q.list(),/capacity/);
});

test('local exact hash rejection permanently closes only a pending job without execution or output',async t=>{
 const f=fixture(t);f.stage();const q=createOpenCodeOperatorQueue(f.config);
 assert.throws(()=>q.reject(id,'0'.repeat(64)));
 assert.equal(q.receipt(id).status,'pending_approval');
 const rejected=q.reject(id,hash(f.raw));
 assert.equal(rejected.status,'rejected');assert.equal(rejected.exitCode,null);
 assert.deepEqual(JSON.parse(readFileSync(f.receiptPath,'utf8')),rejected);
 assert.deepEqual(q.receipt(id),rejected);
 assert.throws(()=>q.run(id,hash(f.raw),()=>assert.fail('rejected jobs never execute')));
 assert.throws(()=>q.reject(id,hash(f.raw)));
 assert.equal(readFileSync(join(f.config.incomingDir,id+'.json'),'utf8'),f.raw);
 const g=createOpenCodeGateway(f.config),headers={Authorization:'Bearer '+f.config.token};
 const p=await g(new Request('https://gateway.example/v1/code/jobs',{headers}));
 assert.deepEqual((await p.json()).items,[rejected]);
 const s=await g(new Request('https://gateway.example/v1/code/jobs/'+id,{headers}));
 assert.deepEqual(await s.json(),rejected);
 const result=await g(new Request('https://gateway.example/v1/code/jobs/'+id+'/result',{headers}));
 assert.equal(result.status,404);
});

test('pending rejection cannot race or replace a started job and has no HTTP mutation endpoint',async t=>{
 const f=fixture(t);f.stage();const a=createOpenCodeOperatorQueue(f.config),b=createOpenCodeOperatorQueue(f.config);
 const g=createOpenCodeGateway(f.config),headers={Authorization:'Bearer '+f.config.token};
 const r=await g(new Request('https://gateway.example/v1/code/jobs/'+id+'/reject',{method:'POST',headers}));
 assert.equal(r.status,404);
 const executed=a.run(id,hash(f.raw),()=>{
  assert.throws(()=>b.reject(id,hash(f.raw)));
  assert.equal(b.receipt(id).status,'started');
  return {status:0,stdout:''};
 });
 assert.equal(executed.status,'exited');
 assert.throws(()=>b.reject(id,hash(f.raw)));
});

test('pending rejection respects revoked allowlists, stale task hashes and orphan artifacts',t=>{
 const f=fixture(t);f.stage();const q=createOpenCodeOperatorQueue(f.config);
 assert.throws(()=>createOpenCodeOperatorQueue({...f.config,models:[]}).reject(id,hash(f.raw)));
 const changed=f.stage({...draft,prompt:'changed'});
 assert.throws(()=>q.reject(id,hash(f.raw)));
 writeFileSync(join(f.config.stateDir,id+'.jsonl'),'orphan');
 assert.throws(()=>q.reject(id,hash(changed)));
 assert.equal(q.list().items[0].status,'blocked');
});
