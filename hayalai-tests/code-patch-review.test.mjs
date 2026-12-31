import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectCodePatch} from '../src/backend/ai/hayal/codePatchReview.ts';
const edit='diff --git a/src/main.ts b/src/main.ts\n--- a/src/main.ts\n+++ b/src/main.ts\n@@ -1,2 +1,2 @@\n old\n-before\n+after\n';
const add='diff --git a/src/new.ts b/src/new.ts\nnew file mode 100644\n--- /dev/null\n+++ b/src/new.ts\n@@ -0,0 +1,1 @@\n+new\n';
test('real git text patch counts verified hunks and paths, preserving bytes for explicit export',()=>{
 const x=inspectCodePatch(edit+add);
 assert.equal(x.ok,true);assert.deepEqual(x.files,[{path:'src/main.ts',kind:'modify',added:1,removed:1,hunks:1},{path:'src/new.ts',kind:'add',added:1,removed:0,hunks:1}]);assert.equal(x.added,2);assert.equal(x.removed,1);assert.equal(x.text,edit+add);
});
test('rejects malformed hunk count, unexpected metadata, traversal, binary and duplicates',()=>{
 for(const p of [edit.replace('-1,2','-1,8'),edit.replace('src/main.ts','../private'),edit.replace('+++ b/src/main.ts','+++ b/src/other.ts'),edit+'Binary files differ\n',edit+edit,edit.replace('--- a/','--- /'),edit.replace('@@','unsafe\n@@')])assert.equal(inspectCodePatch(p).ok,false,p);
});
test('flags sensitive paths and common credential-looking strings without exporting or sending',()=>{
 const env=edit.replaceAll('src/main.ts','.env.production');
 assert.equal(inspectCodePatch(env).ok,true);assert.equal(inspectCodePatch(env).restricted,true);
 const credential=edit.replace('+after','+api_key = "secret123"');
 assert.equal(inspectCodePatch(credential).restricted,true);
});
test('empty, huge, NUL, duplicate hunk ranges and file mode manipulation rejected',()=>{
 for(const p of ['', 'x'.repeat(300000),edit+'\x00',edit+'@@ -1,2 +1,2 @@\n old\n-before\n+after\n',edit.replace('--- a/','old mode 100755\nnew mode 100644\n--- a/')])assert.equal(inspectCodePatch(p).ok,false);
});
test('native entry uses explicit current reviewed text and clears draft when leaving',async()=>{
 const {readFileSync}=await import('node:fs');
 const screen=readFileSync(new URL('../src/frontend/features/settings/code/CodeStudioScreen.tsx',import.meta.url),'utf8');
 const settings=readFileSync(new URL('../src/frontend/features/settings/SettingsScreen.tsx',import.meta.url),'utf8');
 const route=readFileSync(new URL('../src/app/(drawer)/settings/code-studio.tsx',import.meta.url),'utf8');
 assert.match(settings,/router\.push\('\/settings\/code-studio'\)/);
 assert.match(route,/CodeStudioScreen/);
 for(const s of ['review.text!==current.current','current.current!==snapshot','inspectCodePatch(snapshot)','checked.restricted','shareTextFile','controller.abort()','setPatch(\'\')','Alert.alert'])assert.ok(screen.includes(s),s);
 assert.ok(!/\bfetch\(|eval\(|exec\(|execSync\(/.test(screen));
});
