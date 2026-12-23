// E8 M2: the plugin-management presenters: a row's operation line where the reload fell short, the marketplace-declared
// command, and a custom connector's shown command.
import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { PluginsOperationEvent } from '@shared/ipc/schema/plugins';
import { argvOf, declaredOf, operationWords, requestFor, type PluginOpState } from './present';

const SHA = 'e'.repeat(64);

const done = (over: Partial<PluginsOperationEvent>): PluginOpState => ({ phase: 'done', event: { opId: 'op-1', action: 'install', target: 'e8-probe@e8-scratch', phase: 'done', ...over } });
const ok = (result: Record<string, unknown>) => ({ ok: true as const, result });
const title = (id: string) => ({ 'app-a': 'Alpha', 'app-b': 'Beta' })[id] ?? id;

describe('a row’s operation line', () => {
  it('names a session that did not reflect the change or failed to reload, and offers Reload again', () => {
    const outcome = ok({ message: 'Successfully disabled plugin: e8-probe (scope: user)' });
    const sessions = [
      { appSessionId: 'app-a' as AppSessionId, outcome: 'not_reflected' as const, error: null },
      { appSessionId: 'app-b' as AppSessionId, outcome: 'failed' as const, error: 'reload_plugins unanswered after 60 s' },
    ];
    expect(operationWords(done({ action: 'disable', outcome, reload: { sessions } }), title, 'user')).toEqual({
      text: 'Successfully disabled plugin: e8-probe (scope: user) · not reflected in Alpha · a project setting may override it · failed in Beta · reload_plugins unanswered after 60 s',
      failed: false,
      reloadAgain: true,
    });
    expect(operationWords(done({ action: 'disable', outcome, reload: { sessions: [sessions[0]] } }), title, 'local')?.text).toBe('Successfully disabled plugin: e8-probe (scope: user) · not reflected in Alpha');
  });
});

describe('a marketplace-declared command', () => {
  const refused = (failureCode: string, shownCommand: Record<string, unknown> | null): PluginsOperationEvent => ({
    opId: 'op-1', action: 'install', target: 'p@m', phase: 'done',
    outcome: { ok: false, error: { code: 'cli_failed', message: 'needs confirmation', failureCode, shownCommand } },
  });
  it('is offered for acceptance only for install and update with a sha256 the CLI reported', () => {
    expect(declaredOf(refused('command_source_refused', { sha256: SHA, command: 'npx fetch-helper', kind: 'command-source' }), 'install')).toEqual({ sha256: SHA, command: 'npx fetch-helper' });
    expect(declaredOf(refused('entry_helper_unconfirmed', { sha256: SHA, command: ['node', 'helper.js'] }), 'update')).toEqual({ sha256: SHA, command: 'node helper.js' });
    expect(declaredOf(refused('command_source_refused', { sha256: SHA, command: 'x' }), 'marketplace-add')).toBeNull();
    expect(declaredOf(refused('command_source_refused', { sha256: 'not-a-hash', command: 'x' }), 'install')).toBeNull();
    expect(declaredOf(refused('not_found', null), 'install')).toBeNull();
    expect(declaredOf(null, 'install')).toBeNull();
  });
});

// UX wave U11g (docs/doperpowers/plans/2026-11-14-ux-wave-U11g-custom-connector.md, §A, §D): a custom add's
// command is the shown line, whose value slots read •••.
describe('a connector’s command', () => {
  const custom = requestFor('mcp-add', { name: 'files-probe', scope: 'local', entry: { type: 'stdio', command: '/opt/probe', args: ['--root', 'value-one'], env: [{ name: 'MODE', value: 'value-two' }, { name: 'LEVEL', value: '' }] } }, null);

  it('a custom add: ••• in every value slot, empty ones too; an argument is a public field, shown as typed', () => {
    const argv = argvOf(custom);
    expect(argv).toEqual(['mcp', 'add-json', 'files-probe', '{"type":"stdio","command":"/opt/probe","args":["--root","value-one"],"env":{"MODE":"•••","LEVEL":"•••"}}', '--scope', 'local']);
    expect(argv.join(' ')).not.toContain('value-two');
  });
});
