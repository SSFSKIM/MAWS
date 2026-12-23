import { mkdtemp, readFile, realpath, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ModelCatalogueSchema } from '@shared/sessions/models';
import { loadJournal } from '../../test/support/fixtures';
import { BUILTIN_MODELS, catalogueKey, effectiveBaseUrl, ModelsCache, modelsKey } from './models-cache';
import { managedSettingsDir } from './session-start-hooks'; // P5 O7 M9

let userData: string;
beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), 'maws-models-'));
});
afterEach(async () => {
  await rm(userData, { recursive: true, force: true });
});

const file = () => join(userData, 'engine-host', 'models.json');
const readsModels = () => (loadJournal('pass1', 'reads').find((r) => r.seq === 3)!.frame as { response: { response: { models: unknown[] } } }).response.response.models;
// a Direct launch's initialize (pass2/auto-unrouted seq 4): no relay aliases, the engine's own fable id
const directModels = () => (loadJournal('pass2', 'auto-unrouted').find((r) => r.seq === 4)!.frame as { response: { response: { models: unknown[] } } }).response.response.models;
const RELAY = modelsKey('2.1.283', 'gateway');
const DIRECT = modelsKey('2.1.283', 'direct');

const FINGERPRINT = expect.stringMatching(/^[0-9a-f]{64}$/); // ticket 851, M3's review: the gateway values' digest

