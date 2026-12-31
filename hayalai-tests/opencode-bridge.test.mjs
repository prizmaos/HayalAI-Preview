import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { makeOpenCodeTask, parseOpenCodeTask } from '../src/backend/ai/hayal/openCodeTask.ts';
import { runApprovedTask } from '../server/hayalai/openCodeRunner.mjs';

const draft={id:'0a4cbd3b-1111-4aaa-8ddd-987654321abc',project:'hayalos',model:'openai/gpt-6.1-sol',mode:'review',prompt:'Find layout regressions.'};
const sha=s=>createHash('sha256').update(s,'utf8').digest('hex');
test('exact task JSON round trip',()=>{
 const task=makeOpenCodeTask(draft);
 assert.deepEqual(parseOpenCodeTask(JSON.stringify(task)),task);
 assert.equal(task.version,1);assert.equal(task.engine,'opencode');
});
test('rejects arbitrary paths, flags, credentials, unknown fields and invalid inputs',()=>{
 for(const x of [{project:'../other'},{project:'/root'},{model:'--auto'},{mode:'shell'},{prompt:'api_key=secret12345'},{prompt:'\0bad'},{prompt:'x'.repeat(20001)},{id:'other'},{token:'extra'}]){
  assert.throws(()=>makeOpenCodeTask({...draft,...x}));
 }
 assert.throws(()=>parseOpenCodeTask(JSON.stringify({...makeOpenCodeTask(draft),extra:'bad'})));
});
function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'hayal-oc-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const project=join(root,'hayalos'),state=join(root,'state');mkdirSync(project);mkdirSync(state);
 const config={workspaceRoot:root,stateDir:state,binary:'/usr/bin/opencode',models:[draft.model],projects:['hayalos'],timeoutMs:1000};
 const raw=JSON.stringify(makeOpenCodeTask(draft));
 return {root,project,state,config,raw,approval:sha(raw)};
}
test('executes one approved task via exact argument vector and stores terminal receipt',t=>{
 const f=fixture(t);const calls=[];
 const execute=(bin,args,opts)=>{calls.push([bin,args,opts]);return {status:0,stdout:'{"type":"text","text":"Inspect layout"}\n',stderr:''};};
 const out=runApprovedTask(f.raw,f.approval,f.config,execute);
 assert.equal(out.status,'exited');assert.equal(out.exitCode,0);assert.equal(out.id,draft.id);
 assert.equal(calls.length,1);assert.equal(calls[0][0],f.config.binary);
 assert.deepEqual(calls[0][1].slice(0,-1),['run','--standalone','--format','json','--model',draft.model,'--agent','plan']);
 assert.match(calls[0][1].at(-1),/Find layout regressions\./);
 assert.equal(calls[0][2].shell,false);assert.equal(calls[0][2].cwd,f.project);
 assert.equal(JSON.parse(readFileSync(join(f.state,draft.id+'.json'),'utf8')).status,'exited');
 assert.throws(()=>runApprovedTask(f.raw,f.approval,f.config,execute),/already/);
 assert.equal(calls.length,1);
});
test('rejects changed digest, unapproved model, project and symlink before invoking process',t=>{
 const f=fixture(t),execute=()=>assert.fail('must not execute');
 assert.throws(()=>runApprovedTask(f.raw,'0'.repeat(64),f.config,execute));
 assert.throws(()=>runApprovedTask(f.raw,f.approval,{...f.config,models:[]},execute));
 assert.throws(()=>runApprovedTask(f.raw,f.approval,{...f.config,projects:[]},execute));
 rmSync(f.project,{recursive:true});symlinkSync(f.state,f.project);
 assert.throws(()=>runApprovedTask(f.raw,f.approval,f.config,execute));
});
test('ambiguous outcome is not retried or marked success',t=>{
 const f=fixture(t);
 const result=runApprovedTask(f.raw,f.approval,f.config,()=>({status:null,error:new Error('timeout'),stdout:'',stderr:'sensitive stderr'}));
 assert.equal(result.status,'unknown');assert.equal(result.exitCode,null);
 assert.ok(!JSON.stringify(result).includes('sensitive stderr'));
 assert.throws(()=>runApprovedTask(f.raw,f.approval,f.config,()=>assert.fail()),/already/);
});

test('native Code Studio exposes local task export and all locale keys',()=>{
 const screen=readFileSync(new URL('../src/frontend/features/settings/code/CodeStudioScreen.tsx',import.meta.url),'utf8');
 const card=readFileSync(new URL('../src/frontend/features/settings/code/OpenCodeTaskCard.tsx',import.meta.url),'utf8');
 assert.match(screen,/<OpenCodeTaskCard\/>/);
 for(const token of ['makeOpenCodeTask','Alert.alert','shareTextFile','owner.abort()','current.current!==snapshot','pending.current'])assert.ok(card.includes(token),token);
 assert.ok(!/\beval\(|exec\(|execSync\(/.test(card));
 assert.ok(card.includes('client.stage(task,owner.signal)'));
 for(const name of ['tr-tr','en-us','de-de','el-gr','es-es','fr-fr','it-it','ja-jp','pt-pt','ro-ro','ru-ru','vi-vn','zh-cn','zh-tw']){
  const data=JSON.parse(readFileSync(new URL('../src/frontend/i18n/locales/'+name+'.json',import.meta.url),'utf8'));
  for(const key of ['title','hint','project','model','review','edit','prompt','export','confirm','cancel','error','worker','workerHint','workerAddress','token','stage','stageConfirm','jobId','poll','workerError','status.pending_approval','status.started','status.exited','status.failed','status.unknown','newJob'])assert.ok(data['openCode.'+key],name+':'+key);
 }
});
test('edit mode uses build agent only for separately approved task',t=>{
 const f=fixture(t),raw=JSON.stringify(makeOpenCodeTask({...draft,mode:'edit'}));
 assert.throws(()=>runApprovedTask(raw,f.approval,f.config,()=>assert.fail()));
 const result=runApprovedTask(raw,sha(raw),f.config,(_bin,args)=>{
  assert.equal(args[args.indexOf('--agent')+1],'build');return {status:1,stdout:'',stderr:'failure'};
 });
 assert.equal(result.status,'failed');assert.equal(result.exitCode,1);
});
test('real isolated fixture subprocess receives exact task and literal shell metacharacters',t=>{
 const f=fixture(t);
 const binary=join(f.root,'fake-opencode');
 writeFileSync(binary,'#!/usr/bin/env node\nconsole.log(JSON.stringify({args:process.argv.slice(2),cwd:process.cwd()}));\n',{mode:0o700});
 const raw=JSON.stringify(makeOpenCodeTask({...draft,prompt:'Review $(touch unintended) ; check `example`'}));
 const receipt=runApprovedTask(raw,sha(raw),{...f.config,binary,timeoutMs:5000});
 assert.equal(receipt.status,'exited');
 const output=JSON.parse(readFileSync(join(f.state,draft.id+'.jsonl'),'utf8'));
 assert.equal(output.cwd,f.project);
 assert.match(output.args.at(-1),/\$\(touch unintended\)/);
});
