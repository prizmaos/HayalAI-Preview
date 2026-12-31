import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {pickerFallbackLane} from '../src/backend/ai/hayal/fallbackPicker.ts';
const item=(provider,model,base)=>({provider:{id:provider,endpointConfigs:{'openai-chat-completions':{baseUrl:base}}},model:{modelId:model}});
test('only exact supported text alternatives appear',()=>{
 assert.equal(pickerFallbackLane(item('zhipu','glm-4.7-flash','https://api.z.ai/api/paas/v4/')),'zai');
 assert.equal(pickerFallbackLane(item('groq','openai/gpt-oss-120b','https://api.groq.com/openai/v1')),'groq');
 assert.equal(pickerFallbackLane(item('openrouter','openrouter/free','https://openrouter.ai/api/v1')),null);
 assert.equal(pickerFallbackLane(item('groq','openai/gpt-oss-120b','https://evil.test/openai/v1')),null);
 assert.equal(pickerFallbackLane(item('zhipu','glm-5','https://api.z.ai/api/paas/v4')),null);
});
test('prefer actual wire ID and official preset, fail closed on absent endpoint',()=>{
 const i=item('custom','display','https://api.groq.com/openai/v1');
 i.provider.presetProviderId='groq';i.model.apiModelId='openai/gpt-oss-120b';
 assert.equal(pickerFallbackLane(i),'groq');
 delete i.provider.endpointConfigs;assert.equal(pickerFallbackLane(i),null);
});
test('only fallback drawer filtered; on-select revalidates and focus refreshes grant',async()=>{
 const s=await readFile(new URL('../src/frontend/features/settings/model/ModelSettingsScreen.tsx',import.meta.url),'utf8');
 assert.match(s,/isModelVisible=\{fallbackPicker \? isFallbackModelVisible : activeKind === 'naming' \? isNamingModelVisible : undefined\}/);
 assert.match(s,/const lane = pickerFallbackLane\(item\)/);
 assert.match(s,/useFocusEffect\(useCallback\(\(\) => \{ setFallbackChoices\(configuredHayalAlternatives\(\)\); \}, \[\]\)\)/);
});
