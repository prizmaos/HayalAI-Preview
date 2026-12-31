import { resolveProviderConnection } from '@/backend/ai/provider/providerConnection';
import { createHayalManualSubmissionFetch } from '@/backend/ai/hayal/freePolicy';
import type { Model } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';
import { hayalCredentialEpoch, invalidateHayalCredentialEpoch } from '../hayalFallbackConsent';
import { consumeHayalNextModel, grantHayalNextModel, readHayalManualApproval, revokeHayalManualApproval, setHayalFreeOnly, verifyHayalManualApproval } from '../hayalSpending';

jest.mock('expo-crypto', () => {
  const { createHash, randomUUID } = require('node:crypto') as typeof import('node:crypto');
  return {
    randomUUID,
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digestStringAsync: async (_algorithm: string, value: string) => createHash('sha256').update(value).digest('hex'),
  };
});

const provider: Provider = {
  id: 'scoped-provider', name: 'Scoped provider', isEnabled: true, authType: 'api-key',
  apiKeys: [{ id: 'selected-key', isEnabled: true }],
  apiFeatures: { arrayContent: true, reportsActualCost: false, serviceTier: false, streamOptions: true, verbosity: false },
  defaultChatEndpoint: 'openai-chat-completions',
  endpointConfigs: { 'openai-chat-completions': { baseUrl: 'https://example.invalid/v1', adapterFamily: 'openai-compatible' } },
  settings: {},
};
const model: Model = {
  id: 'scoped-provider::model', providerId: provider.id, modelId: 'model', name: 'Test model',
  capabilities: [], isEnabled: true, isHidden: false, isDeprecated: false, supportsStreaming: true,
};
const connection = resolveProviderConnection(provider, model);
const grant = (purpose: 'agent' | 'translation' | 'naming' | 'image' = 'agent') => grantHayalNextModel(provider, model, connection, purpose, hayalCredentialEpoch(provider.id));

beforeEach(() => setHayalFreeOnly(true));
afterEach(() => setHayalFreeOnly(true));

test('free mode denies manual grants; a real MMKV mock receipt can be claimed once by exact purpose', async () => {
  await expect(grant()).rejects.toThrow();
  setHayalFreeOnly(false);
  const permit = await grant('translation');
  expect(readHayalManualApproval()?.id).toBe(permit.id);
  expect(await consumeHayalNextModel(provider, model, connection, 'naming')).toBeNull();
  expect(readHayalManualApproval()?.id).toBe(permit.id);
  expect(await consumeHayalNextModel(provider, model, connection, 'translation')).toEqual(permit);
  expect(readHayalManualApproval()).toBeNull();
  expect(await consumeHayalNextModel(provider, model, connection, 'translation')).toBeNull();
  await expect(verifyHayalManualApproval(permit, provider, model, connection, 'translation')).resolves.toBeUndefined();
});

test('concurrent identical claims do not both obtain the single-use receipt', async () => {
  setHayalFreeOnly(false);
  const permit = await grant();
  const claims=await Promise.all([consumeHayalNextModel(provider,model,connection,'agent'),consumeHayalNextModel(provider,model,connection,'agent')]);
  expect(claims.filter(Boolean)).toEqual([permit]);
  expect(readHayalManualApproval()).toBeNull();
});

test('credential changes, changed route, and explicit mode reset stop even a claimed permit',async()=>{
  setHayalFreeOnly(false);
  const captured = hayalCredentialEpoch(provider.id);
  invalidateHayalCredentialEpoch(provider.id);
  await expect(grantHayalNextModel(provider,model,connection,'agent',captured)).rejects.toThrow();
  const permit = await grant();
  const claimed = await consumeHayalNextModel(provider,model,connection,'agent');
  expect(claimed).toEqual(permit);
  await expect(verifyHayalManualApproval(permit,provider,model,{...connection,baseUrl:'https://changed.invalid/v1'},'agent')).rejects.toThrow();
  invalidateHayalCredentialEpoch(provider.id);
  await expect(verifyHayalManualApproval(permit,provider,model,connection,'agent')).rejects.toThrow();
  const next=await grant();
  setHayalFreeOnly(true);
  await expect(verifyHayalManualApproval(next,provider,model,connection,'agent')).rejects.toThrow();
});

test('revocation or credential change while digest resolves leaves no pending grant and no provider call', async () => {
  setHayalFreeOnly(false);
  const pending = grant('image');
  revokeHayalManualApproval();
  await expect(pending).rejects.toThrow();
  expect(readHayalManualApproval()).toBeNull();
  const permit=await grant('image');
  expect(await consumeHayalNextModel(provider,model,connection,'image')).toEqual(permit);
  const send=jest.fn(async()=>new Response('ok')) as unknown as typeof fetch;
  const guarded=createHayalManualSubmissionFetch(send,connection.baseUrl,()=>verifyHayalManualApproval(permit,provider,model,connection,'image'));
  invalidateHayalCredentialEpoch(provider.id);
  await expect(guarded('https://example.invalid/v1/images',{method:'POST'})).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
});