describe('models catalogue cache', () => {
  it('answers the built-in list before any catalogue was seen: the five entries of reads.jsonl, no relay alias', async () => {
    const cache = new ModelsCache(userData);
    await cache.load();
    const answer = cache.answer();
    expect(ModelCatalogueSchema.parse(answer)).toEqual(answer);
    expect(answer).toEqual({ source: 'builtin', at: null, models: BUILTIN_MODELS });
    expect(BUILTIN_MODELS.map((m) => m.value)).toEqual(['default', 'opus', 'fable', 'sonnet', 'haiku']);
    expect(BUILTIN_MODELS.filter((m) => m.supportsAutoMode === false).map((m) => m.value)).toEqual(['haiku']);
    const recorded = readsModels() as { value: string; displayName: string }[];
    for (const entry of BUILTIN_MODELS) expect(recorded.find((m) => m.value === entry.value)?.displayName).toBe(entry.displayName);
  });

  it('keeps each catalogue under its key temp-then-rename and answers it as cached, across a restart', async () => {
    const cache = new ModelsCache(userData, { now: () => '2026-09-29T10:00:00.000Z' });
    await cache.load();
    await cache.update(RELAY, readsModels());
    expect(cache.answer(RELAY)).toMatchObject({ source: 'cached', at: '2026-09-29T10:00:00.000Z' });
    expect(cache.answer(RELAY).models.map((m) => m.value)).toContain('claude/astra');
    const onDisk = JSON.parse(await readFile(file(), 'utf8')) as { entries: Record<string, { at: string; models: { value: string }[] }> };
    expect(Object.keys(onDisk.entries)).toEqual([RELAY]);
    expect(onDisk.entries[RELAY]!.at).toBe('2026-09-29T10:00:00.000Z');
    expect(onDisk.entries[RELAY]!.models).toHaveLength(12);
    const again = new ModelsCache(userData);
    await again.load();
    expect(again.answer(RELAY)).toEqual(cache.answer(RELAY));
  });

  it('a Direct launch and a relay launch keep their own lists; a key never seen answers what was last listed, no key the newest', async () => {
    let clock = 0;
    const cache = new ModelsCache(userData, { now: () => `2026-09-29T10:00:0${clock++}.000Z` });
    await cache.load();
    expect(cache.answer(DIRECT).source).toBe('builtin');
    await cache.update(RELAY, readsModels());
    // observation set 4: a route never listed answers another route's list, the relay's aliases never answering for Direct
    expect(cache.answer(DIRECT)).toMatchObject({ source: 'cached', at: '2026-09-29T10:00:00.000Z' });
    expect(cache.answer(DIRECT).models).toEqual(cache.answer(RELAY).models.filter((m) => !m.value.startsWith('claude/')));
    expect(cache.answer(RELAY).models.some((m) => m.value.startsWith('claude/'))).toBe(true);
    await cache.update(DIRECT, directModels());
    const values = (key?: string) => cache.answer(key).models.map((m) => m.value);
    expect(values(RELAY)).toContain('claude/astra');
    expect(values(DIRECT)).toEqual(['default', 'opus', 'claude-fable-5-1[1m]', 'sonnet', 'haiku']);
    expect(values()).toEqual(values(DIRECT)); // the most recently updated
    await cache.update(RELAY, readsModels());
    expect(values()).toEqual(values(RELAY));
    // another binary's catalogue is another key; until that binary lists, its route's newest list on another binary answers
    expect(cache.answer(modelsKey('2.1.284', 'gateway'))).toEqual(cache.answer(RELAY));
    expect(cache.answer(modelsKey('2.1.284', 'direct'))).toEqual(cache.answer(DIRECT));
    const again = new ModelsCache(userData);
    await again.load();
    expect(again.answer(DIRECT)).toEqual(cache.answer(DIRECT));
    expect(again.answer()).toEqual(cache.answer(RELAY));
  });

  // A session kept on an older engine lists its models when it is resumed, after the current engine has: its list never
  // answers for the installed version, which has listed none yet.
  it("answers for a version that has listed nothing with the closest older version's list, however late an older one was written", async () => {
    let clock = 0;
    const cache = new ModelsCache(userData, { now: () => `2026-12-23T02:15:0${clock++}.000Z` });
    await cache.load();
    const opus = (name: string) => [{ value: 'opus', displayName: name }];
    await cache.update(modelsKey('2.1.358', 'gateway'), opus('Opus 5.7'));
    await cache.update(modelsKey('2.1.356', 'gateway'), opus('Opus 5.6'));
    await cache.update(modelsKey('2.1.99', 'gateway'), opus('Opus 4'));
    await cache.update(modelsKey('2.1.335', 'gateway'), opus('Opus 5.5'));
    const named = (key?: string) => cache.answer(key).models[0]!.displayName;
    expect(named(modelsKey('2.1.357', 'gateway'))).toBe('Opus 5.6');
    expect(named(modelsKey('2.1.357', 'direct'))).toBe('Opus 5.6'); // a route never listed, by the same order
    expect(named(modelsKey('2.1.340', 'gateway'))).toBe('Opus 5.5');
    expect(named(modelsKey('2.1.90', 'gateway'))).toBe('Opus 5.7'); // none older: the newest there is
    expect(named()).toBe('Opus 5.7');
  });

  it('drops entries that are not catalogue entries and ignores an empty list', async () => {
    const cache = new ModelsCache(userData);
    await cache.load();
    await cache.update(RELAY, [{ value: 'sonnet', displayName: 'Sonnet 5' }, { value: 'broken' }, 'nonsense']);
    expect(cache.answer(RELAY).models).toEqual([{ value: 'sonnet', displayName: 'Sonnet 5' }]);
    await cache.update(RELAY, []);
    expect(cache.answer(RELAY).models).toEqual([{ value: 'sonnet', displayName: 'Sonnet 5' }]);
  });

  it('answers the built-in list over an unreadable cache file, with a warning', async () => {
    await mkdir(join(userData, 'engine-host'), { recursive: true });
    for (const text of ['{"at":', '{"at":"2026-09-29T10:00:00.000Z","models":[]}' /* the unkeyed file before debt wave 3 */]) {
      await writeFile(file(), text);
      const warnings: string[] = [];
      const cache = new ModelsCache(userData, { warn: (m) => warnings.push(m) });
      await cache.load();
      expect(cache.answer().source).toBe('builtin');
      expect(warnings).toHaveLength(1);
    }
  });

  // P2-F L117 (G3's pattern): a later build's key in the file or an entry is stripped on read, the file left as it was
  // until the next update writes this build's shape
  it("reads a cache carrying a later build's keys, leaves its bytes on read and writes back only the current shape", async () => {
    await mkdir(join(userData, 'engine-host'), { recursive: true });
    const models = [{ value: 'sonnet', displayName: 'Sonnet' }];
    const text = JSON.stringify({ entries: { [RELAY]: { at: '2026-09-29T10:00:00.000Z', models, futureKey: 1 } }, futureKey: 2 });
    await writeFile(file(), text);
    const warnings: string[] = [];
    const cache = new ModelsCache(userData, { now: () => '2026-09-29T11:00:00.000Z', warn: (m) => warnings.push(m) });
    await cache.load();
    expect(cache.answer(RELAY)).toEqual({ models, source: 'cached', at: '2026-09-29T10:00:00.000Z' });
    expect(warnings).toEqual([]);
    expect(await readFile(file(), 'utf8')).toBe(text);
    await cache.update(DIRECT, models);
    expect(JSON.parse(await readFile(file(), 'utf8'))).toEqual({ entries: { [RELAY]: { at: '2026-09-29T10:00:00.000Z', models }, [DIRECT]: { at: '2026-09-29T11:00:00.000Z', models } } });
  });
});

