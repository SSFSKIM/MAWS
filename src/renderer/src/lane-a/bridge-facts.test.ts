// What a terminal session's bridge reads say, as sminos's bridge answers them (hooks/mods/bridge-reads.tsx), and the rows
// Session info draws from them: only what was given, never a dash for the rest.
import { describe, expect, it } from 'vitest';
import type { SessionControls } from '../session/controls/types';
import { terminalSections } from '../tools/session-info/model';
import { hooksOf, outputStyleOf, rulesOf, serversOf } from './bridge-facts';

const settings = {
  permissionsExact: false,
  permissions: { allow: [{ toolName: 'Read' }, { toolName: 'Bash', ruleContent: 'ls:*' }], ask: [], deny: [{ toolName: 'WebFetch' }], additionalDirectories: [] },
  hooks: { PreToolUse: [{ matcher: 'Bash', commands: 2 }, { matcher: null, commands: 1 }], Stop: [{ matcher: null, commands: 1 }] },
};
const driven = { bindings: () => ({ model: { name: { name: 'Opus 5.6', effort: 'High' } }, mode: { value: null } }) } as unknown as Pick<SessionControls, 'bindings'>;
const rowsOf = (facts: Parameters<typeof terminalSections>[2]) => Object.fromEntries(terminalSections(driven, 0, facts).map((s) => [s.title, s.rows.map((r) => [r.label, r.value])]));

describe('the bridge’s reads', () => {
  it('gives the settings’ rules and hooks, the output style and the servers', () => {
    expect(rulesOf(settings)).toEqual({ allow: 2, ask: 0, deny: 1 });
    expect(hooksOf(settings)).toBe(4);
    expect(outputStyleOf({ rows: [{ key: 'model', value: 'opus' }, { key: 'outputStyle', value: 'Explanatory' }], readOnly: true })).toBe('Explanatory');
    expect(serversOf({ exact: false, servers: [{ name: 'notes', status: 'connected', tools: 2 }, { status: 'connected' }] })).toEqual([{ name: 'notes', status: 'connected' }]);
  });

  it('gives nothing for a read that did not answer', () => {
    expect([rulesOf(null), hooksOf(null), outputStyleOf(null), serversOf(null)]).toEqual([null, null, null, null]);
  });

  it('draws each fact it has as a row, and leaves out the ones it has not', () => {
    const rows = rowsOf({ costUsd: 12.5, outputStyle: null, rules: rulesOf(settings), hooks: 4, servers: [{ name: 'notes', status: 'connected' }] });
    expect(rows.Usage).toEqual([['Cost', '$12.50']]);
    expect(rows.Permissions).toContainEqual(['Rules', '2 allow · 0 ask · 1 deny in settings']);
    expect(rows['Hooks and MCP']).toEqual([['Hooks', '4 settings hooks'], ['MCP', '1 connected · notes']]);
    expect(Object.keys(rowsOf(null))).toEqual(['Model', 'Permissions']);
  });
});
