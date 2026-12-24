// E8 M1: the CLI's `--json` answers as the runner reads them, in the shapes G0's probe recorded on 2.1.290
// (`docs/doperpowers/evidence/p1-e8/g0-cli-probe.txt`) and SPEC 30 §25.3a describes.
import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mcpShownCommand, type McpEntry } from '../../shared/plugins/cli';
import { availableOf, CUSTOM_ADD_WORDS, installedOf, listing, marketplacesOf, mutationOutcome, mcpOutcome, nameCheckOutcome, pluginRowsOf } from './cli-result';

const INSTALLED = '{"command":"install","outcome":"ok","plugin":"e8-probe@e8-scratch","pluginId":"e8-probe@e8-scratch","scope":"user","message":"Successfully installed plugin: e8-probe@e8-scratch (scope: user)"}';

describe('mutationOutcome', () => {
  it('takes the last stdout line that parses as the result, after any progress lines', () => {
    expect(mutationOutcome({ stdout: `Cloning repository…\n${INSTALLED}\n`, stderr: '', code: 0 })).toEqual({ ok: true, result: JSON.parse(INSTALLED) });
    const update = '{"command":"marketplace-update","outcome":"ok","marketplace":"e8-scratch","message":"Validating local marketplace\\nSuccessfully updated marketplace: e8-scratch"}';
    expect(mutationOutcome({ stdout: `${update}\n`, stderr: '', code: 0 })).toEqual({ ok: true, result: JSON.parse(update) });
  });
});

