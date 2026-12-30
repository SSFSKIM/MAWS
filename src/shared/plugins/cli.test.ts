// E8 M1: the one argument list the confirm sheet shows and the runner runs, and what a marketplace's removal announces
// it writes.
import { describe, expect, it } from 'vitest';
import {
  commandLine, isMcpName, isMcpUrl, isPluginsArgument, MCP_ENTRY_BOUNDS, MCP_MASK, mcpCommandLine, mcpEntryJson, mcpEntryProblem, mcpShown, mcpShownCommand, mcpShownLine, mcpStdinOf, mcpValueSlotsOf,
  PLUGINS_ACTIONS, PLUGINS_SCOPES, runnerCommandLine, writesOf, type McpEntry, type McpEntryProblem, type McpPair,
} from './cli';

describe('commandLine', () => {
  it('builds the probe’s exact argument lists, action by action', () => {
    expect(commandLine('install', { plugin: 'e8-probe@e8-scratch' })).toEqual(['plugin', 'install', 'e8-probe@e8-scratch', '--json']);
    expect(commandLine('install', { plugin: 'p@m', scope: 'project', acceptCommand: 'a'.repeat(64) })).toEqual(['plugin', 'install', 'p@m', '--scope', 'project', '--accept-command', 'a'.repeat(64), '--json']);
    expect(commandLine('update', { plugin: 'p@m', scope: 'local' })).toEqual(['plugin', 'update', 'p@m', '--scope', 'local', '--json']);
    expect(commandLine('update', { plugin: 'p@m', acceptCommand: 'b'.repeat(64) })).toEqual(['plugin', 'update', 'p@m', '--accept-command', 'b'.repeat(64), '--json']);
    expect(commandLine('uninstall', { plugin: 'p@m', scope: 'user', keepData: true })).toEqual(['plugin', 'uninstall', 'p@m', '--scope', 'user', '--keep-data', '--json']);
    expect(commandLine('uninstall', { plugin: 'p@m', keepData: false })).toEqual(['plugin', 'uninstall', 'p@m', '--json']);
    expect(commandLine('enable', { plugin: 'p@m', scope: 'project' })).toEqual(['plugin', 'enable', 'p@m', '--scope', 'project', '--json']);
    expect(commandLine('disable', { plugin: 'p@m' })).toEqual(['plugin', 'disable', 'p@m', '--json']);
    expect(commandLine('marketplace-add', { source: '/tmp/e8-g0/run1/market' })).toEqual(['plugin', 'marketplace', 'add', '/tmp/e8-g0/run1/market', '--json']);
    expect(commandLine('marketplace-add', { source: 'owner/repo', scope: 'project' })).toEqual(['plugin', 'marketplace', 'add', 'owner/repo', '--scope', 'project', '--json']);
    expect(commandLine('marketplace-update', { name: 'e8-scratch' })).toEqual(['plugin', 'marketplace', 'update', 'e8-scratch', '--json']);
    expect(commandLine('marketplace-remove', { name: 'e8-scratch', scope: 'local' })).toEqual(['plugin', 'marketplace', 'remove', 'e8-scratch', '--scope', 'local', '--json']);
  });

  it('refuses a plugin, source or name the CLI would read as an option', () => {
    expect(isPluginsArgument('owner/repo')).toBe(true);
    expect(isPluginsArgument('-y')).toBe(false);
    expect(isPluginsArgument('--scope')).toBe(false);
    expect(isPluginsArgument('')).toBe(false);
    expect(() => commandLine('install', { plugin: '-y' })).toThrow(/option/);
    expect(() => commandLine('marketplace-add', { source: '--yes' })).toThrow(/option/);
    expect(() => commandLine('marketplace-remove', { name: '-x' })).toThrow(/option/);
  });
});

