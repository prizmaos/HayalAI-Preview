import type { AgentMode, AgentToolApprovalMode } from '@/shared/data/types/agent';
import { isDelegatableBuiltInCapability } from '@/shared/data/types/builtInTool';
import { hayalFreeOnly } from '@/shared/utils/hayalSpending';

import type { RuntimeCapabilities, RuntimeModelPreflight, RuntimeWebTools } from '../runtime';
import { RUN_JS_TOOL_NAME } from '../tools/runJsTool';
import type { TurnPlan, TurnScope } from './turnPreparation';

type ToolScope = Pick<TurnScope, 'delegated' | 'readOnlyTools'>;
type ToolCatalog = Pick<TurnPlan, 'tools' | 'pluginGuides' | 'mcpNamespaces'>;

export function resolveTurnToolPolicy(
  mode: AgentMode,
  capabilities: RuntimeCapabilities,
  model: RuntimeModelPreflight,
  scope: ToolScope,
) {
  const supportsTools = !hayalFreeOnly() && capabilities.tools && model.supportsTools;
  const canUseStandardTools = mode === 'standard' && supportsTools;
  return {
    canUseStandardTools,
    canUseMinimalWebTools: mode === 'minimal' && supportsTools,
    canUseSkills: canUseStandardTools && (!scope.readOnlyTools || scope.delegated === true),
    canUseSubagents: canUseStandardTools && !scope.readOnlyTools && !scope.delegated,
  };
}

export function selectTurnTools(
  { tools: candidates, pluginGuides, mcpNamespaces }: ToolCatalog,
  _mode: AgentToolApprovalMode,
  scope: ToolScope,
): ToolCatalog {
  if (hayalFreeOnly()) return { tools: [], pluginGuides: [], mcpNamespaces: [] };
  // HayalAI: paid/manual mode retains tool catalog, never automatically approves a model-directed action.
  let tools = candidates.map((tool): ToolCatalog['tools'][number] => {
    const approval: ToolCatalog['tools'][number]['approval'] = tool.approval === 'deny' ? 'deny' : 'ask';
    return approval === tool.approval ? tool : { ...tool, approval };
  });
  if (scope.delegated) {
    tools = tools.filter(
      (tool) =>
        tool.ref.source !== 'builtin' || isDelegatableBuiltInCapability(tool.ref.capabilityId),
    );
  }
  if (scope.readOnlyTools && scope.delegated) {
    // Delegates keep pure computation and guides for the servers they can still read.
    tools = tools.filter(
      (tool) =>
        tool.effect === 'read' ||
        (tool.ref.source === 'builtin' && tool.ref.capabilityId === RUN_JS_TOOL_NAME),
    );
    const survivingMcpServers = new Set(
      tools.flatMap((tool) => (tool.ref.source === 'mcp' ? [tool.ref.serverId] : [])),
    );
    pluginGuides = pluginGuides.filter((guide) => survivingMcpServers.has(guide.serverId));
    mcpNamespaces = mcpNamespaces.filter((namespace) =>
      survivingMcpServers.has(namespace.serverId),
    );
  } else if (scope.readOnlyTools) {
    // Parallel answers keep connected reads with their approval mode. Built-in reads
    // requiring consent (e.g. location) and single-model SSH tools stay out.
    tools = tools.filter(
      (tool) =>
        tool.effect === 'read' &&
        (tool.ref.source !== 'builtin' ||
          (tool.approval === 'auto' && !tool.ref.capabilityId.startsWith('ssh_'))),
    );
  }
  return { tools, pluginGuides, mcpNamespaces };
}

// Model-native web access is independent of function calling.
export function resolveTurnWebTools(mode: AgentMode, webTools: RuntimeWebTools | undefined) {
  if (hayalFreeOnly()) return webTools ? { modelTools: 'disabled' as const, clientSearchAvailable: false, clientFetchAvailable: false } : undefined;
  if (!webTools || mode !== 'pure') return webTools;
  return {
    modelTools: webTools.modelTools,
    clientSearchAvailable: false,
    clientFetchAvailable: false,
  };
}