describe('the reads', () => {
  it('reduces plugin list rows to the widget’s fields, keeping the times and projectEnabled (P2-B)', async () => {
    const stdout = JSON.stringify(
      [
        { id: 'e8-probe@e8-scratch', version: '0.1.0', scope: 'user', enabled: true, installPath: '/c/e8-probe/0.1.0', installedAt: '2026-10-09T07:35:54.762Z', lastUpdated: '2026-10-09T08:00:00.000Z', projectEnabled: true },
        { id: 'p@m', version: 'unknown', scope: 'project', enabled: false, installPath: '', projectPath: '/nowhere/r', errors: ['broken manifest'], notes: ['shadowed'], errorDetails: [{ type: 'manifest' }] },
        { id: 'loose', version: '1', scope: 'session', enabled: true, installPath: '/l' },
      ],
      null,
      2,
    );
    const placed = { here: false, coversHere: false };
    expect(await installedOf(pluginRowsOf(stdout), '/nowhere/cwd')).toEqual([
      { id: 'e8-probe@e8-scratch', name: 'e8-probe', marketplace: 'e8-scratch', version: '0.1.0', scope: 'user', enabled: true, projectPath: null, installPath: '/c/e8-probe/0.1.0', errors: [], notes: [], installedAt: '2026-10-09T07:35:54.762Z', lastUpdated: '2026-10-09T08:00:00.000Z', projectEnabled: true, ...placed },
      { id: 'p@m', name: 'p', marketplace: 'm', version: 'unknown', scope: 'project', enabled: false, projectPath: '/nowhere/r', installPath: '', errors: ['broken manifest'], notes: ['shadowed'], installedAt: null, lastUpdated: null, projectEnabled: false, ...placed },
      { id: 'loose', name: 'loose', marketplace: '', version: '1', scope: 'session', enabled: true, projectPath: null, installPath: '/l', errors: [], notes: [], installedAt: null, lastUpdated: null, projectEnabled: false, ...placed },
    ]);
    expect(await installedOf(pluginRowsOf('[]'), '/nowhere')).toEqual([]);
  });

  it('never carries a row’s mcpServers, whose headers and environment values are verbatim (U3 F1)', async () => {
    const stdout = JSON.stringify([{ id: 'supabase@o', version: '0.1.15', scope: 'user', enabled: true, installPath: '/c/s', mcpServers: { supabase: { type: 'http', url: 'https://mcp.example/mcp?token=sk-secret-url', headers: { Authorization: 'Bearer sk-secret-header' }, env: { KEY: 'sk-secret-env' } } }, hasUserConfig: true }]);
    const rows = pluginRowsOf(stdout);
    expect(JSON.stringify(rows)).not.toContain('sk-secret'); // not even in what the host keeps
    expect(JSON.stringify(await installedOf(rows, '/nowhere'))).not.toContain('sk-secret');
  });

  it('reads the version of a folder-loaded plugin from its folder, and only for one', async () => {
    const stdout = JSON.stringify([
      { id: 'a@dir', version: '1.0.0', scope: 'user', enabled: true, installPath: '/c/a/1.0.0', readFromFolder: '/m/plugins/a', folderVersion: '1.2.0' },
      { id: 'b@dir', version: '1.0.0', scope: 'user', enabled: true, installPath: '/c/b/1.0.0', folderVersion: '9.9.9' },
      { id: 'c@dir', version: '1.0.0', scope: 'user', enabled: true, installPath: '/c/c/1.0.0', readFromFolder: '/m/plugins/c' },
    ]);
    const rows = pluginRowsOf(stdout);
    expect((await installedOf(rows, '/nowhere')).map((p) => p.version)).toEqual(['1.2.0', '1.0.0', '1.0.0']);
    expect(rows.map((r) => r.readFromFolder)).toEqual(['/m/plugins/a', null, '/m/plugins/c']); // the copy that loads: the manifest reader's anchor
    // an empty folder is none: never a path, and never a folder version
    const empty = pluginRowsOf(JSON.stringify([{ id: 'd@dir', version: '1.0.0', scope: 'user', enabled: true, installPath: '/c/d', readFromFolder: '', folderVersion: '9.9.9' }]));
    expect(empty[0].readFromFolder).toBeNull();
    expect((await installedOf(empty, '/nowhere'))[0].version).toBe('1.0.0');
  });

  describe('here and coversHere, through realpaths', () => {
    let root: string;
    beforeEach(async () => {
      root = await mkdtemp(join(tmpdir(), 'maws-p2b-places-'));
      for (const dir of ['proj/worktrees/w', 'proj2']) await mkdir(join(root, dir), { recursive: true });
      await symlink(join(root, 'proj'), join(root, 'alias'));
    });
    afterEach(() => rm(root, { recursive: true, force: true }));
    const row = (projectPath: string | null) => ({ id: 'p@m', version: '1', scope: projectPath === null ? 'user' : 'project', enabled: true, installPath: '/c', ...(projectPath === null ? {} : { projectPath }) });
    const placesOf = async (cwd: string, ...paths: (string | null)[]) => (await installedOf(pluginRowsOf(JSON.stringify(paths.map(row))), cwd)).map((p) => [p.here, p.coversHere]);

    it('one project however it is spelled: a link (as /tmp is to /private/tmp) and the realpath the CLI prints', async () => {
      const real = await realpath(join(root, 'proj'));
      expect(await placesOf(join(root, 'alias'), real, join(root, 'proj'))).toEqual([[true, true], [true, true]]);
    });

    it('a worktree under the project is covered by it, not here; a sibling sharing a prefix is neither', async () => {
      const cwd = join(root, 'proj', 'worktrees', 'w');
      expect(await placesOf(cwd, join(root, 'proj'), join(root, 'proj', 'worktrees', 'w'), join(root, 'proj2'))).toEqual([[false, true], [true, true], [false, false]]);
      expect(await placesOf(join(root, 'proj2'), join(root, 'proj'))).toEqual([[false, false]]); // `/proj2` is not under `/proj`
    });
  });

  it('reduces list --available to its fields, the source reduced and the CLI’s own install count (P2-B)', () => {
    const stdout = JSON.stringify({
      installed: [],
      available: [
        { pluginId: 'e8-probe@e8-scratch', name: 'e8-probe', description: 'One skill and one command, for the probe', marketplaceName: 'e8-scratch', source: './plugins/e8-probe' },
        { pluginId: 'figma@anthropic-plugin-directory', name: 'figma', description: 'Figma', marketplaceName: 'anthropic-plugin-directory', version: '2.2.108', source: { source: 'url', url: 'https://x', sha: 'f'.repeat(40) }, installCount: 9 },
        { pluginId: 'fd@anthropic-plugin-directory', name: 'fd', marketplaceName: 'anthropic-plugin-directory', source: { source: 'git-subdir', url: 'https://github.com/anthropics/claude-plugins-official', path: 'plugins/frontend-design', ref: 'main' } },
        { pluginId: 'gh@o', name: 'gh', marketplaceName: 'o', source: { source: 'github', repo: 'a/b' }, installCount: 1290640 },
        { pluginId: 'pinned@o', name: 'pinned', marketplaceName: 'o', source: { source: 'github', repo: 'a/b', ref: 'v2' } },
        { pluginId: 'shaed@o', name: 'shaed', marketplaceName: 'o', source: { source: 'github', repo: 'a/b', ref: 'v2', sha: 'a'.repeat(40) } },
        { pluginId: 'odd@o', name: 'odd', marketplaceName: 'o', source: { url: 7 }, installCount: 1.5 },
        { pluginId: 'neg@o', name: 'neg', marketplaceName: 'o', source: 42, installCount: -3 },
        { pluginId: 'str@o', name: 'str', marketplaceName: 'o', installCount: '12' },
      ],
    });
    const none = { description: null, version: null };
    expect(availableOf(stdout)).toEqual([
      { pluginId: 'e8-probe@e8-scratch', name: 'e8-probe', marketplaceName: 'e8-scratch', description: 'One skill and one command, for the probe', version: null, source: './plugins/e8-probe', installCount: null },
      { pluginId: 'figma@anthropic-plugin-directory', name: 'figma', marketplaceName: 'anthropic-plugin-directory', description: 'Figma', version: '2.2.108', source: { kind: 'url', url: 'https://x', repo: null, path: null, ref: null, sha: 'f'.repeat(40) }, installCount: 9 },
      { pluginId: 'fd@anthropic-plugin-directory', name: 'fd', marketplaceName: 'anthropic-plugin-directory', ...none, source: { kind: 'git-subdir', url: 'https://github.com/anthropics/claude-plugins-official', repo: null, path: 'plugins/frontend-design', ref: 'main', sha: null }, installCount: null },
      { pluginId: 'gh@o', name: 'gh', marketplaceName: 'o', ...none, source: { kind: 'github', url: null, repo: 'a/b', path: null, ref: null, sha: null }, installCount: 1290640 },
      // P4-AGG M2: the ref and the sha both kept, each route's own pin (the fold key reads the sha beside a ref, source-key.ts)
      { pluginId: 'pinned@o', name: 'pinned', marketplaceName: 'o', ...none, source: { kind: 'github', url: null, repo: 'a/b', path: null, ref: 'v2', sha: null }, installCount: null },
      { pluginId: 'shaed@o', name: 'shaed', marketplaceName: 'o', ...none, source: { kind: 'github', url: null, repo: 'a/b', path: null, ref: 'v2', sha: 'a'.repeat(40) }, installCount: null },
      { pluginId: 'odd@o', name: 'odd', marketplaceName: 'o', ...none, source: { kind: 'unknown', url: null, repo: null, path: null, ref: null, sha: null }, installCount: null },
      { pluginId: 'neg@o', name: 'neg', marketplaceName: 'o', ...none, source: null, installCount: null },
      { pluginId: 'str@o', name: 'str', marketplaceName: 'o', ...none, source: null, installCount: null },
    ]);
  });

  it('reduces marketplace list rows to name, source kind, locator, the branch or tag it is pinned to, and install location', () => {
    const stdout = JSON.stringify([
      { name: 'e8-scratch', source: 'directory', path: '/tmp/e8-g0/run1/market', installLocation: '/tmp/e8-g0/run1/market' },
      { name: 'gh', source: 'github', repo: 'owner/repo', ref: 'main', installLocation: '/c/plugins/marketplaces/gh' },
      { name: 'u', source: 'url', url: 'https://example.com/m.json', installLocation: '/c/plugins/marketplaces/u' },
      { name: 'org', source: 'claudeai', marketplaceId: 'mk', organizationUuid: 'o', status: 'ok' },
      { name: 'blank', source: 'github', repo: 'o/b', installLocation: '' },
    ]);
    expect(marketplacesOf(stdout)).toEqual([
      { name: 'e8-scratch', source: 'directory', locator: '/tmp/e8-g0/run1/market', ref: null, installLocation: '/tmp/e8-g0/run1/market' },
      { name: 'gh', source: 'github', locator: 'owner/repo', ref: 'main', installLocation: '/c/plugins/marketplaces/gh' }, // P2-B: the ref decides its relative entries' fold key
      { name: 'u', source: 'url', locator: 'https://example.com/m.json', ref: null, installLocation: '/c/plugins/marketplaces/u' },
      { name: 'org', source: 'claudeai', locator: null, ref: null, installLocation: null },
      { name: 'blank', source: 'github', locator: 'o/b', ref: null, installLocation: null }, // P2-B: an empty location is none
    ]);
  });

  it('answers a listing only from a CLI that exited 0, else with its own last words', () => {
    expect(listing({ stdout: '[]', stderr: '', code: 0 }, pluginRowsOf)).toEqual([]);
    expect(() => listing({ stdout: '', stderr: 'Error: settings.json is not valid JSON\n', code: 1 }, pluginRowsOf)).toThrow('Error: settings.json is not valid JSON');
    expect(() => listing({ stdout: '', stderr: '', code: 2 }, pluginRowsOf)).toThrow('the CLI exited 2 without a listing');
  });
});