describe('writesOf', () => {
  it('a marketplace removal announces what uninstalling its plugins writes: the registry, its cache, each plugin’s data and every settings file that may hold one of them or an override for it', () => {
    // 2.1.291 uninstalls a removed marketplace's plugins and clears their enable or disable overrides at any scope (the
    // E8 whole-branch review: a user install disabled with --scope local in a project lost that local override too)
    const installed = [
      { id: 'a@m', scope: 'user', projectPath: null },
      { id: 'b@m', scope: 'project', projectPath: '/w/app' },
      { id: 'c@m', scope: 'local', projectPath: '/w/app' },
      { id: 'd@m', scope: 'session', projectPath: null }, // a pseudo-scope: no settings file of its own
    ];
    const writes = writesOf('marketplace-remove', 'user', 'directory', installed, '/w/session');
    expect(writes.settings).toBe('settings.json');
    expect(writes.others).toEqual(['known_marketplaces.json', 'installed_plugins.json', 'cache/<name>/', 'data/a@m/', 'data/b@m/', 'data/c@m/', 'data/d@m/']);
    // the config home's, and both project files of every project an installation names and of the session's directory
    expect(writes.scopeSettings).toEqual([
      { project: null, file: 'settings.json' },
      { project: '/w/app', file: '.claude/settings.json' },
      { project: '/w/app', file: '.claude/settings.local.json' },
      { project: '/w/session', file: '.claude/settings.json' },
      { project: '/w/session', file: '.claude/settings.local.json' },
    ]);
    // a user-scoped plugin with a local override in the session's project: that project's settings.local.json is named
    expect(writesOf('marketplace-remove', 'user', 'directory', installed.slice(0, 1), '/w/session').scopeSettings).toEqual([
      { project: null, file: 'settings.json' },
      { project: '/w/session', file: '.claude/settings.json' },
      { project: '/w/session', file: '.claude/settings.local.json' },
    ]);
    // the session's directory named by an installation too: each file once
    expect(writesOf('marketplace-remove', 'user', 'directory', installed.slice(1, 2), '/w/app').scopeSettings).toHaveLength(3);
    expect(writesOf('marketplace-remove', 'user', 'github', installed.slice(0, 1)).others).toEqual(['known_marketplaces.json', 'marketplaces/<name>/', 'installed_plugins.json', 'cache/<name>/', 'data/a@m/']);
    // with nothing installed from it, the removal writes only the catalogue's records; no other action names other scopes
    expect(writesOf('marketplace-remove', 'user', 'directory', [])).toEqual({ settings: 'settings.json', others: ['known_marketplaces.json'], scopeSettings: [], globalConfig: ['declinedPlugins'] });
    expect(writesOf('marketplace-remove', 'user', 'directory', [], '/w/session').scopeSettings).toEqual([]);
    for (const action of PLUGINS_ACTIONS.filter((a) => a !== 'marketplace-remove')) expect(writesOf(action, 'user', null, installed, '/w/session').scopeSettings, action).toEqual([]);
  });
});