// Debt wave 5: what a launch's catalogue depends on beyond its route, the model environment the engine will run with
// (the spawn environment, then the settings files' `env` blocks in the engine's order, user < project < local < flag).
describe('catalogueKey', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'maws-model-env-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });
  const settings = async (dir: string, name: string, value: unknown) => {
    await mkdir(join(dir, '.claude'), { recursive: true });
    await writeFile(join(dir, '.claude', name), typeof value === 'string' ? value : JSON.stringify(value));
  };

  it('is the route key when no settings file changes the model environment the spawn and user settings set', async () => {
    const home = join(root, 'home');
    const project = join(root, 'project');
    await settings(home, 'settings.json', { env: { ANTHROPIC_DEFAULT_OPUS_MODEL: 'claude-opus-5-5[1m]' } });
    await settings(project, 'settings.json', { env: { ANTHROPIC_DEFAULT_OPUS_MODEL: 'claude-opus-5-5[1m]', MCP_TIMEOUT: '9000' }, model: 'opus' }); // same value; not a model variable
    const env = { HOME: home, ANTHROPIC_DEFAULT_SONNET_MODEL: 'claude-sonnet-5-5' };
    expect(await catalogueKey('2.1.283', 'gateway', { env, cwd: project })).toBe(RELAY);
    expect(await catalogueKey('2.1.283', 'gateway', { env, cwd: null })).toBe(RELAY);
    expect(await catalogueKey('2.1.283', 'gateway', { env, cwd: join(root, 'missing') })).toBe(RELAY);
  });

  it('keys a launch apart when its project settings set model env, the M6 home-directory case: the home as a project under a scratch config home', async () => {
    const home = join(root, 'home');
    const config = join(root, 'config');
    await settings(home, 'settings.json', { env: { ANTHROPIC_DEFAULT_OPUS_MODEL: 'claude-opus-5-5[1m]', CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY: 1 } });
    const env = { HOME: home, CLAUDE_CONFIG_DIR: config };
    const atHome = await catalogueKey('2.1.283', 'gateway', { env, cwd: home });
    expect(atHome).toMatch(/^2\.1\.283\/gateway\/env-[0-9a-f]{12}$/);
    expect(await catalogueKey('2.1.283', 'direct', { env, cwd: home })).toBe(atHome.replace('/gateway/', '/direct/'));
    expect(await catalogueKey('2.1.283', 'gateway', { env, cwd: root })).toBe(RELAY); // elsewhere, the route's
    // with the owner's config home the same file is user settings, which every launch reads: the route's key again
    expect(await catalogueKey('2.1.283', 'gateway', { env: { HOME: home }, cwd: home })).toBe(RELAY);
  });

  it('layers local over project and flag over both, so equal effective environments share a key', async () => {
    const a = join(root, 'a');
    const b = join(root, 'b');
    await settings(a, 'settings.json', { env: { ANTHROPIC_MODEL: 'haiku' } });
    await settings(a, 'settings.local.json', { env: { ANTHROPIC_MODEL: 'sonnet' } });
    await settings(b, 'settings.json', { env: { ANTHROPIC_MODEL: 'sonnet' } });
    const keyA = await catalogueKey('2.1.283', 'gateway', { env: {}, cwd: a });
    expect(keyA).not.toBe(RELAY);
    expect(await catalogueKey('2.1.283', 'gateway', { env: {}, cwd: b })).toBe(keyA);
    expect(await catalogueKey('2.1.283', 'gateway', { env: {}, cwd: a, flagEnv: { ANTHROPIC_MODEL: 'haiku' } })).toBe(await catalogueKey('2.1.283', 'gateway', { env: {}, cwd: null, flagEnv: { ANTHROPIC_MODEL: 'haiku' } }));
  });

  // P2-F wave S (S-catalogue; the owner's D1): the engine 2.1.296 reads the local store at the repository's canonical
  // root (the main checkout for a linked worktree, the repository root for a subdirectory), the cwd's own file merged
  // under it, so a worktree or a subdirectory of a repository whose local settings set model env keys apart
  describe("the local store at the repository's canonical root", () => {
    const git = async (dir: string, entries: Record<string, string>) => {
      for (const [name, text] of Object.entries(entries)) {
        await mkdir(join(dir, name, '..'), { recursive: true });
        await writeFile(join(dir, name), text);
      }
    };
    // a repository `main` with a linked worktree `wt` beside it, laid out as `git worktree add ../wt` writes it
    const repository = async () => {
      const real = await realpath(root);
      const main = join(real, 'main');
      const wt = join(real, 'wt');
      await mkdir(join(main, '.git'), { recursive: true });
      await git(main, { '.git/worktrees/wt/commondir': '../..\n', '.git/worktrees/wt/gitdir': `${join(wt, '.git')}\n` });
      await git(wt, { '.git': `gitdir: ${join(main, '.git', 'worktrees', 'wt')}\n` });
      await mkdir(join(main, 'sub'), { recursive: true });
      return { main, wt, sub: join(main, 'sub'), keyed: async () => {
        const plain = join(real, 'plain');
        await settings(plain, 'settings.local.json', { env: { ANTHROPIC_MODEL: 'sonnet' } });
        return catalogueKey('2.1.283', 'gateway', { env: {}, cwd: plain });
      } };
    };

    it("keys a linked worktree and a subdirectory by the main checkout's local settings", async () => {
      const { main, wt, sub, keyed } = await repository();
      expect(await catalogueKey('2.1.283', 'gateway', { env: {}, cwd: wt })).toBe(RELAY); // nothing sets model env yet
      await settings(main, 'settings.local.json', { env: { ANTHROPIC_MODEL: 'sonnet' } });
      const sonnet = await keyed(); // a directory whose own local settings set the same
      expect(sonnet).not.toBe(RELAY);
      expect(await catalogueKey('2.1.283', 'gateway', { env: {}, cwd: wt })).toBe(sonnet);
      expect(await catalogueKey('2.1.283', 'gateway', { env: {}, cwd: sub })).toBe(sonnet);
      expect(await catalogueKey('2.1.283', 'gateway', { env: {}, cwd: main })).toBe(sonnet);
    });

    it("reads the cwd's own local settings beneath the canonical store's, which wins a variable both set", async () => {
      const { main, wt, keyed } = await repository();
      await settings(wt, 'settings.local.json', { env: { ANTHROPIC_MODEL: 'sonnet' } }); // the legacy overlay alone
      const sonnet = await keyed();
      expect(await catalogueKey('2.1.283', 'gateway', { env: {}, cwd: wt })).toBe(sonnet);
      await settings(main, 'settings.local.json', { env: { ANTHROPIC_MODEL: 'haiku' } });
      expect(await catalogueKey('2.1.283', 'gateway', { env: {}, cwd: wt })).toBe(await catalogueKey('2.1.283', 'gateway', { env: {}, cwd: main }));
      expect(await catalogueKey('2.1.283', 'gateway', { env: {}, cwd: wt })).not.toBe(sonnet);
    });

    it('keeps the store at the cwd under a repository rooted at the home directory, and for a .git file that is not a worktree', async () => {
      const { main, sub } = await repository();
      await settings(main, 'settings.local.json', { env: { ANTHROPIC_MODEL: 'sonnet' } });
      expect(await catalogueKey('2.1.283', 'gateway', { env: { HOME: main }, cwd: sub })).toBe(RELAY); // the home is never a repository store
      const odd = join(await realpath(root), 'odd');
      await git(odd, { '.git': 'gitdir: /nowhere/at/all\n' });
      expect(await catalogueKey('2.1.283', 'gateway', { env: {}, cwd: odd })).toBe(RELAY);
    });
  });

  // P2-F wave S (S-catalogue): the global config's env (`~/.claude.json`, inside CLAUDE_CONFIG_DIR when set) is applied
  // over the spawn environment and under every settings source, alike for every launch
  // P2-F S-catalogue review: CLAUDE_CODE_RESTRICTED in the spawn environment empties the engine's setting sources
  // (2.1.296 `vSr`), so only the global config and the flag settings set env; CLAUDE_CODE_SAFE_MODE changes no env
  it('reads no user, project or local settings when the spawn environment sets CLAUDE_CODE_RESTRICTED', async () => {
    const home = join(root, 'home');
    const project = join(root, 'project');
    await settings(home, 'settings.json', { env: { ANTHROPIC_MODEL: 'haiku' } });
    await settings(project, 'settings.local.json', { env: { ANTHROPIC_MODEL: 'sonnet' } });
    for (const restricted of [{ CLAUDE_CODE_RESTRICTED: '1' }, { CLAUDE_CODE_RESTRICTED: ' TRUE ' }]) {
      const env = { HOME: home, ...restricted };
      expect(await catalogueKey('2.1.283', 'gateway', { env, cwd: project })).toBe(RELAY); // the local settings are not read
      const flagged = await catalogueKey('2.1.283', 'gateway', { env, cwd: project, flagEnv: { ANTHROPIC_MODEL: 'haiku' } });
      expect(flagged).not.toBe(RELAY); // the user settings' value is no launch's: the flag's sets the model apart
      expect(flagged).toBe(await catalogueKey('2.1.283', 'gateway', { env: {}, cwd: null, flagEnv: { ANTHROPIC_MODEL: 'haiku' } }));
    }
    const plain = { HOME: home, CLAUDE_CODE_RESTRICTED: '0', CLAUDE_CODE_SAFE_MODE: '1' };
    expect(await catalogueKey('2.1.283', 'gateway', { env: plain, cwd: project })).toBe(await catalogueKey('2.1.283', 'gateway', { env: { HOME: home }, cwd: project }));
    expect(await catalogueKey('2.1.283', 'gateway', { env: plain, cwd: project })).not.toBe(RELAY);
  });

  it("layers the global config's env between the spawn environment and the user settings", async () => {
    const home = join(root, 'home');
    const project = join(root, 'project');
    await mkdir(home, { recursive: true });
    await writeFile(join(home, '.claude.json'), JSON.stringify({ numStartups: 3, env: { ANTHROPIC_MODEL: 'haiku' } }));
    const env = { HOME: home, ANTHROPIC_MODEL: 'sonnet' };
    await settings(project, 'settings.json', { env: { ANTHROPIC_MODEL: 'haiku' } }); // what every launch runs with already
    expect(await catalogueKey('2.1.283', 'gateway', { env, cwd: project })).toBe(RELAY);
    await settings(project, 'settings.json', { env: { ANTHROPIC_MODEL: 'sonnet' } }); // the spawn's value, which the global config replaced
    expect(await catalogueKey('2.1.283', 'gateway', { env, cwd: project })).not.toBe(RELAY);
    const config = join(root, 'config');
    await mkdir(config, { recursive: true });
    await writeFile(join(config, '.claude.json'), JSON.stringify({ env: { ANTHROPIC_MODEL: 'sonnet' } }));
    expect(await catalogueKey('2.1.283', 'gateway', { env: { ...env, CLAUDE_CONFIG_DIR: config }, cwd: project })).toBe(RELAY);
    await writeFile(join(config, '.config.json'), JSON.stringify({ env: { ANTHROPIC_MODEL: 'haiku' } })); // the legacy file, read while it exists
    expect(await catalogueKey('2.1.283', 'gateway', { env: { ...env, CLAUDE_CONFIG_DIR: config }, cwd: project })).not.toBe(RELAY);
  });

  it('reads an unreadable or malformed settings file as no env', async () => {
    const project = join(root, 'project');
    await settings(project, 'settings.json', '{ not json');
    await settings(project, 'settings.local.json', { env: ['ANTHROPIC_MODEL'] });
    expect(await catalogueKey('2.1.283', 'gateway', { env: {}, cwd: project })).toBe(RELAY);
  });
});

