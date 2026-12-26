// What a terminal session's bridge reads say, as sminos's bridge answers them (hooks/mods/bridge-reads.tsx).
import { describe, expect, it } from 'vitest';
import { hooksOf, outputStyleOf, rulesOf, serversOf } from './bridge-facts';

const settings = {
  permissionsExact: false,
  permissions: { allow: [{ toolName: 'Read' }, { toolName: 'Bash', ruleContent: 'ls:*' }], ask: [], deny: [{ toolName: 'WebFetch' }], additionalDirectories: [] },
  hooks: { PreToolUse: [{ matcher: 'Bash', commands: 2 }, { matcher: null, commands: 1 }], Stop: [{ matcher: null, commands: 1 }] },
};

describe('the bridge’s reads', () => {
  it('gives the settings’ rules and hooks, the output style and the servers', () => {
    expect(rulesOf(settings)).toEqual({ allow: 2, ask: 0, deny: 1 });
    expect(hooksOf(settings)).toBe(4);
    expect(outputStyleOf({ rows: [{ key: 'model', value: 'opus' }, { key: 'outputStyle', value: 'Explanatory' }], readOnly: true })).toBe('Explanatory');
    expect(serversOf({ exact: false, servers: [{ name: 'notes', status: 'connected', tools: 2 }, { status: 'connected' }] })).toEqual([{ name: 'notes', status: 'connected' }]);
  });
});
