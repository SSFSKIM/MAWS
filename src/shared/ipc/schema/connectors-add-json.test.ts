// UX wave U11g (docs/doperpowers/plans/2026-11-14-ux-wave-U11g-custom-connector.md, §B): `connectors.addJson`, a custom
// connector's entry for `claude mcp add-json`. The three types are taken; an entry that breaks
// the one rule (its bounds are plugins/cli.test.ts's), a reserved name and a folder that does not pair with the scope and
// cwd are refused. That no refusal echoes a value (R2) is host/runtime.test.ts's and mawsd/front.test.ts's.
import { describe, expect, it } from 'vitest';
import { validateCommandInput } from '../validate';

const FOLDER = '/tmp/files-probe';
const http = { type: 'http', url: 'https://files.example.test/mcp', headers: [{ name: 'X-Files-Key', value: 'value-one' }] };
const stdio = { type: 'stdio', command: 'files-probe', args: ['--root', '/tmp/my files'], env: [{ name: 'FILES_PROBE_KEY', value: 'value-two' }] };
const input = (entry: unknown, over: Record<string, unknown> = {}) => ({ cwd: FOLDER, binary: '/opt/claude/bin/claude', name: 'files-probe', scope: 'local', entry, folder: FOLDER, ...over });
const accepted = (value: unknown) => validateCommandInput('connectors.addJson', value).ok;

describe('connectors.addJson', () => {
  it('takes the three types at each scope, with and without headers, variables and arguments', () => {
    for (const entry of [http, { ...http, type: 'sse' }, { ...http, headers: [] }, stdio, { ...stdio, args: [], env: [] }]) {
      expect(accepted(input(entry)), JSON.stringify(entry)).toBe(true);
      expect(accepted(input(entry, { scope: 'project' }))).toBe(true);
      expect(accepted(input(entry, { scope: 'user', folder: null, cwd: '/home/files/.claude' }))).toBe(true); // the user configuration's page
      expect(accepted(input(entry, { scope: 'user' }))).toBe(true); // all projects, from a project's page
    }
  });

  it('refuses what the entry’s one rule refuses: a duplicate name, a URL that is not http or https, a control character', () => {
    expect(accepted(input({ ...http, headers: [{ name: 'X-A', value: 'a' }, { name: 'x-a', value: 'b' }] }))).toBe(false);
    expect(accepted(input({ ...stdio, env: [{ name: 'K', value: 'a' }, { name: 'K', value: 'b' }] }))).toBe(false);
    expect(accepted(input({ ...http, url: 'not a url' }))).toBe(false);
    expect(accepted(input({ ...stdio, command: '' }))).toBe(false);
    expect(accepted(input({ ...stdio, env: [{ name: 'K', value: 'value\none' }] }))).toBe(false);
  });

  it('refuses maws, a name the engine reserves, and a name the engine refuses', () => {
    for (const name of ['maws', 'claude_ai', 'workspace', '__proto__', 'two words', 'dot.name', '-y', 'x'.repeat(129)]) expect(accepted(input(stdio, { name })), name).toBe(false);
  });

  it('refuses a folder that does not pair with the scope and the cwd', () => {
    expect(accepted(input(stdio, { folder: null }))).toBe(false); // the user configuration's page adds at user scope alone
    expect(accepted(input(stdio, { folder: null, scope: 'project' }))).toBe(false);
    expect(accepted(input(stdio, { folder: '/tmp/other' }))).toBe(false); // with a folder, the CLI runs in it
    expect(accepted(input(stdio, { folder: 'relative/path', cwd: 'relative/path' }))).toBe(false);
    expect(accepted(input(stdio, { folder: undefined }))).toBe(false); // always sent
  });
});