// UX wave U11g (docs/doperpowers/plans/2026-11-14-ux-wave-U11g-custom-connector.md, §B's table and §C): a custom add's
// outcome never reads stdout, words its success from the input, and forwards the CLI's last error line whole only when it
// holds no value slot's content, as written or as JSON escapes it; otherwise the fixed sentence with the exit code and
// the shown command. Nothing is replaced inside a line.
describe('the outcome of a custom add', () => {
  const stdio: McpEntry = { type: 'stdio', command: 'files-probe', args: ['--root', '/srv'], env: [{ name: 'FILES_PROBE_KEY', value: 'value-one' }] };
  const http: McpEntry = { type: 'http', url: 'https://files.example.test/mcp', headers: [{ name: 'X-Files-Key', value: 'value-two' }] };
  const input = (entry: McpEntry = stdio, name = 'files-probe') => ({ name, scope: 'user' as const, entry });
  const failed = (stderr: string, entry: McpEntry = stdio, name = 'files-probe', code = 1) => mcpOutcome('mcp-add', input(entry, name), { stdout: '', stderr, code });
  const withheld = (entry: McpEntry = stdio, name = 'files-probe', code = 1) => ({ ok: false, error: { code: 'cli_failed', message: CUSTOM_ADD_WORDS.withheld(code, mcpShownCommand(input(entry, name))), failureCode: 'message_withheld', shownCommand: null } });

  it('withholds a line holding a value as written, and one holding it as JSON escapes it, with the exit code and the shown command', () => {
    expect(failed('refused because of value-one, try again\n')).toEqual(withheld());
    const quoted: McpEntry = { ...stdio, env: [{ name: 'FILES_PROBE_KEY', value: 'say "hi" \\ there' }] };
    const escaped = `Invalid configuration: env.OTHER: Invalid input, near ${JSON.stringify({ FILES_PROBE_KEY: 'say "hi" \\ there' })}`; // not the read-back error, which R10 withholds by its phrase
    expect(escaped.includes('say "hi" \\ there')).toBe(false); // only its JSON form is in the line
    expect(failed(`${escaped}\n`, quoted)).toEqual(withheld(quoted));
    expect(failed('value-one\n', stdio, 'files-probe', 2)).toEqual(withheld(stdio, 'files-probe', 2));
    expect((withheld().error.message as string).includes('value-one')).toBe(false);
  });

  // a tab is a control character, which the entry's rule refuses before anything runs (mcpEntryProblem)
  it('tests the line as the CLI wrote it, before trimming: a value with a space or a Unicode space at either end is withheld', () => {
    for (const value of ['value-one ', ' value-one', 'value-one\u00a0', '\u2003value-one', 'value-one\u3000', '\u00a0value-one ']) {
      for (const entry of [{ ...stdio, env: [{ name: 'FILES_PROBE_KEY', value }] }, { ...http, headers: [{ name: 'X-Files-Key', value }] }] as McpEntry[]) {
        const outcome = failed(`refused ${value}\n`, entry);
        expect(outcome, JSON.stringify(value)).toEqual(withheld(entry));
        expect(JSON.stringify(outcome).includes(value.trim())).toBe(false);
      }
    }
    // a line that begins with the value: a trim before the test would cut its leading space and pass the line
    for (const value of [' value-one', '\u00a0value-one']) {
      for (const entry of [{ ...stdio, env: [{ name: 'FILES_PROBE_KEY', value }] }, { ...http, headers: [{ name: 'X-Files-Key', value }] }] as McpEntry[]) {
        const outcome = failed(`${value} was refused\n`, entry);
        expect(outcome, JSON.stringify(value)).toEqual(withheld(entry));
        expect(JSON.stringify(outcome).includes(value.trim())).toBe(false);
      }
    }
    // what is forwarded is still the trimmed line
    expect(failed('  MCP server files-probe already exists in user config  \n')).toMatchObject({ ok: false, error: { message: 'MCP server files-probe already exists in user config', failureCode: null } });
  });

  it('never reads stdout: a failure with no error line is no_result in today’s words, whatever stdout holds', () => {
    expect(mcpOutcome('mcp-add', input(), { stdout: 'value-one\n', stderr: '', code: 1 })).toEqual({ ok: false, error: { code: 'no_result', message: 'the CLI exited 1 without a result', failureCode: null, shownCommand: null } });
    expect(mcpOutcome('mcp-add', input(), { stdout: '', stderr: '', code: null })).toMatchObject({ ok: false, error: { code: 'no_result', message: 'the CLI ended without a result' } });
  });
});

