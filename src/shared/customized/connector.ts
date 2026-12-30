// One connector as a statement has it (./contract.ts): what it is called, where it leads, and marks for everything a person
// could have put a key into. Whatever a later Claude Code adds to an entry is in the last mark.
import type { z } from 'zod';
import { LOOK_BOUNDS, type ConnectorRowSchema } from './contract';
import type { Marks } from './marks';
import { hostOf, namesPath, programOf } from './plain';

export type ConnectorRow = z.infer<typeof ConnectorRowSchema>;
const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** `place`: whose list it is in. `found` is the reader's to fill in. */
export function connectorRow(place: string, id: string, entry: Record<string, unknown>, mark: Marks): ConnectorRow {
  const { headers, env, type, args, ...others } = entry;
  const rest = args === undefined || (Array.isArray(args) && args.length === 0) ? others : { ...others, args }; // none is none, written or not
  const url = typeof entry.url === 'string' ? entry.url : null;
  const command = typeof entry.command === 'string' ? entry.command : null;
  const transport = type === undefined ? (command !== null ? 'stdio' : url !== null ? 'http' : 'unknown') : type === 'stdio' || type === 'http' || type === 'sse' || type === 'ws' ? type : type === 'streamable-http' ? 'http' : 'unknown';
  const named = (field: string, values: unknown) =>
    Object.entries(record(values)).filter(([name]) => name.length > 0 && name.length <= LOOK_BOUNDS.name).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, value]) => ({ name, mark: mark([place, id, field, name], value) }));
  return {
    id, transport,
    host: transport === 'stdio' || url === null ? null : hostOf(url),
    program: transport === 'stdio' && command !== null ? programOf(command) : null,
    ...(transport === 'stdio' && command !== null && namesPath(command) && { byPath: true as const }),
    found: null,
    headers: named('headers', headers), variables: named('variables', env),
    mark: mark([place, id], { transport, ...rest }),
  };
}
