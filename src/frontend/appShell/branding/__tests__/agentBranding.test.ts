import { hayalAgentDisplay } from '../agentBranding';
import { DEFAULT_INITIAL_AGENT_AVATAR } from '@/shared/data/types/agent';

test('renames only historical default identity without modifying stored agent', () => {
  const old = { id: 'legacy', name: 'Cherry Ajanı', avatar: DEFAULT_INITIAL_AGENT_AVATAR };
  expect(hayalAgentDisplay(old, 'HayalAI Ajanı')).toEqual({ ...old, name: 'HayalAI Ajanı' });
  expect(old.name).toBe('Cherry Ajanı');
  const custom = { name: 'Cherry Ajanı', avatar: '🌟' };
  expect(hayalAgentDisplay(custom, 'HayalAI Ajanı')).toBe(custom);
  const photo = { name: 'Cherry Ajanı', avatarUri: 'file:///custom.webp' };
  expect(hayalAgentDisplay(photo, 'HayalAI Ajanı')).toBe(photo);
  const named = { name: 'My custom agent' };
  expect(hayalAgentDisplay(named, 'HayalAI Ajanı')).toBe(named);
});
