// MAWS's own settings of a machine as its statement has them (./contract.ts), from what its `machineSettings.get` answers.
// What fits the machine rather than the person (how much memory, which Claude Code, the route) is told and not compared.
import type { CommandOutput } from '../ipc/schema';
import { connectorRow } from './connector';
import type { Customized, MawsRow } from './contract';
import type { Marks } from './marks';
import { plainAddress, plainText } from './plain';

export function mawsOf({ settings: s, defaultRoute, mawsTools }: CommandOutput<'machineSettings.get'>, mark: Marks): Customized['maws'] {
  const row = (key: string, value: MawsRow['value'] | null | undefined, compared = true): MawsRow[] => {
    if (value === undefined || value === null) return [];
    return [{ key, value: typeof value === 'string' ? plainText(value) : value, mark: mark(['maws', key], value), compared }];
  };
  const { launchProfile } = s.engine;
  return {
    read: true,
    rows: [
      ...row('agentModel', s.engine.subagentModel ?? ''),
      ...row('autoFallback', s.permissions.autoFallback),
      ...row('archiveDays', s.sessions.archiveInactiveDays ?? 0),
      ...row('idleMinutes', s.supervisor.idleExitMinutes ?? 0),
      ...row('toHuman', s.mods.toHuman.enabled),
      ...row('hooks', launchProfile.hooks === 'user'),
      ...row('pluginsOff', launchProfile.plugins.off.length === 0 ? '' : [...launchProfile.plugins.off].sort().join(' ')),
      ...(mawsTools === undefined ? [] : Object.entries(mawsTools).flatMap(([group, value]) => row(`tools.${group}`, value))),
      ...row('relayUnreachable', s.gateway.relayUnreachable, false),
      ...row('defaultRoute', defaultRoute, false),
      ...row('memoryLimit', s.engine.memoryBudget.enabled ? (s.engine.memoryBudgetMiB ?? 0) : false, false),
      ...row('ownClaudeCode', s.engine.binaryPath !== null, false),
    ],
    connectors: s.engine.mcpServers.map(({ name, ...entry }) => ({ ...connectorRow('maws', name, entry, mark), ...(!plainAddress(entry.url) && { private: true as const }) })),
  };
}
