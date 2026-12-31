import { MockImageModelV3 } from 'ai/test';
import { ENDPOINT_TYPE, MODEL_CAPABILITY } from '@cherrystudio/provider-registry';
import { AiService } from '@/backend/ai/AiService';
import { resolveProviderConnection } from '@/backend/ai/provider/providerConnection';
import { hayalCredentialEpoch } from '@/shared/utils/hayalFallbackConsent';
import { grantHayalNextModel, readHayalManualApproval, setHayalFreeOnly } from '@/shared/utils/hayalSpending';
import { createContractFixture } from './_harness/services';
import { installMockProvider } from './_harness/mockProvider';

jest.mock('expo-crypto', () => {
  const { createHash, randomUUID } = require('node:crypto') as typeof import('node:crypto');
  return { randomUUID, CryptoDigestAlgorithm: { SHA256: 'SHA-256' }, digestStringAsync: async (_algorithm: string, value: string) => createHash('sha256').update(value).digest('hex') };
});
jest.mock('expo/fetch', () => ({ fetch: jest.fn(async () => { throw new Error('Unexpected native fetch'); }) }));

beforeEach(() => { setHayalFreeOnly(true); jest.spyOn(globalThis,'fetch').mockRejectedValue(new Error('Unexpected actual network request')); });
afterEach(() => { setHayalFreeOnly(true); jest.restoreAllMocks(); });

test('actual AiService image entry rejects absent or wrong-purpose consent and admits a single explicitly approved mocked model call', async () => {
  const fixture=createContractFixture({ capabilities:[MODEL_CAPABILITY.IMAGE_GENERATION], modelId:'contract-image', modelOverrides:{endpointTypes:[ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION]}, providerOverrides:{apiKeys:[{id:'key-1',isEnabled:true}]} });
  const connection=resolveProviderConnection(fixture.provider,fixture.model);
  const doGenerate=jest.fn(async()=>({ images:['iVBORw0KGgo='],response:{headers:{},modelId:'contract-image',timestamp:new Date('2026-08-08T00:00:00.000Z')},usage:{inputTokens:3,outputTokens:5,totalTokens:8},warnings:[] }));
  const restore=installMockProvider({image:new MockImageModelV3({modelId:fixture.model.modelId,provider:'contract-provider',doGenerate})});
  try {
    const service=new AiService(fixture.services);
    const input={ mode:'generate' as const, paramValues:{}, prompt:'Mock fixture only', uniqueModelId:fixture.model.id };
    await expect(service.generateImage(input)).rejects.toThrow('tek kullanımlık');
    expect(doGenerate).not.toHaveBeenCalled();
    setHayalFreeOnly(false);
    const wrong=await grantHayalNextModel(fixture.provider,fixture.model,connection,'translation',hayalCredentialEpoch(fixture.provider.id));
    await expect(service.generateImage(input)).rejects.toThrow('tek kullanımlık');
    expect(readHayalManualApproval()?.id).toBe(wrong.id);
    const granted=await grantHayalNextModel(fixture.provider,fixture.model,connection,'image',hayalCredentialEpoch(fixture.provider.id));
    await expect(service.generateImage({...input,apiKeyOverride:'fixture-only-override'})).rejects.toThrow('tek kullanımlık');
    expect(readHayalManualApproval()?.id).toBe(granted.id);
    await expect(service.generateImage(input)).resolves.toMatchObject({images:[{base64:'iVBORw0KGgo='}]});
    expect(doGenerate).toHaveBeenCalledTimes(1);
    expect(readHayalManualApproval()).toBeNull();
    await expect(service.generateImage(input)).rejects.toThrow('tek kullanımlık');
    expect(doGenerate).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(jest.requireMock('expo/fetch').fetch).not.toHaveBeenCalled();
  } finally { restore(); }
});
