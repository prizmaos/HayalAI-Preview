import { freeLane, hasSingleEnabledFreeKey } from './freeAlternative.ts';

const TEXT_ENDPOINT = 'openai-chat-completions';
type Lane = 'zai' | 'groq';
type ProviderRecord = {
  id: string;
  presetProviderId?: string | null;
  isEnabled: boolean;
  authType: string;
  apiKeys: readonly { isEnabled: boolean }[];
  defaultChatEndpoint?: string;
  endpointConfigs?: { 'openai-chat-completions'?: { baseUrl?: string | null } | null } | null;
};
type ModelRecord = {
  id: string;
  providerId: string;
  modelId: string;
  apiModelId?: string | null;
  isEnabled: boolean;
  isHidden: boolean;
  endpointTypes?: readonly string[];
};
export type ModelRouteReadiness = 'inactive' | 'primary' | Lane | 'needs-key' | 'manual';

/** Local catalogue readiness, never a live account, price, quota or model-support claim. */
export function modelRouteReadiness(provider: ProviderRecord | undefined, model: ModelRecord): ModelRouteReadiness {
  if (!provider?.isEnabled || provider.id !== model.providerId || !model.isEnabled || model.isHidden) return 'inactive';
  // The automatic routes support only the chat-completions protocol. Ambiguous or other routes
  // are not treated as free, even if they use a familiar model name.
  const endpoint = model.endpointTypes?.length === 1 ? model.endpointTypes[0] :
    !model.endpointTypes?.length ? provider.defaultChatEndpoint : undefined;
  if (endpoint !== TEXT_ENDPOINT) return 'manual';
  const lane = freeLane(provider.presetProviderId ?? provider.id, model.apiModelId ?? model.modelId,
    provider.endpointConfigs?.[TEXT_ENDPOINT]?.baseUrl ?? '');
  if (!lane) return 'manual';
  // Automatic execution requires one exact enabled credential. A locally enabled key does not
  // establish that the account is on a free plan: runtime verification/explicit consent still apply.
  if (!hasSingleEnabledFreeKey(provider.authType, provider.apiKeys)) return 'needs-key';
  return lane === 'openrouter' ? 'primary' : lane;
}

/** Read-only numbers from the locally registered rows; count distinct eligible alternative lanes,
 * not duplicate accounts, and never retain model content, endpoint addresses, or key values. */
export function summarizeModelCatalog(providers: readonly ProviderRecord[], models: readonly ModelRecord[]) {
  const providerById = new Map(providers.map(provider => [provider.id, provider]));
  const modelById = new Map(models.map(model => [model.id, model]));
  let activeModelCount = 0, needsKeyCount = 0, manualModelCount = 0, primaryConfigured = false;
  const alternatives = new Set<Lane>();
  for (const model of modelById.values()) {
    const state = modelRouteReadiness(providerById.get(model.providerId), model);
    if (state === 'inactive') continue;
    activeModelCount++;
    if (state === 'primary') primaryConfigured = true;
    else if (state === 'zai' || state === 'groq') alternatives.add(state);
    else if (state === 'needs-key') needsKeyCount++;
    else manualModelCount++;
  }
  return {
    providerCount: providerById.size,
    enabledProviderCount: [...providerById.values()].filter(provider => provider.isEnabled).length,
    catalogModelCount: modelById.size,
    activeModelCount,
    primaryConfigured,
    alternativeLanes: (['zai', 'groq'] as const).filter(lane => alternatives.has(lane)),
    needsKeyCount,
    manualModelCount,
  };
}
