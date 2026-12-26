// What a terminal session's own process says of itself through its bridge's reads (`laneA.read`: `config`, `settings`,
// `mcp`; sminos's bridge-reads.tsx) and its last usage: the facts Session info and the "+" menu show for a session MAWS
// runs from its engine. Each is null until its read answered, and stays null on a bridge that does not serve it. The
// settings the bridge gives are the merged files' (their rules and hooks, no session rule and no plugin's hook), and its
// servers are those with a tool the model can call now.
import { useQuery } from '@tanstack/react-query';
import type { AppSessionId } from '@shared/graph/ids';
import { useLaneAState, useLaneAUsage } from '../stores/lane-a';
import { readLaneA } from './watches';

export interface TerminalServer {
  name: string;
  status: string;
}
export interface TerminalFacts {
  costUsd: number | null;
  outputStyle: string | null;
  rules: { allow: number; ask: number; deny: number } | null;
  hooks: number | null; // the commands the settings files' hooks run
  servers: TerminalServer[] | null;
}

type Kind = 'config' | 'settings' | 'mcp';
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const count = (value: unknown): number => (Array.isArray(value) ? value.length : 0);

function useBridgeRead(appSessionId: AppSessionId, kind: Kind, enabled: boolean): { result: unknown; error: string | null } {
  const live = useLaneAState(appSessionId)?.bridge === 'live';
  const read = useQuery({
    queryKey: ['maws', 'laneA.read', { appSessionId, kind }],
    enabled: enabled && live,
    staleTime: 10_000,
    retry: false,
    queryFn: async () => {
      const answer = await readLaneA(appSessionId, kind);
      if (!answer.ok) throw new Error(answer.message);
      return answer.result ?? null;
    },
  });
  return { result: read.data ?? null, error: read.error?.message ?? null };
}

export function outputStyleOf(config: unknown): string | null {
  const rows = isRecord(config) && Array.isArray(config.rows) ? config.rows : [];
  const value: unknown = rows.filter(isRecord).find((row) => row.key === 'outputStyle')?.value;
  return typeof value === 'string' && value !== '' ? value : null;
}
export function rulesOf(settings: unknown): TerminalFacts['rules'] {
  const permissions = isRecord(settings) ? settings.permissions : null;
  return isRecord(permissions) ? { allow: count(permissions.allow), ask: count(permissions.ask), deny: count(permissions.deny) } : null;
}
export function hooksOf(settings: unknown): number | null {
  const hooks = isRecord(settings) ? settings.hooks : null;
  if (!isRecord(hooks)) return null;
  return Object.values(hooks)
    .flatMap((matchers) => (Array.isArray(matchers) ? matchers : []))
    .reduce<number>((sum, matcher) => sum + (isRecord(matcher) && typeof matcher.commands === 'number' ? matcher.commands : 0), 0);
}
export function serversOf(mcp: unknown): TerminalServer[] | null {
  if (!isRecord(mcp) || !Array.isArray(mcp.servers)) return null;
  return mcp.servers.filter(isRecord).flatMap((s) => (typeof s.name === 'string' ? [{ name: s.name, status: typeof s.status === 'string' ? s.status : 'unknown' }] : []));
}

// The connectors, and the bridge's own words where it gave none.
export function useTerminalServers(appSessionId: AppSessionId, enabled: boolean): { servers: TerminalServer[] | null; error: string | null } {
  const { result, error } = useBridgeRead(appSessionId, 'mcp', enabled);
  return { servers: serversOf(result), error };
}

export function useTerminalFacts(appSessionId: AppSessionId, enabled: boolean): TerminalFacts {
  const config = useBridgeRead(appSessionId, 'config', enabled);
  const settings = useBridgeRead(appSessionId, 'settings', enabled);
  const { servers } = useTerminalServers(appSessionId, enabled);
  const cost = useLaneAUsage(appSessionId)?.cost ?? null;
  return { costUsd: cost?.usd ?? null, outputStyle: outputStyleOf(config.result), rules: rulesOf(settings.result), hooks: hooksOf(settings.result), servers };
}