// P4-AGG M4: the engine's `claude mcp add|remove` (its printed lines measured against 2.1.309 on a scratch HOME,
// spikes/p4-aggregator/m4-signin-spike.mjs's adds and the M4 report)
describe('mcpCommandLine', () => {
  it('adds a remote server at the chosen scope, the transport and scope always named', () => {
    expect(mcpCommandLine('mcp-add', { name: 'linear', url: 'https://mcp.linear.app/mcp', transport: 'http', scope: 'user' })).toEqual(['mcp', 'add', '--transport', 'http', 'linear', 'https://mcp.linear.app/mcp', '--scope', 'user']);
    expect(mcpCommandLine('mcp-add', { name: 'atlassian_sse', url: 'https://mcp.atlassian.com/v1/sse', transport: 'sse', scope: 'project' })).toEqual(['mcp', 'add', '--transport', 'sse', 'atlassian_sse', 'https://mcp.atlassian.com/v1/sse', '--scope', 'project']);
    expect(runnerCommandLine('mcp-remove', { name: 'linear', scope: 'local' })).toEqual(['mcp', 'remove', 'linear', '--scope', 'local']);
    expect(runnerCommandLine('install', { plugin: 'p@m' })).toEqual(['plugin', 'install', 'p@m', '--json']);
  });

  it('refuses a name the engine refuses, or one it would read as an option', () => {
    for (const name of ['Google Drive', '-y', '', 'a/b', 'é']) expect(() => mcpCommandLine('mcp-remove', { name, scope: 'user' }), name).toThrow(/server name/);
    expect(isMcpName('google-drive_2')).toBe(true);
  });

  it('refuses a URL that is not http or https', () => {
    for (const url of ['ftp://x.example/mcp', '--scope', 'mcp.linear.app/mcp', 'https://', ' https://x.example/mcp']) expect(() => mcpCommandLine('mcp-add', { name: 'x', url, transport: 'http', scope: 'user' }), url).toThrow(/URL/);
    expect(isMcpUrl('http://127.0.0.1:9/mcp')).toBe(true);
  });
});

// UX wave U11g (docs/doperpowers/plans/2026-11-14-ux-wave-U11g-custom-connector.md, §A): a custom connector's entry,
// its one rule, the `claude mcp add-json` line (Engine facts, 1: written exactly as given), its value slots, and the
// line MAWS shows, built from the structure with the slots replaced and never by searching text.
const remote: McpEntry = { type: 'http', url: 'https://files.example.test/mcp', headers: [{ name: 'X-Files-Key', value: 'value-one' }] };
const local: McpEntry = { type: 'stdio', command: '/opt/files probe/bin/files-probe', args: ['--root', '/tmp/my files'], env: [{ name: 'FILES_PROBE_KEY', value: 'value-two' }] };
const add = (entry: McpEntry, name = 'files-probe', scope: 'user' | 'project' | 'local' = 'user') => ({ name, scope, entry });

describe('the custom add’s command line', () => {
  it('builds `mcp add-json <name> - --scope <scope>` and an entry for standard input that parses back to the entry, for each type, with and without headers, variables and arguments', () => {
    const cases: [McpEntry, Record<string, unknown>][] = [
      [remote, { type: 'http', url: 'https://files.example.test/mcp', headers: { 'X-Files-Key': 'value-one' } }],
      [{ ...remote, type: 'sse' }, { type: 'sse', url: 'https://files.example.test/mcp', headers: { 'X-Files-Key': 'value-one' } }],
      [{ type: 'http', url: 'https://files.example.test/mcp', headers: [] }, { type: 'http', url: 'https://files.example.test/mcp' }],
      [local, { type: 'stdio', command: '/opt/files probe/bin/files-probe', args: ['--root', '/tmp/my files'], env: { FILES_PROBE_KEY: 'value-two' } }],
      [{ type: 'stdio', command: 'files-probe', args: [], env: [] }, { type: 'stdio', command: 'files-probe', args: [] }],
      [{ type: 'stdio', command: 'files-probe', args: [''], env: [{ name: 'EMPTY_ONE', value: '' }] }, { type: 'stdio', command: 'files-probe', args: [''], env: { EMPTY_ONE: '' } }],
    ];
    for (const scope of PLUGINS_SCOPES) {
      for (const [entry, written] of cases) {
        const argv = mcpCommandLine('mcp-add', add(entry, 'files-probe', scope));
        expect(argv).toEqual(['mcp', 'add-json', 'files-probe', '-', '--scope', scope]);
        const stdin = mcpStdinOf(add(entry, 'files-probe', scope))!;
        expect(JSON.parse(stdin)).toEqual(written);
        expect(stdin).toBe(mcpEntryJson(entry));
        expect(runnerCommandLine('mcp-add', add(entry, 'files-probe', scope))).toEqual(argv);
      }
    }
  });
});

