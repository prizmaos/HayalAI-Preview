import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { invalidateHayalCredentialEpoch } from '@/shared/utils/hayalFallbackConsent';
import type { ApiKeyEntry } from '@/shared/data/types/provider';
const PREFIX = 'hayalai-key:';
const opts = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
function ref(key:string): string | null {
 return /^hayalai-key:[0-9a-f-]{36}$/i.test(key) ? key.slice(PREFIX.length) : null;
}
export function assertHayalSecureRefs(entries: ApiKeyEntry[]): ApiKeyEntry[] {
 if (entries.some((e) => !ref(e.key))) throw new Error('HayalAI API anahtarı yalnız güvenli cihaz kasasında saklanabilir.');
 return entries;
}
export async function hydrateHayalKey(providerId:string, entry:ApiKeyEntry):Promise<ApiKeyEntry> {
 const r=ref(entry.key); if(!r) throw new Error('Güvenli API anahtarı gerekli; anahtarı cihazda yeniden girin.');
 const stored=await SecureStore.getItemAsync('hayalai.provider.'+r,opts);if(!stored)throw new Error('Cihaz kasasında anahtar bulunamadı.');
 const v=JSON.parse(stored);
 if(v.providerId!==providerId||v.keyId!==entry.id||typeof v.value!=='string'||!v.value)throw new Error('Anahtar kimliği eşleşmiyor.');
 return {...entry,key:v.value};
}
export async function hydrateHayalKeys(providerId:string, entries:ApiKeyEntry[]) {
 return Promise.all(entries.map((entry)=>hydrateHayalKey(providerId,entry)));
}
export async function storeHayalKeys(providerId:string, entries:ApiKeyEntry[]):Promise<ApiKeyEntry[]> {
 const result:ApiKeyEntry[]=[];
 for (const entry of entries) {
  if(ref(entry.key)){await hydrateHayalKey(providerId,entry);result.push(entry);continue;}
  if(!entry.key||entry.key.length>4096||/[\r\n\0]/.test(entry.key))throw new Error('API anahtarı geçersiz.');
  const id=Crypto.randomUUID();
  invalidateHayalCredentialEpoch(providerId);
  // Immutable reference: DB transaction failure cannot overwrite a previous key.
  await SecureStore.setItemAsync('hayalai.provider.'+id,JSON.stringify({providerId,keyId:entry.id,value:entry.key}),opts);
  result.push({...entry,key:PREFIX+id});
 }
 return result;
}