// UX wave U11g (§B, R3): the engine host's name check before the run, read from the inventory of the page's folder
describe('nameCheckOutcome', () => {
  const server = (name: string, scope: 'app' | 'user' | 'project' | 'local') => ({ name, scope, path: '/cfg/.claude.json', transport: 'stdio' as const });
  it('refuses a name configured in any scope with that scope, one held by MAWS’s own list, and a read that was not whole; a free name passes', () => {
    for (const scope of ['user', 'project', 'local'] as const) {
      expect(nameCheckOutcome({ servers: [server('other', 'user'), server('files-probe', scope)], serversRead: true }, 'files-probe')).toEqual({ ok: false, error: { code: 'spawn_failed', message: `files-probe is already configured here (${scope} scope). Nothing was added.`, failureCode: 'name_configured', shownCommand: null } });
    }
    expect(nameCheckOutcome({ servers: [server('files-probe', 'app')], serversRead: true }, 'files-probe')).toEqual({ ok: false, error: { code: 'spawn_failed', message: 'files-probe is held by MAWS’s own list (Settings › Sessions › MCP servers). Nothing was added.', failureCode: 'name_configured', shownCommand: null } });
    expect(nameCheckOutcome({ servers: [], serversRead: false }, 'files-probe')).toEqual({ ok: false, error: { code: 'spawn_failed', message: 'Not every configuration here could be read, so the name can’t be checked. Nothing was added.', failureCode: 'configuration_unread', shownCommand: null } });
    expect(nameCheckOutcome({ servers: [server('other', 'user'), server('Files-probe', 'user')], serversRead: true }, 'files-probe')).toBeNull();
  });
});
