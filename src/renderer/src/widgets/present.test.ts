// The widgets' pure `present` functions over the probe's recorded answers (C11 execution document, M2 pins): each is
// driven with the JSON of the cited fixture line, so what a widget shows is pinned apart from how it renders.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { EngineSessionStatus } from '@shared/engine/status';
import type {
  GetContextUsageResponse,
  GetSandboxDialogResponse,
  GetWorkspaceDiffResponse,
  ListPermissionRulesResponse,
  McpStatusResponse,
} from '@shared/wire/control';
import { fixtureLine } from '../../../../test/support/widget-backend';
import * as Context from './ContextWidget';
import * as Diff from './DiffWidget';
import * as Mcp from './McpWidget';
import * as Permissions from './PermissionsWidget';
import * as Sandbox from './SandboxWidget';

const ROOT = join(__dirname, '../../../..');
// The payload of a journal's row, named by journal and seq.
const line = <T>(journal: string, seq: number) => fixtureLine(ROOT, `${journal}#${seq}`) as T;

describe('what a widget shows of the engine’s answer', () => {
  it('context: the line with the autocompact threshold, six categories with Free space last, and the costs', () => {
    const view = Context.present(line<GetContextUsageResponse>('reads', 57));
    expect(view.line).toBe('30,433 of 200,000 · 15% · autocompact at 167,000');
    expect(view.categories.map((c) => c.name)).toEqual(['System prompt', 'System tools', 'System tools (deferred)', 'Skills', 'Messages', 'Free space']);
    expect(view.categories[2]).toEqual({ name: 'System tools (deferred)', tokens: '28,272', note: 'not in the window' });
    expect(view.used.map((u) => u.name)).toEqual(['System prompt', 'System tools', 'Skills', 'Messages']);
    expect(view.thresholdShare).toBeCloseTo(83.5);
    expect(view.costs).toEqual([
      { label: 'Memory files', value: 'none' },
      { label: 'MCP tools', value: 'none' },
      { label: 'Agents', value: 'none' },
      { label: 'Commands', value: '13 of 13 · 1,403 tokens' },
      { label: 'Skills', value: '13 of 13 · 1,435 tokens' },
    ]);
  });

  it('permissions: a session grant and a startup-settings ask rule with their sources and editability', () => {
    const view = Permissions.present(line<ListPermissionRulesResponse>('pass2/grant-askrule-start', 65).state, null);
    expect(view.groups.map((g) => [g.label, g.rules.length])).toEqual([
      ['Allow', 1],
      ['Ask', 1],
      ['Deny', 0],
    ]);
    // the word cut (P586, P588): a source is one word, the file under it only where one is named; no note on the first folder
    expect(view.groups[0].rules[0]).toEqual({ rule: 'Bash(git log --oneline)', source: 'session', file: null, editability: 'session', description: { prefix: 'The Bash command ', emphasis: 'git log --oneline' } });
    expect(view.groups[1].rules[0]).toMatchObject({ rule: 'Bash(git:*)', source: 'startup', file: null, editability: 'readonly' });
    expect(view.workspace).toEqual([{ path: '/private/tmp/maws-probe2-UVKiUq', note: null }]);
    expect(view.mode).toBeNull();
  });

  it('permissions: an empty state, an unknown source verbatim, and the effective mode with its refusal in words', () => {
    const empty = Permissions.present(line<ListPermissionRulesResponse>('reads', 63).state, null);
    expect(empty.groups.every((g) => g.rules.length === 0)).toBe(true);
    const odd = Permissions.present({ rules: [{ behavior: 'deny', source: 'someNewSource', rule: 'Read(.env)' }], workspaceDirectories: ['/w'], originalCwd: '/o', managedOnly: true }, {
      permissionMode: { requested: 'auto', effective: 'default', refusal: 'auto_mode_model' },
      grants: ['Bash(ls)'],
    } as Pick<EngineSessionStatus, 'permissionMode' | 'grants'>);
    expect(odd.groups[2].rules[0]).toMatchObject({ source: 'someNewSource', file: null, editability: null, description: null });
    expect(odd.workspace).toEqual([
      { path: '/o', note: null },
      { path: '/w', note: 'added' },
    ]);
    expect(odd.mode).toEqual({ effective: 'default', refusal: 'This model does not support auto mode' });
    expect(odd.managedOnly).toBe(true);
    expect(odd.grants).toBe(1);
  });

  it('sandbox: on says what happens to a command it cannot run; off says it is unsupported or unavailable, and a policy lock', () => {
    const base = line<GetSandboxDialogResponse>('reads', 75);
    expect(Sandbox.present({ ...base, enabled: true, enabled_in_settings: true, mode: 'auto-allow', unsandboxed_fallback: true })).toMatchObject({ headline: 'Sandbox on', reason: 'A command that fails in the sandbox may run outside it, with your permission' });
    expect(Sandbox.present({ ...base, enabled: true, enabled_in_settings: true, unsandboxed_fallback: false, locked: true })).toMatchObject({ headline: 'Sandbox on', reason: 'Commands run only inside the sandbox', locked: true });
    expect(Sandbox.present({ ...base, supported: false, unsupported_reason: 'sandbox-exec is missing' }).reason).toBe('Not supported on this Mac: sandbox-exec is missing');
    expect(Sandbox.present({ ...base, enabled_in_settings: true, unavailable_reason: 'dependencies are missing' }).reason).toBe('Turned on in your settings but unavailable: dependencies are missing');
    expect(Sandbox.present({ ...base, enabled_in_settings: true }).reason).toBe('Turned on in your settings but not in effect');
  });

  // F2a review 1: the engine runs excluded commands outside the sandbox whatever the fallback says, so with any excluded
  // the first read names them and the refused fallback speaks only of the other commands.
  it('sandbox: on with excluded commands names them in the first read, and the refused fallback covers only the rest', () => {
    const base = line<GetSandboxDialogResponse>('reads', 75);
    const on = { ...base, enabled: true, enabled_in_settings: true };
    expect(Sandbox.present({ ...on, unsandboxed_fallback: false })).toMatchObject({ reason: 'Commands run only inside the sandbox', outside: null });
    expect(Sandbox.present({ ...on, unsandboxed_fallback: false, excluded_commands: ['docker', 'npm'] })).toMatchObject({
      reason: 'Other commands run only inside the sandbox',
      outside: 'Runs outside it: docker, npm',
      excluded: ['docker', 'npm'],
    });
    expect(Sandbox.present({ ...on, unsandboxed_fallback: true, excluded_commands: ['docker', 'npm', 'git', 'make', 'kubectl'] })).toMatchObject({
      reason: 'A command that fails in the sandbox may run outside it, with your permission',
      outside: 'Runs outside it: docker, npm, git and 2 more',
    });
    expect(Sandbox.present({ ...base, excluded_commands: ['docker'] }).outside, 'off: every command already runs outside it').toBeNull();
  });

  // the word cut (P643, P647): the line counts alone, "· against <branch>" only for a branch comparison; "No diff" with
  // its two reasons kept for the pointer
  it('diff: 0 files on the working tree; a null diff says why', () => {
    expect(Diff.present(line<GetWorkspaceDiffResponse>('reads', 81))).toEqual({ line: '+0 −0', why: null, files: [], skippedLarge: 0, restricted: 0, scope: 'uncommitted' });
    expect(Diff.present({ diff: null })).toMatchObject({ line: 'No diff', why: 'Not a git repository, or a merge, rebase or cherry-pick is in progress' });
    const one = Diff.present({
      diff: {
        stats: { filesCount: 2, linesAdded: 3, linesRemoved: 1 },
        perFileStats: [
          { path: 'a.ts', added: 3, removed: 1, isBinary: false, isUntracked: false },
          { path: 'b.png', added: 0, removed: 0, isBinary: true, isUntracked: true },
        ],
        hunks: [],
        skippedLarge: ['big.bin'],
        restricted: [],
        source: { kind: 'branch', baseBranch: 'main', baseRef: 'abc' },
      },
    });
    expect(one.line).toBe('+3 −1 · against main');
    expect(one.files).toEqual([
      { path: 'a.ts', stat: '+3 −1', note: null },
      { path: 'b.png', stat: '', note: 'binary · untracked' },
    ]);
    expect(one.skippedLarge).toBe(1);
  });

  it('mcp: three servers with transports, tools as a count, stdio commands shortened', () => {
    const view = Mcp.present(line<McpStatusResponse>('pass2/real-settings', 63));
    expect(view.servers.map((s) => [s.name, s.status, s.transport, s.tools.length])).toEqual([
      ['plugin:ptc:ptc', 'connected', 'stdio · …/ptc-launch', 6],
      ['plugin:chatgpt-advisor:advisor', 'connected', 'stdio · node …/mcp-server.mjs', 3],
      ['openaiDeveloperDocs', 'connected', 'http · https://developers.openai.com/mcp', 5],
    ]);
    expect(view.servers[2]).toMatchObject({ scope: 'user', source: 'user', error: null });
    expect(view.servers[0].command).toBe('/Users/new/.claude/plugins/cache/ptc-tool/ptc/0.5.0/bin/ptc-launch');
  });
});
