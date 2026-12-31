import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8');
test('manual tool selection retains the deny/ask policy with typed tool rows',async()=>{
 const source=await read('src/backend/ai/agent/host/turnToolPolicy.ts');
 assert.match(source,/candidates\.map\(\(tool\): ToolCatalog\['tools'\]\[number\]/);
 assert.match(source,/tool\.approval === 'deny' \? 'deny' : 'ask'/);
});
test('preview attribution is suppressed without a verified public URL and alternative resolver always returns Promise',async()=>{
 const source=await read('src/backend/ai/agent/runtime/pi/piDurableModels.ts');
 assert.match(source,/userAgent: \{ custom: 'HayalAI\/0\.1\.0' \}/);
 assert.match(source,/attribution: null/);
 assert.match(source,/withHayalAlternativePermit\(choice,options\.sessionId\?\?'',async\(\)=>dependencies\.resolveModel/);
});
