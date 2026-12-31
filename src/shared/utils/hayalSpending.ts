import { createMMKV } from 'react-native-mmkv';
import { digestStringAsync, CryptoDigestAlgorithm, randomUUID } from 'expo-crypto';
import type { ResolvedProviderConnection } from '@/backend/ai/provider/providerConnection';
import type { Model } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';
import { hayalCredentialEpoch } from './hayalFallbackConsent';
import { createManualApproval, decodeManualApproval, manualRouteMaterial, matchesManualApproval, type ManualApproval, type ManualApprovalIdentity, type ManualPurpose } from './hayalManualApprovalPolicy';

/** Device-local safety mode and one-request approval. Never persist raw route or credential material. */
const store = createMMKV({ id: 'hayalai-spending-consent' });
const MODE = 'mode', PERMIT = 'permit';
let operationVersion=0;
export function hayalFreeOnly(): boolean { return store.getString(MODE) !== 'manual'; }
export function revokeHayalManualApproval() { operationVersion++; store.remove(PERMIT); }
export function setHayalFreeOnly(free: boolean) {
  store.set(MODE, free ? 'free' : 'manual');
  revokeHayalManualApproval();
}
export function readHayalManualApproval(now=Date.now()): ManualApproval|null {
  if (hayalFreeOnly()) return null;
  const raw=store.getString(PERMIT);
  const permit=decodeManualApproval(raw,now);
  if(raw&&!permit)revokeHayalManualApproval();
  return permit;
}
async function approvalIdentity(provider:Provider,model:Model,connection:ResolvedProviderConnection,purpose:ManualPurpose):Promise<ManualApprovalIdentity>{
  if(provider.id!==model.providerId)throw Error('Model sağlayıcısı değişti.');
  const enabledKeyIds=provider.apiKeys.filter(key=>key.isEnabled).map(key=>key.id);
  // One explicit credential instead of an unexpected rotation between paid accounts.
  if(provider.authType==='api-key'&&enabledKeyIds.length>1)throw Error('Tek istek izni için bir etkin API anahtarı seçin.');
  const credentialEpoch=hayalCredentialEpoch(provider.id);
  const material=manualRouteMaterial({providerId:provider.id,presetProviderId:provider.presetProviderId,modelId:model.id,wireModelId:connection.wireModelId,authType:provider.authType,endpointType:connection.endpointType,adapterFamily:connection.adapterFamily,baseUrl:connection.baseUrl,headers:connection.headers,enabledKeyIds,credentialEpoch,providerEnabled:provider.isEnabled,modelEnabled:model.isEnabled,modelHidden:model.isHidden,providerSettings:provider.settings});
  const routeDigest=await digestStringAsync(CryptoDigestAlgorithm.SHA256,material);
  if(credentialEpoch!==hayalCredentialEpoch(provider.id))throw Error('Kimlik bilgisi değişti. Yeniden onaylayın.');
  return {providerId:provider.id,modelId:model.id,wireModelId:connection.wireModelId,purpose,routeDigest};
}
export async function grantHayalNextModel(provider:Provider,model:Model,connection:ResolvedProviderConnection,purpose:ManualPurpose,expectedEpoch:string):Promise<ManualApproval>{
  if(hayalFreeOnly())throw Error('Önce ücretli model el ile onay modunu seçin.');
  if(expectedEpoch!==hayalCredentialEpoch(provider.id))throw Error('Kimlik bilgisi değişti. Yeniden onaylayın.');
  const version=++operationVersion;
  const identity=await approvalIdentity(provider,model,connection,purpose);
  if(hayalFreeOnly()||version!==operationVersion||expectedEpoch!==hayalCredentialEpoch(provider.id))throw Error('Onay değişti veya kaldırıldı.');
  const approval=createManualApproval(identity,randomUUID());
  store.set(PERMIT,JSON.stringify(approval));
  return approval;
}
export async function consumeHayalNextModel(provider:Provider,model:Model,connection:ResolvedProviderConnection,purpose:ManualPurpose):Promise<ManualApproval|null>{
  if(hayalFreeOnly())return null;
  const raw=store.getString(PERMIT);const permit=decodeManualApproval(raw);
  if(!permit){if(raw)revokeHayalManualApproval();return null;}
  // Do not clear an unrelated pending approval. A matching request claims it before network.
  if(permit.providerId!==provider.id||permit.modelId!==model.id||permit.wireModelId!==connection.wireModelId||permit.purpose!==purpose)return null;
  try{
    const identity=await approvalIdentity(provider,model,connection,purpose);
    if(hayalFreeOnly()||store.getString(PERMIT)!==raw)return null;
    if(!matchesManualApproval(permit,identity)){revokeHayalManualApproval();return null;}
    operationVersion++;store.remove(PERMIT);
    return permit;
  }catch{if(store.getString(PERMIT)===raw)revokeHayalManualApproval();return null;}
}
/** Re-evaluate exact selected state immediately before forwarding a claimed request. */
export async function verifyHayalManualApproval(permit:ManualApproval,provider:Provider,model:Model,connection:ResolvedProviderConnection,purpose:ManualPurpose):Promise<void>{
  if(hayalFreeOnly())throw Error('Ücretsiz mod etkin; istek durduruldu.');
  const identity=await approvalIdentity(provider,model,connection,purpose);
  if(hayalFreeOnly()||!matchesManualApproval(permit,identity))throw Error('Model, uç nokta, kimlik bilgisi veya tek istek onayı değişti.');
}
