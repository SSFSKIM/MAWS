// P3-HD M1: the host-memory observation cache behind route D (docs/doperpowers/plans/2026-10-17-p3-hd-direct-route.md,
// "Source truth and lifetime"; P3 co-work Decision Log 98 (1)-(3) and (9)). Observations come only from a live
// mcp_status answer tied to the exact launch that answered it; a server is a verified source only when every report of
// its launch context agrees, its scope is user or local, and the one entry that scope names in the launch's own config
// file still matches what the engine reported. Scratch config files throughout; the spike's seq 5 answer is the report.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { McpStatusResponse } from '@shared/wire/control';
import { connectorToolState } from './status';
import { ConnectorStatusCache, connectorLaunchContext, type ConnectorLaunchContext } from './provenance';
import { nodeSourceFiles, type SourceFiles } from './source-entry';
import type { ConnectorLocalKey } from './local-key';

type Private = { current: Map<string, string>; retired: Set<string> };

const REPO_ROOT = resolve(__dirname, '../../..');
type Server = { name: string; status: string; scope?: string; source?: string; config?: Record<string, unknown>; tools?: { name: string; annotations?: Record<string, unknown> }[] };
const SPIKE: McpStatusResponse = (() => {
  const row = readFileSync(join(REPO_ROOT, 'spikes/p3-connectors/fixtures/engine-mcp-call.jsonl'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { seq: number; frame: { response?: { response?: unknown } } })
    .find((entry) => entry.seq === 5)!;
  return row.frame.response!.response as McpStatusResponse;
})();
const spikeServer = (name: string): Server => structuredClone((SPIKE.mcpServers as Server[]).find((server) => server.name === name)!);
const report = (...servers: Server[]): McpStatusResponse => ({ mcpServers: servers });
const without = (answer: McpStatusResponse, name: string): McpStatusResponse => ({ mcpServers: (answer.mcpServers as Server[]).filter((server) => server.name !== name) });

const SECRET_ENV = 'omitted-env-literal-7f3a';
const HEADER = 'fake-value-not-a-credential';

let dir: string;
let home: string;
let config: string;
let project: string;
let bin: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maws-hd-provenance-'));
  home = join(dir, 'home');
  config = join(dir, 'config');
  project = join(dir, 'project');
  bin = join(dir, 'bin');
  for (const path of [home, config, project, bin]) mkdirSync(path);
  // the spike's stdio command, as the report spells it, made runnable on the launch PATH's directory
  writeFileSync(join(bin, 'toy'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(bin, 'toy'), 0o755);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const stdio = (name: string, args: string[] = ['toy-server.mjs', 'stdio']): Server => ({ name, status: 'connected', scope: 'user', source: 'user', config: { type: 'stdio', command: 'toy', args }, tools: [{ name: 'metrics_snapshot', annotations: { readOnly: true } }, { name: 'send_document', annotations: {} }] });
const userhttp = (): Server => spikeServer('userhttp');
// the scratch user file behind those reports: the spike's servers as engine-mcp-call-probe.mjs configured them
function writeConfig(edit: (file: Record<string, unknown>) => void = () => {}): void {
  const file: Record<string, unknown> = {
    hasCompletedOnboarding: true,
    mcpServers: {
      usertoy: { type: 'stdio', command: 'toy', args: ['toy-server.mjs', 'stdio'], env: { TOY_SECRET: SECRET_ENV } },
      userhttp: { type: 'http', url: 'http://127.0.0.1:47831/mcp', headers: { 'X-Probe-Header': HEADER } },
    },
    projects: { [project]: { mcpServers: { localtoy: { command: 'toy', args: ['local'] } } } },
  };
  edit(file);
  writeFileSync(join(config, '.claude.json'), JSON.stringify(file));
}
const environment = (extra: Record<string, string> = {}) => ({ HOME: home, CLAUDE_CONFIG_DIR: config, PATH: bin, USER: 'u', LOGNAME: 'u', SHELL: '/bin/zsh', TERM: 'dumb', TMPDIR: '/t', XDG_TOY: 'expanded', XDG_HEADER: HEADER, ...extra });
// the key the launcher captured: the scratch project is no repository, so its own key unless a case names another
const launch = (appSessionId = 'app-1', launchId = 'L1', extra: Record<string, string> = {}, cwd = project, localKey: ConnectorLocalKey = { kind: 'directory', key: cwd }): ConnectorLaunchContext =>
  connectorLaunchContext({ appSessionId, launchId, cwd, environment: environment(extra), localKey });
const USER_REPORT = () => report(stdio('usertoy'), userhttp(), { ...stdio('localtoy', ['local']), scope: 'local', source: 'local' }, spikeServer('projtoy'), spikeServer('dyntoy'));

function observed(cache: ConnectorStatusCache, context: ConnectorLaunchContext, answer: McpStatusResponse): void {
  cache.observe(cache.begin(context), answer);
}

describe('ConnectorStatusCache: a verified source from one live report', () => {
  it('admits user entries the launch’s own file holds, with H’s fingerprint and the reported readOnly', async () => {
    writeConfig();
    const cache = new ConnectorStatusCache();
    const answer = USER_REPORT();
    observed(cache, launch(), answer);
    const read = await cache.resolve(project, 'usertoy', 'metrics_snapshot');
    expect(read).toMatchObject({ ok: true, source: { cwd: project, server: 'usertoy', scope: 'user', transport: 'stdio', path: join(config, '.claude.json'), entryPath: ['mcpServers', 'usertoy'] }, tool: { readOnly: true } });
    const ready = connectorToolState(answer, 'usertoy', 'metrics_snapshot');
    expect(read.ok && ready.ready && read.tool.fingerprint === ready.fingerprint).toBe(true); // a route change alone never re-grants
    expect(await cache.resolve(project, 'usertoy', 'send_document')).toMatchObject({ ok: true, tool: { readOnly: false } });
    expect(await cache.resolve(project, 'usertoy', 'not_listed')).toMatchObject({ ok: true, tool: { readOnly: null } });
    const http = await cache.resolve(project, 'userhttp', 'metrics_snapshot');
    expect(http).toMatchObject({ ok: true, source: { transport: 'http', url: 'http://127.0.0.1:47831/mcp' } });
    const httpReady = connectorToolState(answer, 'userhttp', 'metrics_snapshot');
    expect(http.ok && httpReady.ready && http.tool.fingerprint === httpReady.fingerprint).toBe(true);
  });

  it('keeps project, dynamic and unreported servers engine-only or unobserved, and a directory nobody reported unobserved', async () => {
    writeConfig();
    const cache = new ConnectorStatusCache();
    observed(cache, launch(), USER_REPORT());
    expect(await cache.resolveSource(project, 'projtoy')).toEqual({ ok: false, why: 'engineOnly' });
    expect(await cache.resolveSource(project, 'dyntoy')).toEqual({ ok: false, why: 'engineOnly' });
    expect(await cache.resolveSource(project, 'nosuch')).toEqual({ ok: false, why: 'unobserved' });
    expect(await cache.resolveSource(join(dir, 'other'), 'usertoy')).toEqual({ ok: false, why: 'unobserved' });
  });

  it('is unidentified when the launch environment names no file, or the engine’s legacy file could be the one it read', async () => {
    writeConfig();
    const cache = new ConnectorStatusCache();
    observed(cache, connectorLaunchContext({ appSessionId: 'app-1', launchId: 'L1', cwd: project, environment: { PATH: bin } }), USER_REPORT());
    expect(await cache.resolveSource(project, 'usertoy')).toEqual({ ok: false, why: 'unidentified' });
    const legacy = new ConnectorStatusCache();
    observed(legacy, launch(), USER_REPORT());
    writeFileSync(join(config, '.config.json'), '{}');
    expect(await legacy.resolveSource(project, 'usertoy')).toEqual({ ok: false, why: 'unidentified' });
  });

  it('is changed when the entry left the file or its visible fields no longer match; an omitted field’s change only moves the digest', async () => {
    writeConfig();
    const cache = new ConnectorStatusCache();
    observed(cache, launch(), USER_REPORT());
    const first = await cache.resolveSource(project, 'usertoy');
    writeConfig((file) => ((file.mcpServers as Record<string, { env: Record<string, string> }>).usertoy.env.TOY_SECRET = 'rotated'));
    const second = await cache.resolveSource(project, 'usertoy');
    expect(first.ok && second.ok && first.source.sourceId === second.source.sourceId && first.source.entryDigest !== second.source.entryDigest).toBe(true);
    writeConfig((file) => ((file.mcpServers as Record<string, { args: string[] }>).usertoy.args = ['toy-server.mjs', 'http']));
    expect(await cache.resolveSource(project, 'usertoy')).toEqual({ ok: false, why: 'changed' });
    writeConfig((file) => delete (file.mcpServers as Record<string, unknown>).usertoy);
    expect(await cache.resolveSource(project, 'usertoy')).toEqual({ ok: false, why: 'changed' });
    // never another location: the same entry under the project does not stand in for the user one
    writeConfig((file) => {
      const servers = file.mcpServers as Record<string, unknown>;
      (file.projects as Record<string, { mcpServers: Record<string, unknown> }>)[project].mcpServers.usertoy = servers.usertoy;
      delete servers.usertoy;
    });
    expect(await cache.resolveSource(project, 'usertoy')).toEqual({ ok: false, why: 'changed' });
  });

  it('admits a local entry at a repository root’s key from its child directory, the cwd’s own key unread', async () => {
    const sub = join(project, 'sub');
    mkdirSync(sub);
    writeConfig((file) => ((file.projects as Record<string, unknown>)[sub] = { mcpServers: { localtoy: { command: 'toy', args: ['child'] } } }));
    const cache = new ConnectorStatusCache();
    observed(cache, launch('app-1', 'L1', {}, sub, { kind: 'repository', key: project }), report({ ...stdio('localtoy', ['local']), scope: 'local', source: 'local' }));
    expect(await cache.resolveSource(sub, 'localtoy')).toMatchObject({ ok: true, source: { cwd: sub, entryPath: ['projects', project, 'mcpServers', 'localtoy'] } });
  });

  it('keeps local scope engine-only where its launch captured no key, reading no file and no other key', async () => {
    writeConfig((file) => ((file.projects as Record<string, unknown>)[dir] = { mcpServers: { localtoy: { command: 'toy', args: ['local'] } } }));
    for (const localKey of [{ kind: 'unidentified', why: 'linkedCheckout' }, { kind: 'unidentified', why: 'notCaptured' }] as const) {
      let reads = 0;
      const files: SourceFiles = { ...nodeSourceFiles, read: async (path, max) => (reads++, nodeSourceFiles.read(path, max)) };
      const cache = new ConnectorStatusCache({ files });
      observed(cache, launch('app-1', 'L1', {}, project, localKey), report({ ...stdio('localtoy', ['local']), scope: 'local', source: 'local' }));
      expect(await cache.resolveSource(project, 'localtoy'), localKey.why).toEqual({ ok: false, why: 'unidentified' });
      expect(reads, localKey.why).toBe(0);
    }
    const context = connectorLaunchContext({ appSessionId: 'app-1', launchId: 'L1', cwd: project, environment: environment() });
    expect(context.localKey).toEqual({ kind: 'unidentified', why: 'notCaptured' });
  });

  // P3-F L245: the engine reads the `projects` entry by its key string; how the key was found is not part of it.
  it('two launches that captured the same key, once as a directory and once as a repository (`git init` between), are one source', async () => {
    writeConfig();
    const cache = new ConnectorStatusCache();
    const local = report({ ...stdio('localtoy', ['local']), scope: 'local', source: 'local' });
    observed(cache, launch('app-1', 'L1', {}, project, { kind: 'directory', key: project }), local);
    const before = await cache.resolveSource(project, 'localtoy');
    expect(before).toMatchObject({ ok: true, source: { entryPath: ['projects', project, 'mcpServers', 'localtoy'] } });
    observed(cache, launch('app-2', 'L2', {}, project, { kind: 'repository', key: project }), local);
    const after = await cache.resolveSource(project, 'localtoy');
    expect(after).toMatchObject({ ok: true, source: { entryPath: ['projects', project, 'mcpServers', 'localtoy'] } });
    if (before.ok && after.ok) expect(after.source.sourceId).toBe(before.source.sourceId);
    // an unidentified capture beside an identified one is still never resolved
    observed(cache, launch('app-3', 'L3', {}, project, { kind: 'unidentified', why: 'timeout' }), local);
    expect((await cache.resolveSource(project, 'localtoy')).ok).toBe(false);
  });
});

describe('ConnectorStatusCache: what MAWS’s own instance reads', () => {
  it('keeps no omitted value, header or report configuration in its memory or its answers', async () => {
    writeConfig();
    const cache = new ConnectorStatusCache();
    observed(cache, launch(), USER_REPORT());
    const source = await cache.resolveSource(project, 'usertoy');
    const http = await cache.resolve(project, 'userhttp', 'metrics_snapshot');
    if (!source.ok) throw new Error(source.why);
    await cache.readEntry(source.source);
    for (const held of [inspect(cache, { depth: Infinity, showHidden: true }), JSON.stringify(source), JSON.stringify(http)]) {
      expect(held).not.toContain(SECRET_ENV);
      expect(held).not.toContain('toy-server.mjs'); // even visible args stay in the file and the report, never the cache
    }
    expect(JSON.stringify(source)).not.toContain(HEADER);
    expect(JSON.stringify(http)).not.toContain(HEADER);
  });

  it('refuses a source whose meaning changed since it was resolved, rather than reading another', async () => {
    writeConfig();
    const cache = new ConnectorStatusCache();
    const context = launch();
    observed(cache, context, USER_REPORT());
    const source = await cache.resolveSource(project, 'usertoy');
    if (!source.ok) throw new Error(source.why);
    observed(cache, context, without(USER_REPORT(), 'usertoy')); // the same launch's newer report
    expect(await cache.readEntry(source.source)).toEqual({ ok: false, why: 'unobserved' });
    observed(cache, context, USER_REPORT());
    const again = await cache.resolveSource(project, 'usertoy');
    expect(again.ok && again.source.sourceId !== source.source.sourceId && again.source.generation > source.source.generation).toBe(true);
    expect(await cache.readEntry(source.source)).toEqual({ ok: false, why: 'changed' });
  });
});

describe('ConnectorStatusCache: complete reports, replacement and negative provenance', () => {
  it('a late answer to an older request of the same launch never rolls a newer one back', async () => {
    writeConfig();
    const cache = new ConnectorStatusCache();
    const context = launch();
    const older = cache.begin(context);
    const newer = cache.begin(context);
    cache.observe(newer, without(USER_REPORT(), 'usertoy'));
    cache.observe(older, USER_REPORT());
    expect(await cache.resolveSource(project, 'usertoy')).toEqual({ ok: false, why: 'unobserved' });
  });

  // P3-HD panel correction: retired when its session's launch is replaced, not only when the replacement first asks
  it('a late answer from a replaced launch is refused as soon as the replacement is known, before it requests anything', async () => {
    writeConfig();
    const cache = new ConnectorStatusCache();
    const replaced = cache.begin(launch('app-1', 'L1'));
    cache.launched('app-1', 'L2');
    cache.observe(replaced, USER_REPORT());
    expect(await cache.resolveSource(project, 'usertoy')).toEqual({ ok: false, why: 'unobserved' });
    // a session never observed is not tracked by a launch alone; one already tracked at that launch is unchanged
    cache.launched('app-untracked', 'U1');
    cache.launched('app-1', 'L2');
    const held = cache as unknown as Private;
    expect([...held.current]).toEqual([['app-1', 'L2']]);
    cache.observe(cache.begin(launch('app-1', 'L2')), USER_REPORT());
    expect(await cache.resolveSource(project, 'usertoy')).toMatchObject({ ok: true });
  });

  it('positive, exit, then another launch reporting it absent or disabled: engine-only until the attachment resets', async () => {
    writeConfig();
    for (const contrary of [without(USER_REPORT(), 'usertoy'), report(...(USER_REPORT().mcpServers as Server[]).map((server) => (server.name === 'usertoy' ? { ...server, status: 'disabled' } : server)))]) {
      const cache = new ConnectorStatusCache();
      observed(cache, launch('app-1', 'L1'), USER_REPORT()); // its engine then exits; the observation stays
      const second = launch('app-2', 'L2');
      observed(cache, second, contrary);
      expect(await cache.resolveSource(project, 'usertoy')).toEqual({ ok: false, why: 'ambiguous' });
      expect(await cache.resolveSource(project, 'userhttp')).toMatchObject({ ok: true }); // the others still agree
      observed(cache, second, USER_REPORT()); // a later agreeing report does not erase the contradiction
      expect(await cache.resolveSource(project, 'usertoy')).toEqual({ ok: false, why: 'ambiguous' });
      cache.clear();
      expect(await cache.resolveSource(project, 'usertoy')).toEqual({ ok: false, why: 'unobserved' });
      observed(cache, launch('app-3', 'L3'), USER_REPORT());
      expect(await cache.resolveSource(project, 'usertoy')).toMatchObject({ ok: true });
    }
  });

  it('config homes at one directory: one positive is a source; two positives naming two files are ambiguous', async () => {
    writeConfig();
    const config2 = join(dir, 'config2');
    mkdirSync(config2);
    writeFileSync(join(config2, '.claude.json'), readFileSync(join(config, '.claude.json')));
    const cache = new ConnectorStatusCache();
    observed(cache, launch('app-1', 'L1'), USER_REPORT());
    observed(cache, launch('app-2', 'L2', { CLAUDE_CONFIG_DIR: config2 }), without(USER_REPORT(), 'usertoy'));
    expect(await cache.resolveSource(project, 'usertoy')).toMatchObject({ ok: true, source: { path: join(config, '.claude.json') } });
    observed(cache, launch('app-3', 'L3', { CLAUDE_CONFIG_DIR: config2 }), USER_REPORT());
    expect(await cache.resolveSource(project, 'usertoy')).toEqual({ ok: false, why: 'ambiguous' });
  });
});

describe('ConnectorStatusCache: bounds and fences fail closed', () => {
  it('clear invalidates an observation begun before it and a file read in flight', async () => {
    writeConfig();
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const files: SourceFiles = { ...nodeSourceFiles, read: async (path, max) => (await held, nodeSourceFiles.read(path, max)) };
    const cache = new ConnectorStatusCache({ files });
    observed(cache, launch(), USER_REPORT());
    const reading = cache.resolveSource(project, 'usertoy');
    cache.clear();
    observed(cache, launch('app-2', 'L2'), USER_REPORT()); // a fresh attachment's observation meanwhile
    release();
    expect(await reading).toEqual({ ok: false, why: 'unavailable' });
    const before = cache.begin(launch('app-3', 'L3'));
    cache.clear();
    cache.observe(before, USER_REPORT());
    expect(await cache.resolveSource(project, 'usertoy')).toEqual({ ok: false, why: 'unobserved' });
  });

  it('a report observed while the file was being read answers what a fresh lookup answers, never the older meaning', async () => {
    writeConfig();
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const files: SourceFiles = { ...nodeSourceFiles, read: async (path, max) => (await held, nodeSourceFiles.read(path, max)) };
    const cache = new ConnectorStatusCache({ files });
    const context = launch();
    observed(cache, context, USER_REPORT());
    const reading = cache.resolveSource(project, 'usertoy');
    observed(cache, context, without(USER_REPORT(), 'usertoy'));
    release();
    expect(await reading).toEqual({ ok: false, why: 'unobserved' });
    expect(await reading).toEqual(await cache.resolveSource(project, 'usertoy'));
  });
});

describe('ConnectorStatusCache: literal entries only, under the attested launch environment', () => {
  it('the flag settings env MAWS passed overrides the plan’s, a present SDK key included; the config home stays the plan’s', async () => {
    const flagBin = join(dir, 'flag-bin');
    mkdirSync(flagBin);
    writeFileSync(join(flagBin, 'toy'), '#!/bin/sh\n');
    chmodSync(join(flagBin, 'toy'), 0o755);
    const context = connectorLaunchContext({ appSessionId: 'app-1', launchId: 'L1', cwd: project, environment: environment(), flagSettings: { env: { PATH: flagBin, XDG_FLAG: 'from-flag', CLAUDE_CONFIG_DIR: join(dir, 'elsewhere'), ODD: 7 } }, localKey: { kind: 'directory', key: project } });
    expect(context.environment).toEqual({ HOME: home, LOGNAME: 'u', PATH: flagBin, SHELL: '/bin/zsh', TERM: 'dumb', USER: 'u' });
    expect(context.configFile).toBe(join(config, '.claude.json')); // settings never move the config home
    writeConfig();
    const cache = new ConnectorStatusCache();
    observed(cache, context, USER_REPORT());
    const source = await cache.resolveSource(project, 'usertoy');
    if (!source.ok) throw new Error(source.why);
    expect(await cache.readEntry(source.source)).toMatchObject({ ok: true, entry: { executable: join(flagBin, 'toy'), env: { PATH: flagBin } } });
  });
});

// Final-local review: a contradiction in captured launch facts is sticky until the attachment resets, as one in the
// reports is. A neutral (pending, failed) newer report of the launch that contradicted, or that launch's exit, never
// makes the other launch's meaning eligible again; a clear and a fresh observation do.
describe('ConnectorStatusCache: captured launch-fact contradictions are sticky', () => {
  const local = (status = 'connected') => report({ ...stdio('localtoy', ['local']), status, scope: 'local', source: 'local' });
  const neutral = (name: string) => (answer: McpStatusResponse): McpStatusResponse => ({ mcpServers: (answer.mcpServers as Server[]).map((server) => (server.name === name ? { ...server, status: 'pending', tools: undefined } : server)) });

  it('two local keys for one server stay ambiguous after the contradicting launch reports it pending, until a reset', async () => {
    writeConfig((file) => ((file.projects as Record<string, unknown>)[dir] = { mcpServers: { localtoy: { command: 'toy', args: ['local'] } } }));
    const cache = new ConnectorStatusCache();
    observed(cache, launch('app-1', 'L1'), local());
    const second = launch('app-2', 'L2', {}, project, { kind: 'repository', key: dir });
    observed(cache, second, local());
    expect(await cache.resolveSource(project, 'localtoy')).toEqual({ ok: false, why: 'ambiguous' });
    observed(cache, second, local('pending')); // its newer report, then its engine exits: nothing more is observed
    expect(await cache.resolveSource(project, 'localtoy')).toEqual({ ok: false, why: 'ambiguous' });
    cache.clear();
    observed(cache, launch('app-3', 'L3'), local());
    expect(await cache.resolveSource(project, 'localtoy')).toMatchObject({ ok: true });
  });

  it('two launch PATHs giving one entry two meanings stay ambiguous after the second reports it pending, until a reset', async () => {
    writeConfig();
    const other = join(dir, 'other-bin');
    mkdirSync(other);
    writeFileSync(join(other, 'toy'), '#!/bin/sh\n');
    chmodSync(join(other, 'toy'), 0o755);
    const cache = new ConnectorStatusCache();
    observed(cache, launch('app-1', 'L1'), USER_REPORT());
    const second = launch('app-2', 'L2', { PATH: other });
    observed(cache, second, USER_REPORT());
    expect(await cache.resolveSource(project, 'usertoy')).toEqual({ ok: false, why: 'ambiguous' });
    observed(cache, second, neutral('usertoy')(USER_REPORT()));
    expect(await cache.resolveSource(project, 'usertoy')).toEqual({ ok: false, why: 'ambiguous' });
    expect(await cache.resolveSource(project, 'userhttp')).toMatchObject({ ok: true }); // the contradiction is the server's alone
    cache.clear();
    observed(cache, launch('app-3', 'L3', { PATH: other }), USER_REPORT());
    expect(await cache.resolveSource(project, 'usertoy')).toMatchObject({ ok: true });
  });
});
