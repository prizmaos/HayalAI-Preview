import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { modelRouteReadiness, summarizeModelCatalog } from '../src/backend/ai/hayal/catalogReadiness.ts';

const provider = (id, baseUrl, keys = 1, overrides = {}) => ({ id, isEnabled: true, authType: 'api-key', defaultChatEndpoint: 'openai-chat-completions', apiKeys: Array.from({ length: keys }, () => ({ isEnabled: true })), endpointConfigs: { 'openai-chat-completions': { baseUrl } }, ...overrides });
const model = (providerId, modelId, overrides = {}) => ({ id: `${providerId}::${modelId}`, providerId, modelId, isEnabled: true, isHidden: false, endpointTypes: ['openai-chat-completions'], ...overrides });

test('only an enabled official OpenRouter text route with a selected key qualifies locally', () => {
  const p = provider('openrouter', 'https://openrouter.ai/api/v1');
  const m = model(p.id, 'openrouter/free');
  assert.equal(modelRouteReadiness(p, m), 'primary');
  assert.equal(modelRouteReadiness(provider('openrouter', 'https://evil.test/api/v1'), m), 'manual');
  assert.equal(modelRouteReadiness(provider('openrouter', 'https://openrouter.ai/api/v1', 0), m), 'needs-key');
  assert.equal(modelRouteReadiness(provider('openrouter', 'https://openrouter.ai/api/v1', 2), m), 'needs-key');
  assert.equal(modelRouteReadiness(p, { ...m, endpointTypes: ['anthropic-messages'] }), 'manual');
  assert.equal(modelRouteReadiness(p, { ...m, isHidden: true }), 'inactive');
  assert.equal(modelRouteReadiness({ ...p, authType: 'oauth' }, m), 'needs-key');
});

test('alternatives require a single enabled user key; duplicate provider records do not create extra quota lanes', () => {
  const providers = [provider('g1', 'https://api.groq.com/openai/v1', 1, {presetProviderId: 'groq'}), provider('g2', 'https://api.groq.com/openai/v1/', 1, {presetProviderId: 'groq'}), provider('zhipu', 'https://api.z.ai/api/paas/v4', 2), provider('off', 'https://api.invalid', 1, {isEnabled:false})];
  const models = [model('g1','openai/gpt-oss-120b'), model('g2','openai/gpt-oss-120b'), model('zhipu','glm-4.7-flash'), model('off','text'), model('g1','image', {endpointTypes:['openai-images']}), model('g1','hidden',{isHidden:true}), model('missing','unknown')];
  const summary = summarizeModelCatalog(providers, models);
  assert.deepEqual(summary, {providerCount:4, enabledProviderCount:3, catalogModelCount:7, activeModelCount:4, primaryConfigured:false, alternativeLanes:['groq'], needsKeyCount:1, manualModelCount:1});
  assert.equal(modelRouteReadiness(providers[2],models[2]),'needs-key');
});

test('readiness has no network request or input credentials in summary; native settings use real catalog query', async () => {
  const p = provider('openrouter','https://openrouter.ai/api/v1',1,{apiKeys:[{isEnabled:true,key:'SECRET-fixture-only'}]});
  const m = model(p.id,'openrouter/free');
  const summary = summarizeModelCatalog([p],[m]);
  assert.equal(summary.primaryConfigured,true);
  assert.doesNotMatch(JSON.stringify(summary),/SECRET|https:\/\//);
  const screen = await readFile(new URL('../src/frontend/features/settings/model/ModelSettingsScreen.tsx', import.meta.url),'utf8');
  assert.match(screen,/useModels\(\)/);
  assert.match(screen,/useProviders\(\)/);
  assert.match(screen,/summarizeModelCatalog\(catalogProviders, catalogModels\)/);
  assert.match(screen,/modelRouteReadiness\(item\.provider, item\.model\)/);
  assert.match(screen,/hayalCatalog\.localOnly/);
});

test('every supported language has the readiness labels, with local counts and no silent quota claim', async () => {
  const keys = ['title','localOnly','providers','providerCount','models','modelCount','primary','primaryConfigured','primaryMissing','alternatives','alternativeCount','none','missingKeys','manual','error','loading','refresh','setup'];
  for (const lang of ['de-de','el-gr','en-us','es-es','fr-fr','it-it','ja-jp','pt-pt','ro-ro','ru-ru','tr-tr','vi-vn','zh-cn','zh-tw']) {
    const locale=JSON.parse(await readFile(new URL(`../src/frontend/i18n/locales/${lang}.json`, import.meta.url),'utf8'));
    for(const key of keys) assert.ok(locale[`hayalCatalog.${key}`],`${lang}:${key}`);
    assert.match(locale['hayalCatalog.providerCount'],/\{\{total\}\}/);
    assert.match(locale['hayalCatalog.providerCount'],/\{\{enabled\}\}/);
    assert.match(locale['hayalCatalog.alternativeCount'],/\{\{count\}\}/);
    assert.match(locale['hayalCatalog.alternativeCount'],/\{\{lanes\}\}/);
  }
});