describe('ModelsCache.answer with a fallback key', () => {
  it("answers a keyed launch's own list, else its route's, else the built-in list", async () => {
    const cache = new ModelsCache(userData);
    await cache.load();
    const keyed = `${RELAY}/env-0123456789ab`;
    expect(cache.answer(keyed, RELAY).source).toBe('builtin');
    await cache.update(RELAY, readsModels());
    expect(cache.answer(keyed, RELAY).models.map((m) => m.value)).toContain('claude/astra');
    await cache.update(keyed, directModels());
    expect(cache.answer(keyed, RELAY).models.map((m) => m.value)).toEqual(['default', 'opus', 'claude-fable-5-1[1m]', 'sonnet', 'haiku']);
    expect(cache.answer(RELAY).models.map((m) => m.value)).toContain('claude/astra'); // the route's own list untouched
  });

  // Observation set 4's review: a launch keyed by its model environment that no launch of this engine version listed yet
  // answers the list of the same route and environment on another version, before its route's (whose rows lack what the
  // environment sets); then its route's plain list, this version's before another's; then any.
  it("answers a keyed launch's list on another version before its route's, then its route's", async () => {
    let clock = 0;
    const cache = new ModelsCache(userData, { now: () => `2026-09-29T10:00:0${clock++}.000Z` });
    await cache.load();
    const env = 'env-0123456789ab';
    const next = modelsKey('2.1.284', 'gateway');
    const values = (key: string, fallback: string) => cache.answer(key, fallback).models.map((m) => m.value);
    const envList = directModels().map((m) => (m as { value: string }).value);
    await cache.update(`${RELAY}/${env}`, directModels()); // the environment's list on the older version, first
    await cache.update(RELAY, readsModels()); // the route's, later
    await cache.update(`${RELAY}/env-ffffffffffff`, readsModels()); // another environment's, latest
    expect(values(`${next}/${env}`, next)).toEqual(envList);
    // this version's route list, once listed, does not displace the environment's own on another version
    await cache.update(next, readsModels());
    expect(values(`${next}/${env}`, next)).toEqual(envList);
    // an environment no version listed: the route's list, this version's
    await cache.update(next, directModels().slice(0, 2));
    expect(values(`${next}/env-aaaaaaaaaaaa`, next)).toEqual(envList.slice(0, 2));
    // a version whose route never listed either: the route's newest plain list, never another environment's
    expect(values(`${modelsKey('2.1.285', 'gateway')}/env-aaaaaaaaaaaa`, modelsKey('2.1.285', 'gateway'))).toEqual(envList.slice(0, 2));
  });
});