describe('mcpEntryProblem', () => {
  const B = MCP_ENTRY_BOUNDS;
  const pairs = (n: number, prefix = 'K') => Array.from({ length: n }, (_, i) => ({ name: `${prefix}${i}`, value: 'v' }));
  const problemOf = (entry: McpEntry): McpEntryProblem | null => mcpEntryProblem(entry);
  // a case for each kind of refusal of §A's table, each answering the field, the row and the code
  const refused: [string, McpEntry, McpEntryProblem][] = [
    ['a URL that is not http or https', { ...remote, url: 'ftp://files.example.test/mcp' }, { field: 'url', index: null, code: 'url' }],
    ['a command with a space at an end', { ...local, command: ' files-probe' }, { field: 'command', index: null, code: 'space' }],
    ['257 arguments', { ...local, args: Array.from({ length: B.args + 1 }, () => 'a') }, { field: 'args', index: null, code: 'too-many' }],
    ['129 variables', { ...local, env: pairs(B.env + 1) }, { field: 'env', index: null, code: 'too-many' }],
    ['a header name that is no HTTP token', { ...remote, headers: [{ name: 'X Files', value: 'v' }] }, { field: 'headers', index: 0, code: 'name' }],
    ['a header named __proto__', { ...remote, headers: [{ name: '__proto__', value: 'v' }] }, { field: 'headers', index: 0, code: 'name' }],
    ['a variable name starting with a digit', { ...local, env: [{ name: '1KEY', value: 'v' }] }, { field: 'env', index: 0, code: 'name' }],
    ['two headers of one name, case ignored', { ...remote, headers: [{ name: 'X-Files-Key', value: 'a' }, { name: 'x-files-key', value: 'b' }] }, { field: 'headers', index: 1, code: 'duplicate' }],
    ['two variables of one name', { ...local, env: [{ name: 'KEY', value: 'a' }, { name: 'OTHER', value: 'b' }, { name: 'KEY', value: 'c' }] }, { field: 'env', index: 2, code: 'duplicate' }],
    ['a variable value over 8,192', { ...local, env: [{ name: 'A', value: 'x'.repeat(B.value + 1) }] }, { field: 'env', index: 0, code: 'too-long' }],
    ['a control character in an argument', { ...local, args: ['a', 'b\tc'] }, { field: 'args', index: 1, code: 'control' }],
    ['a JSON text over 32,768 bytes', { ...local, args: Array.from({ length: 5 }, () => 'x'.repeat(B.arg)) }, { field: 'entry', index: null, code: 'too-large' }],
  ];
  it.each(refused)('refuses %s', (_what, entry, problem) => {
    expect(problemOf(entry)).toEqual(problem);
  });

  it('accepts the entries of both kinds at their bounds: an empty value, an empty argument, the maximum counts, a value of 8,192', () => {
    expect(problemOf(remote)).toBeNull();
    expect(problemOf(local)).toBeNull();
    expect(problemOf({ ...remote, headers: [{ name: "!#$%&'*+-.^_`|~Az09", value: '' }] })).toBeNull();
    expect(problemOf({ ...local, args: [''], env: [{ name: '_A1', value: '' }] })).toBeNull();
    expect(problemOf({ ...remote, headers: pairs(B.headers, 'X-H') })).toBeNull();
    expect(problemOf({ ...local, env: pairs(B.env) })).toBeNull();
    expect(problemOf({ ...local, env: [{ name: 'A', value: 'x'.repeat(B.value) }] })).toBeNull();
    expect(problemOf({ ...local, env: [{ name: 'KEY', value: 'a' }, { name: 'key', value: 'b' }] })).toBeNull(); // variables are case-sensitive
  });

  it('makes the builder throw on each problem in words that name the field and the row, never a slot’s content', () => {
    // a value of a letter or two is in any words; each short value is made one that no fixed word holds
    const distinct = (entry: McpEntry): McpEntry => {
      const values = (pairs: McpPair[]) => pairs.map(({ name, value }, i) => ({ name, value: value.length < 8 && ![...value].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f) ? `slot-value-${i}` : value }));
      return entry.type === 'stdio' ? { ...entry, env: values(entry.env) } : { ...entry, headers: values(entry.headers) };
    };
    for (const [what, given] of refused) {
      const entry = distinct(given);
      expect(mcpEntryProblem(entry), what).toEqual(mcpEntryProblem(given));
      let message = '';
      try {
        mcpCommandLine('mcp-add', add(entry));
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message, what).not.toBe('');
      for (const slot of mcpValueSlotsOf(add(entry))) expect(message.includes(slot), what).toBe(false);
    }
    expect(() => mcpCommandLine('mcp-add', add({ ...remote, headers: [{ name: 'X-A', value: 'value\none' }] }))).toThrow(/headers/);
  });
});

