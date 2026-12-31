import { freeLane } from './freeAlternative.ts';

type PickerCandidate = {
  provider: {
    id: string;
    presetProviderId?: string | null;
    endpointConfigs?: { 'openai-chat-completions'?: { baseUrl?: string | null } | null } | null;
  };
  model: { modelId: string; apiModelId?: string | null };
};

/** Filtering is presentation only. Revalidate selection and keep all other model lists intact. */
export function pickerFallbackLane(item: PickerCandidate): 'zai' | 'groq' | null {
  const lane = freeLane(
    item.provider.presetProviderId ?? item.provider.id,
    item.model.apiModelId ?? item.model.modelId,
    item.provider.endpointConfigs?.['openai-chat-completions']?.baseUrl ?? '',
  );
  return lane === 'zai' || lane === 'groq' ? lane : null;
}