// P5 O7 M9 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M9 "The relay check and the features"): the
// machine route's effective base URL, over catalogueKey's precedence (spawn < global config < user < project < local <
// flag), CLAUDE_CODE_RESTRICTED emptying the setting sources, and managed settings last through resolve-style.ts's per-OS
// path, read here beneath a scratch system root (never the machine's own)
describe('effectiveBaseUrl', () => {
  const RELAY_URL = 'http://127.0.0.1:8641';
  const OTHER = 'https://inference.example.invalid';
  let root: string;
  let system: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'maws-base-url-'));
    system = join(root, 'system');
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });
  const settings = async (dir: string, name: string, value: unknown) => {
    await mkdir(join(dir, '.claude'), { recursive: true });
    await writeFile(join(dir, '.claude', name), typeof value === 'string' ? value : JSON.stringify(value));
  };
  const managed = async (name: string, value: unknown) => {
    const dir = join(system, managedSettingsDir('linux'));
    await mkdir(join(dir, 'managed-settings.d'), { recursive: true });
    await writeFile(join(dir, name), JSON.stringify(value));
  };
  const resolve = (env: Record<string, string>, cwd: string | null, flagEnv?: unknown) => effectiveBaseUrl({ env, cwd, flagEnv, platform: 'linux', systemRoot: system });

  it('takes the project settings over the user settings that name the relay', async () => {
    const home = join(root, 'home');
    const project = join(root, 'project');
    await settings(home, 'settings.json', { env: { ANTHROPIC_BASE_URL: RELAY_URL } });
    await settings(project, 'settings.json', { env: { ANTHROPIC_BASE_URL: OTHER } });
    expect(await resolve({ HOME: home }, project)).toMatchObject({ kind: 'resolved', baseUrl: OTHER });
    expect(await resolve({ HOME: home }, null)).toMatchObject({ kind: 'resolved', baseUrl: RELAY_URL }); // no project: the user's
  });

  it('takes the project settings naming the relay over the user settings that name another host', async () => {
    const home = join(root, 'home');
    const project = join(root, 'project');
    await settings(home, 'settings.json', { env: { ANTHROPIC_BASE_URL: OTHER } });
    await settings(project, 'settings.json', { env: { ANTHROPIC_BASE_URL: RELAY_URL } });
    expect(await resolve({ HOME: home, ANTHROPIC_BASE_URL: 'https://shell.example.invalid' }, project)).toMatchObject({ kind: 'resolved', baseUrl: RELAY_URL });
    await settings(project, 'settings.local.json', { env: { ANTHROPIC_BASE_URL: OTHER } }); // local over project
    expect(await resolve({ HOME: home }, project)).toMatchObject({ kind: 'resolved', baseUrl: OTHER });
    expect(await resolve({ HOME: home }, project, { ANTHROPIC_BASE_URL: RELAY_URL })).toMatchObject({ kind: 'resolved', baseUrl: RELAY_URL }); // flag over local
  });

  it('reads no user, project or local settings under CLAUDE_CODE_RESTRICTED: the spawn environment, the global config and the flag settings', async () => {
    const home = join(root, 'home');
    const project = join(root, 'project');
    await settings(home, 'settings.json', { env: { ANTHROPIC_BASE_URL: OTHER } });
    await settings(project, 'settings.local.json', { env: { ANTHROPIC_BASE_URL: OTHER } });
    const env = { HOME: home, CLAUDE_CODE_RESTRICTED: '1', ANTHROPIC_BASE_URL: RELAY_URL };
    expect(await resolve(env, project)).toMatchObject({ kind: 'resolved', baseUrl: RELAY_URL });
    await writeFile(join(home, '.claude.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: OTHER } }));
    expect(await resolve(env, project)).toMatchObject({ kind: 'resolved', baseUrl: OTHER }); // the global config still applies
    expect(await resolve(env, project, { ANTHROPIC_BASE_URL: RELAY_URL })).toMatchObject({ kind: 'resolved', baseUrl: RELAY_URL });
  });

  it('resolves without a managed file, and takes a managed value over every other source, fragments in name order', async () => {
    const home = join(root, 'home');
    await settings(home, 'settings.json', { env: { ANTHROPIC_BASE_URL: OTHER } });
    expect(await resolve({ HOME: home }, null)).toMatchObject({ kind: 'resolved', baseUrl: OTHER }); // the directory itself is missing
    await managed('managed-settings.json', { env: { ANTHROPIC_BASE_URL: RELAY_URL } });
    expect(await resolve({ HOME: home }, null, { ANTHROPIC_BASE_URL: OTHER })).toMatchObject({ kind: 'resolved', baseUrl: RELAY_URL });
    await managed('managed-settings.d/20-b.json', { env: { ANTHROPIC_BASE_URL: 'https://b.example.invalid' } });
    await managed('managed-settings.d/10-a.json', { env: { ANTHROPIC_BASE_URL: 'https://a.example.invalid' } });
    expect(await resolve({ HOME: home }, null)).toMatchObject({ kind: 'resolved', baseUrl: 'https://b.example.invalid' });
  });

  it('reads no base URL as none, and an empty value as none (the direct route blanks it so)', async () => {
    expect(await resolve({ HOME: join(root, 'nobody') }, join(root, 'missing'))).toMatchObject({ kind: 'resolved', baseUrl: null });
    const home = join(root, 'home');
    await settings(home, 'settings.json', { env: { ANTHROPIC_BASE_URL: '' } });
    expect(await resolve({ HOME: home, ANTHROPIC_BASE_URL: OTHER }, null)).toMatchObject({ kind: 'resolved', baseUrl: null });
  });

  it('is uncertain when a settings file that exists cannot be read as settings', async () => {
    const home = join(root, 'home');
    const project = join(root, 'project');
    await settings(home, 'settings.json', { env: { ANTHROPIC_BASE_URL: RELAY_URL } });
    await settings(project, 'settings.json', '{ not json');
    expect(await resolve({ HOME: home }, project)).toEqual({ kind: 'uncertain', why: expect.stringContaining(join(project, '.claude', 'settings.json')) });
    expect(await resolve({ HOME: home }, null)).toMatchObject({ kind: 'resolved', baseUrl: RELAY_URL }); // that file is not this launch's
  });

  // P5 O7 M9 fix round (item 5): the legacy direct route deletes every gateway key and blanks two in settings, so what
  // the machine sets of them is told beside the base URL; an empty value is none
  it('names the gateway keys the machine sets, through the same layering', async () => {
    const home = join(root, 'home');
    const project = join(root, 'project');
    expect(await resolve({ HOME: home }, project)).toEqual({ kind: 'resolved', baseUrl: null, gatewayKeys: [], gatewayFingerprint: FINGERPRINT });
    await settings(home, 'settings.json', { env: { ANTHROPIC_AUTH_TOKEN: 'machine-token' } });
    expect(await resolve({ HOME: home, ENABLE_TOOL_SEARCH: 'true' }, project)).toEqual({ kind: 'resolved', baseUrl: null, gatewayKeys: ['ANTHROPIC_AUTH_TOKEN', 'ENABLE_TOOL_SEARCH'], gatewayFingerprint: FINGERPRINT });
    await settings(project, 'settings.json', { env: { ANTHROPIC_AUTH_TOKEN: '' } });
    expect(await resolve({ HOME: home }, project)).toEqual({ kind: 'resolved', baseUrl: null, gatewayKeys: [], gatewayFingerprint: FINGERPRINT });
  });

  // Ticket 851, M3's review (finding 3): what the gateway keys are set to decides the launch as much as which are set, so
  // a digest of their effective values is told beside their names (a prestart's key carries it); never the values
  it('digests the gateway keys’ effective values: a rotated value at the same names gives another digest, with no value in clear', async () => {
    const home = join(root, 'home');
    const project = join(root, 'project');
    await settings(home, 'settings.json', { env: { ANTHROPIC_BASE_URL: OTHER, ANTHROPIC_AUTH_TOKEN: 'first-made-up-value' } });
    const first = await resolve({ HOME: home }, project);
    await settings(home, 'settings.json', { env: { ANTHROPIC_BASE_URL: OTHER, ANTHROPIC_AUTH_TOKEN: 'second-made-up-value' } });
    const second = await resolve({ HOME: home }, project);
    expect(first).toMatchObject({ kind: 'resolved', baseUrl: OTHER, gatewayKeys: ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN'] });
    expect(second).toMatchObject({ kind: 'resolved', baseUrl: OTHER, gatewayKeys: ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN'] });
    const digest = (r: typeof first) => (r.kind === 'resolved' ? r.gatewayFingerprint : null);
    expect(digest(first)).not.toBe(digest(second));
    expect(digest(first)).not.toContain('first-made-up-value');
    expect(await resolve({ HOME: home }, project)).toEqual(second); // the same values, the same digest
  });

  // P5 O7 M9 (the architect's fail-closed rule): a source the resolver does not model could set a gateway key unseen, so
  // its presence makes the resolution uncertain (an older host then refuses route-unsupported rather than taking legacy
  // direct); existence checks only, nothing executed and no new format parsed
  describe('fails closed on a settings source it does not model', () => {
    const home = () => join(root, 'home');
    const at = (env: Record<string, string> = {}, cwd: string | null = null) => effectiveBaseUrl({ env: { HOME: home(), ...env }, cwd, platform: 'linux', systemRoot: system });

    it('the server-delivered settings file (remote-settings.json in the config directory)', async () => {
      await settings(home(), 'settings.json', {});
      expect(await at()).toMatchObject({ kind: 'resolved' });
      await settings(home(), 'remote-settings.json', {});
      expect(await at()).toMatchObject({ kind: 'uncertain' });
    });

    it('a policy helper named in a settings file it reads (policyHelper, policyHelpers)', async () => {
      const project = join(root, 'project');
      await settings(project, 'settings.json', { policyHelper: '/opt/helpers/policy' });
      expect(await at({}, project)).toMatchObject({ kind: 'uncertain' });
      await settings(project, 'settings.json', {});
      expect(await at({}, project)).toMatchObject({ kind: 'resolved' });
      await managed('managed-settings.json', { policyHelpers: ['/opt/helpers/policy'] });
      expect(await at({}, project)).toMatchObject({ kind: 'uncertain' });
    });

    it('the cowork plugins switch (CLAUDE_CODE_USE_COWORK_PLUGINS), in the environment or a settings env', async () => {
      expect(await at({ CLAUDE_CODE_USE_COWORK_PLUGINS: '1' })).toMatchObject({ kind: 'uncertain' });
      await settings(home(), 'settings.json', { env: { CLAUDE_CODE_USE_COWORK_PLUGINS: 'true' } });
      expect(await at()).toMatchObject({ kind: 'uncertain' });
      await settings(home(), 'settings.json', { env: { CLAUDE_CODE_USE_COWORK_PLUGINS: '0' } });
      expect(await at()).toMatchObject({ kind: 'resolved' });
    });

    it('a gateway key in the global config file the engine does not select, where both exist', async () => {
      await mkdir(join(home(), '.claude'), { recursive: true });
      await writeFile(join(home(), '.claude', '.config.json'), JSON.stringify({ env: {} })); // the legacy file, selected
      await writeFile(join(home(), '.claude.json'), JSON.stringify({ env: { MAX_THINKING_TOKENS: '8000' } }));
      expect(await at()).toEqual({ kind: 'resolved', baseUrl: null, gatewayKeys: [], gatewayFingerprint: FINGERPRINT });
      await writeFile(join(home(), '.claude.json'), JSON.stringify({ env: { ANTHROPIC_AUTH_TOKEN: 'modern-token' } }));
      expect(await at()).toMatchObject({ kind: 'uncertain' });
    });
  });

  // P5 O7 M9 reviewer-high fix wave: the global config is the file the engine reads (config-dir.ts configFilePath):
  // the custom-OAuth one under CLAUDE_CODE_CUSTOM_OAUTH_URL, unless the legacy `.config.json` exists
  it('reads the global config the engine selects, the custom-OAuth one included', async () => {
    const home = join(root, 'home');
    await mkdir(join(home, '.claude'), { recursive: true });
    await writeFile(join(home, '.claude-custom-oauth.json'), JSON.stringify({ env: { ANTHROPIC_AUTH_TOKEN: 'oauth-token' } }));
    await writeFile(join(home, '.claude.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: OTHER } }));
    const at = (env: Record<string, string>) => effectiveBaseUrl({ env: { HOME: home, ...env }, cwd: null, platform: 'linux', systemRoot: system });
    expect(await at({})).toEqual({ kind: 'resolved', baseUrl: OTHER, gatewayKeys: ['ANTHROPIC_BASE_URL'], gatewayFingerprint: FINGERPRINT });
    expect(await at({ CLAUDE_CODE_CUSTOM_OAUTH_URL: 'https://oauth.example.invalid' })).toEqual({ kind: 'resolved', baseUrl: null, gatewayKeys: ['ANTHROPIC_AUTH_TOKEN'], gatewayFingerprint: FINGERPRINT });
    await writeFile(join(home, '.claude', '.config.json'), JSON.stringify({ env: { ENABLE_TOOL_SEARCH: 'true' } }));
    // the legacy file is selected, and the custom-OAuth one beside it sets a gateway key: not known which counts
    expect(await at({ CLAUDE_CODE_CUSTOM_OAUTH_URL: 'https://oauth.example.invalid' })).toMatchObject({ kind: 'uncertain' });
    await writeFile(join(home, '.claude-custom-oauth.json'), JSON.stringify({ env: {} })); // none there: the legacy file's alone
    expect(await at({ CLAUDE_CODE_CUSTOM_OAUTH_URL: 'https://oauth.example.invalid' })).toEqual({ kind: 'resolved', baseUrl: null, gatewayKeys: ['ENABLE_TOOL_SEARCH'], gatewayFingerprint: FINGERPRINT });
  });

  // P5 O7 M9 fix round (item 2): a launch in a worktree not yet created reads what its branch tracks: the caller hands
  // the tracked `settings.json` and `settings.local.json` texts (null: not tracked) in place of the main checkout's,
  // and the worktree's local file sits beneath the store it reads at the main checkout, where that store moves there
  it('reads the branch’s tracked settings texts in place of the main checkout’s files, beneath its local store', async () => {
    const home = join(root, 'home');
    const repo = join(root, 'repo');
    const url = (value: string) => JSON.stringify({ env: { ANTHROPIC_BASE_URL: value } });
    await settings(home, 'settings.json', { env: { ANTHROPIC_BASE_URL: OTHER } });
    await settings(repo, 'settings.json', { env: { ANTHROPIC_BASE_URL: OTHER } }); // the checkout's working tree, not the branch's
    const at = (project: { settings: string | null; local: string | null }) => effectiveBaseUrl({ env: { HOME: home }, cwd: repo, project, platform: 'linux', systemRoot: system });
    expect(await at({ settings: url(RELAY_URL), local: null })).toMatchObject({ kind: 'resolved', baseUrl: RELAY_URL });
    expect(await at({ settings: null, local: null })).toMatchObject({ kind: 'resolved', baseUrl: OTHER });
    expect(await at({ settings: '{ not json', local: null })).toMatchObject({ kind: 'uncertain' });
    expect(await at({ settings: url(RELAY_URL), local: url(OTHER) })).toMatchObject({ kind: 'resolved', baseUrl: OTHER }); // the branch's local over its project file
    expect(await at({ settings: null, local: '[]' })).toMatchObject({ kind: 'uncertain' });
    // the main checkout's own local file is the worktree's store only once the store moves there (a repository root this
    // user owns), and then it is over the branch's local file
    await settings(repo, 'settings.local.json', { env: { ANTHROPIC_BASE_URL: RELAY_URL } });
    expect(await at({ settings: null, local: url(OTHER) })).toMatchObject({ kind: 'resolved', baseUrl: OTHER }); // no .git: no store
    await mkdir(join(repo, '.git'));
    expect(await at({ settings: null, local: url(OTHER) })).toMatchObject({ kind: 'resolved', baseUrl: RELAY_URL });
  });
});
