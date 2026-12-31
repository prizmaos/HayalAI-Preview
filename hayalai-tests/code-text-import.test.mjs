import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as module from '../src/frontend/features/settings/code/codeTextImport.ts';
const { readCodeText, CODE_TEXT_MAX_BYTES, canCommitCodeImport }=module;
const utf8=(s)=>new TextEncoder().encode(s);
function reader(bytes,{chunk=65536,fail=false,onRead}={}){
 let offset=0,opened=0,closed=0,requests=[];
 return {open(){opened++;return {async readBytes(n){requests.push(n);onRead?.();if(fail)throw Error('private filename');const next=bytes.slice(offset,offset+Math.min(n,chunk));offset+=next.length;return next;},close(){closed++;}}}, stats:()=>({opened,closed,requests,offset})};
}
test('reads only bounded chunks, preserves exact UTF-8 text, CRLF and BOM and closes',async()=>{
 const text='\uFEFFmerhaba\r\n🌸\tbitir\n';
 const src=reader(utf8(text),{chunk:3});
 assert.deepEqual(await readCodeText(src.open,undefined,new AbortController().signal),{ok:true,text});
 const stats=src.stats();assert.equal(stats.closed,1);assert.ok(stats.requests.every(n=>n<=65536));assert.equal(stats.offset,utf8(text).length);
});
test('byte and character limits fail closed, never reads a known huge file, rejects inconsistent sizes',async()=>{
 const known=reader(utf8('x'));
 assert.equal((await readCodeText(known.open,CODE_TEXT_MAX_BYTES+1,new AbortController().signal)).reason,'too_large');
 assert.equal(known.stats().opened,0);
 const oversized=reader(new Uint8Array(CODE_TEXT_MAX_BYTES+20).fill(65));
 assert.equal((await readCodeText(oversized.open,undefined,new AbortController().signal)).reason,'too_large');
 assert.equal(oversized.stats().offset,CODE_TEXT_MAX_BYTES+1);assert.equal(oversized.stats().closed,1);
 const chars=reader(utf8('x'.repeat(200001)));
 assert.equal((await readCodeText(chars.open,undefined,new AbortController().signal)).reason,'too_large');
 const mismatch=reader(utf8('abc'));
 assert.equal((await readCodeText(mismatch.open,4,new AbortController().signal)).reason,'unreadable');
});
test('strict malformed UTF-8 and binary controls not repaired or exposed; read error closes',async()=>{
 for(const bytes of [new Uint8Array([0xc0,0xaf]),new Uint8Array([0xff]),new Uint8Array([65,0,66]),new Uint8Array([27,65])]){
  const src=reader(bytes);assert.deepEqual(await readCodeText(src.open,undefined,new AbortController().signal),{ok:false,reason:'invalid_text'});assert.equal(src.stats().closed,1);
 }
 const broken=reader(utf8('abc'),{fail:true});
 assert.deepEqual(await readCodeText(broken.open,undefined,new AbortController().signal),{ok:false,reason:'unreadable'}); assert.equal(broken.stats().closed,1);
});
test('cancellation before or during reading and stale route/path/draft prevent commit',async()=>{
 const ctrl=new AbortController();const src=reader(utf8('secret'),{onRead:()=>ctrl.abort()});
 assert.deepEqual(await readCodeText(src.open,undefined,ctrl.signal),{ok:false,reason:'stale'});assert.equal(src.stats().closed,1);
 const already=reader(utf8('secret'));
 assert.equal((await readCodeText(already.open,undefined,ctrl.signal)).reason,'stale');assert.equal(already.stats().opened,0);
 const owner=new AbortController(),snapshot={owner,revision:7,path:'src/a.ts'};
 assert.equal(canCommitCodeImport(snapshot,{owner,revision:7,path:'src/a.ts'}),true);
 for(const fresh of [{owner:new AbortController(),revision:7,path:'src/a.ts'},{owner,revision:8,path:'src/a.ts'},{owner,revision:7,path:'src/b.ts'},{owner:null,revision:7,path:'src/a.ts'}])assert.equal(canCommitCodeImport(snapshot,fresh),false);
 owner.abort();assert.equal(canCommitCodeImport(snapshot,{owner,revision:7,path:'src/a.ts'}),false);
});
test('actual native pick attaches only one selected file, exact draft gate and no automatic provider/share',async()=>{
 const {readFileSync}=await import('node:fs');
 const s=readFileSync(new URL('../src/frontend/features/settings/code/CodeStudioScreen.tsx',import.meta.url),'utf8');
 for(const x of ["getDocumentAsync","copyToCacheDirectory:false","multiple:false","FileMode.ReadOnly","readCodeText(","canCommitCodeImport(","maxLength={200001}","t('codeStudio.pickPatch')","t('codeStudio.pickOriginal')"])assert.ok(s.includes(x),x);
 assert.equal((s.match(/shareTextFile\(/g)||[]).length,1);
 assert.ok(!/\bfetch\(|\.delete\(|\.copy\(|\.write\(|eval\(|exec\(/.test(s));
});
