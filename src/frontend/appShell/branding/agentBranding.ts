import { DEFAULT_INITIAL_AGENT_AVATAR } from '@/shared/data/types/agent';

// Exact historical defaults only, not arbitrary user names or third-party service identities.
const LEGACY_DEFAULT_NAMES = new Set(["Cherry Agent","Πράκτορας Cherry","Cherie","Cherry Agente","Agent Cherry","Cherry エージェント","Агент Cherry","Cherry Ajanı","Tác nhân Cherry","Cherry 小助手"]);

export function hayalAgentDisplay<T extends { name: string; avatar?: string | null; avatarUri?: string | null }>(
  agent: T,
  localizedDefaultName: string,
): T {
  if (!agent.avatarUri && (!agent.avatar || agent.avatar === DEFAULT_INITIAL_AGENT_AVATAR) &&
      LEGACY_DEFAULT_NAMES.has(agent.name)) {
    return { ...agent, name: localizedDefaultName };
  }
  return agent;
}
