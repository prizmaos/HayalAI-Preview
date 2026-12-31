import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as review from '../src/backend/ai/hayal/codePatchReview.ts';
const { simulateCodePatchFile, pagePatchText } = review;
const patch=(body,path='src/main.ts',mode='')=>'diff --git a/'+path+' b/'+path+'\n'+mode+'--- '+(mode.startsWith('new')?'/dev/null':'a/'+path)+'\n+++ '+(mode.startsWith('deleted')?'/dev/null':'b/'+path)+'\n'+body;
const change=patch('@@ -2,2 +2,3 @@\n same\n-old\n+new\n+more\n@@ -6 +7 @@\n-last\n+end\n');
test('exact local simulation preserves untouched text and checks cumulative old/new hunk positions',()=>{
 const base='intro\nsame\nold\nuntouched\nkeep\nlast\ntrailer\n';
 assert.deepEqual(simulateCodePatchFile(change,'src/main.ts',base),{ok:true,text:'intro\nsame\nnew\nmore\nuntouched\nkeep\nend\ntrailer\n',added:3,removed:2});
 assert.equal(simulateCodePatchFile(change,'src/main.ts',base.replace('same','different')).ok,false);
 assert.equal(simulateCodePatchFile(change,'src/main.ts',base.replace('old','different')).ok,false);
 // New positions cannot lie, and an out-of-range old start cannot be fuzzily relocated.
 assert.equal(simulateCodePatchFile(change.replace('+7 @@','+8 @@'),'src/main.ts',base).ok,false);
 assert.equal(simulateCodePatchFile(change.replace('-6 +7','-8 +7'),'src/main.ts',base).ok,false);
});
test('zero-line insertion and deletion honor unified-diff anchors; no implicit file writes',()=>{
 const insert=patch('@@ -1,0 +2 @@\n+inserted\n');
 assert.equal(simulateCodePatchFile(insert,'src/main.ts','first\nsecond\n').text,'first\ninserted\nsecond\n');
 const del=patch('@@ -2 +1,0 @@\n-second\n');
 assert.equal(simulateCodePatchFile(del,'src/main.ts','first\nsecond\nthird\n').text,'first\nthird\n');
 const added=patch('@@ -0,0 +1 @@\n+hello\n','src/main.ts','new file mode 100644\n');
 assert.equal(simulateCodePatchFile(added,'src/main.ts','').text,'hello\n');
 assert.equal(simulateCodePatchFile(added,'src/main.ts','existing\n').ok,false);
 const deleted=patch('@@ -1 +0,0 @@\n-hello\n','src/main.ts','deleted file mode 100644\n');
 assert.equal(simulateCodePatchFile(deleted,'src/main.ts','hello\n').text,'');
 assert.equal(simulateCodePatchFile(deleted,'src/main.ts','hello\nextra\n').ok,false);
});
test('exact terminal newline markers and untouched end of file are preserved; unsupported CRLF rejected',()=>{
 const noFinal=patch('@@ -1 +1 @@\n-old\n\\ No newline at end of file\n+new\n\\ No newline at end of file\n');
 assert.equal(simulateCodePatchFile(noFinal,'src/main.ts','old').text,'new');
 assert.equal(simulateCodePatchFile(noFinal,'src/main.ts','old\n').ok,false);
 const removeNewline=patch('@@ -1 +1 @@\n-old\n+new\n\\ No newline at end of file\n');
 assert.equal(simulateCodePatchFile(removeNewline,'src/main.ts','old\n').text,'new');
 assert.equal(simulateCodePatchFile(removeNewline,'src/main.ts','old\ntrailing\n').ok,false);
 const untouched=patch('@@ -1 +1 @@\n-old\n+new\n');
 assert.equal(simulateCodePatchFile(untouched,'src/main.ts','old\ntrailing').text,'new\ntrailing');
 assert.equal(simulateCodePatchFile(untouched,'src/main.ts','old').ok,false);
 assert.equal(simulateCodePatchFile(untouched,'src/main.ts','old\r\n').ok,false);
});
test('rejects stale/wrong files, malformed patches and oversized text/output, does not expose mismatching base content',()=>{
 const other=simulateCodePatchFile(change,'private.ts','private secret');
 assert.equal(other.ok,false);assert.ok(!JSON.stringify(other).includes('private secret'));
 assert.equal(simulateCodePatchFile(change,'src/main.ts','x'.repeat(200001)).ok,false);
 assert.equal(simulateCodePatchFile(change+'binary\n','src/main.ts','').ok,false);
 const oversized=patch('@@ -1,0 +2 @@\n+'+'x'.repeat(100001)+'\n');
 assert.equal(simulateCodePatchFile(oversized,'src/main.ts','y'.repeat(100000)+'\n').ok,false);
});
test('bounded result preview pages preserve real line numbers and explicit terminal newline status',()=>{
 const text=Array.from({length:82},(_,i)=>i===40?'x'.repeat(5001):'line '+(i+1)).join('\n')+'\n';
 const page=pagePatchText(text,1);
 assert.equal(page.totalLines,82);assert.equal(page.pageCount,3);assert.equal(page.rows.length,40);assert.equal(page.rows[0].number,41);assert.equal(page.rows[0].text.length,4000);assert.equal(page.rows[0].truncated,true);assert.equal(page.endsWithNewline,true);
 assert.equal(pagePatchText(text,99).page,2);assert.equal(pagePatchText(text,99).rows.length,2);
 assert.equal(pagePatchText('',0).totalLines,0);assert.equal(pagePatchText('text',0).endsWithNewline,false);
});
test('native code studio simulates only selected current reviewed patch, clears all ephemeral original/result data',async()=>{
 const {readFileSync}=await import('node:fs');
 const screen=readFileSync(new URL('../src/frontend/features/settings/code/CodeStudioScreen.tsx',import.meta.url),'utf8');
 const locale=JSON.parse(readFileSync(new URL('../src/frontend/i18n/locales/tr-tr.json',import.meta.url),'utf8'));
 for(const s of ['simulateCodePatchFile(review.text,selectedPath,base)','review.text!==current.current','setBase(\'\')','setSimulation(null)','setSelectedPath(null)','pagePatchText(simulation.text,page)','row.truncated','t(\'codeStudio.simulate\')','t(\'codeStudio.original\')'])assert.ok(screen.includes(s),s);
 // No new route for sending original code, applying patches or executing commands.
 assert.equal((screen.match(/shareTextFile\(/g)||[]).length,1);
 assert.ok(!/\bfetch\(|eval\(|exec\(|execSync\(/.test(screen));
 assert.ok(locale['codeStudio.simulate']);
});