describe('the shown line', () => {
  it('masks every value slot, empty ones too, and keeps every public field as typed, also where it equals a value', () => {
    const same = add({ type: 'http', url: 'https://value-one.example.test/mcp', headers: [{ name: 'value-one', value: 'value-one' }, { name: 'X-Empty', value: '' }] }, 'value-one');
    expect(mcpShown(same)).toEqual({ name: 'value-one', scope: 'user', entry: { type: 'http', url: 'https://value-one.example.test/mcp', headers: [{ name: 'value-one', value: MCP_MASK }, { name: 'X-Empty', value: MCP_MASK }] } });
    expect(mcpShown(add(local))).toEqual(add({ ...local, env: [{ name: 'FILES_PROBE_KEY', value: MCP_MASK }] }));
    const plain = { name: 'linear', url: 'https://mcp.linear.app/mcp', transport: 'http' as const, scope: 'user' as const };
    expect(mcpShown(plain)).toBe(plain);
    expect(MCP_MASK).toBe('•••');
  });

  it('builds both lines for an entry a few bytes under the JSON bound whose values are empty or one character, the mask past it (R5)', () => {
    const values = Array.from({ length: 100 }, (_, i) => ({ name: `K${i}`, value: i % 2 === 0 ? '' : 'v' }));
    const base: McpEntry = { type: 'stdio', command: 'files-probe', args: [], env: values };
    const bytes = (e: McpEntry) => new TextEncoder().encode(mcpEntryJson(e)).length;
    // five arguments fill the room to six bytes under the bound: each adds its length, its two quotes and a comma between
    const fill = MCP_ENTRY_BOUNDS.json - 6 - bytes(base) - 5 * 2 - 4;
    const each = Math.floor(fill / 5);
    const entry: McpEntry = { ...base, args: [...Array.from({ length: 4 }, () => 'x'.repeat(each)), 'x'.repeat(fill - 4 * each)] };
    expect(bytes(entry)).toBe(MCP_ENTRY_BOUNDS.json - 6);
    expect(mcpEntryProblem(entry)).toBeNull();
    expect(mcpCommandLine('mcp-add', add(entry))).toHaveLength(6);
    const shown = mcpShownLine('mcp-add', add(entry));
    expect(new TextEncoder().encode(shown[3]).length).toBeGreaterThan(MCP_ENTRY_BOUNDS.json); // nine bytes for each mask
    expect(Object.values(JSON.parse(shown[3]).env as Record<string, string>).every((value) => value === MCP_MASK)).toBe(true);
  });

  it('words the shown command for a terminal, the JSON single-quoted for a shell', () => {
    expect(mcpShownCommand(add(remote))).toBe(`claude mcp add-json files-probe '{"type":"http","url":"https://files.example.test/mcp","headers":{"X-Files-Key":"•••"}}' --scope user`);
    expect(mcpShownCommand(add({ ...local, args: ["it's"], env: [] }))).toBe(`claude mcp add-json files-probe '{"type":"stdio","command":"/opt/files probe/bin/files-probe","args":["it'\\''s"]}' --scope user`);
  });
});
