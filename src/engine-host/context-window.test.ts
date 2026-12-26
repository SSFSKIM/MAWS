import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { effectiveWindowOf } from '@shared/sessions/models';
import { contextWindowOf, withEffectiveWindows } from './context-window';
import { catalogueKey, effectiveBaseUrl } from './models-cache';
import { managedSettingsDir } from './session-start-hooks';

let root: string;
let home: string;
let project: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'maws-window-'));
  home = join(root, 'home');
  project = join(root, 'project');
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const settings = async (dir: string, value: unknown, name = 'settings.json') => {
  await mkdir(join(dir, '.claude'), { recursive: true });
  await writeFile(join(dir, '.claude', name), JSON.stringify(value));
};
// the engine reports a mapped alias without its tag; a gateway row keeps the tag it was listed with
const MODELS = [
  { value: 'default', resolvedModel: 'claude-opus-5-6' },
  { value: 'opus', resolvedModel: 'claude-opus-5-6' },
  { value: 'sonnet', resolvedModel: 'claude-sonnet-5-6[1m]' },
  { value: 'haiku', resolvedModel: 'claude-haiku-5-5' },
  { value: 'claude/vendor/long[1m]', resolvedModel: 'claude/vendor/long[1m]' },
  { value: 'claude/plain', resolvedModel: 'claude/plain' },
];
const MAPPED = { ANTHROPIC_DEFAULT_OPUS_MODEL: 'claude-opus-5-6[1m]' };
const windows = async (env: Record<string, string> = {}) =>
  Object.fromEntries((await withEffectiveWindows(MODELS, { env: { HOME: home, ...env }, cwd: project, systemRoot: root })).map((m) => [m.value, effectiveWindowOf(m)]));

it('gives a Claude model the configured window, asked for with the 1M context or not, and says nothing of a gateway’s whose own window is not known', async () => {
  await settings(home, { autoCompactWindow: 550_000, env: { ...MAPPED, CLAUDE_CODE_MAX_CONTEXT_TOKENS: '500000' } });
  expect(await windows()).toEqual({ default: 550_000, opus: 550_000, sonnet: 550_000, haiku: 550_000, 'claude/vendor/long[1m]': 550_000, 'claude/plain': null });
});

it('says nothing where no window is configured: the engine then chooses its own', async () => {
  expect(new Set(Object.values(await windows(MAPPED)))).toEqual(new Set([null]));
  await settings(home, { autoCompactWindow: 'auto' });
  expect(new Set(Object.values(await windows(MAPPED)))).toEqual(new Set([null]));
});

it('takes a model’s own window over the general one, and a higher source’s general one over both', async () => {
  await settings(home, { autoCompactWindow: 550_000, modelSettings: { 'claude-opus-5-6': { autoCompactWindow: 300_000 }, 'claude/vendor/long': { autoCompactWindow: 249_000 } }, env: MAPPED });
  expect(await windows()).toMatchObject({ opus: 300_000, sonnet: 550_000, 'claude/vendor/long[1m]': 249_000 });
  await settings(project, { modelSettings: { 'claude-sonnet-5-6[1m]': { autoCompactWindow: 400_000 } } });
  expect(await windows()).toMatchObject({ opus: 300_000, sonnet: 400_000 });
  await settings(project, { autoCompactWindow: 700_000 }, 'settings.local.json');
  expect(await windows()).toMatchObject({ opus: 700_000, sonnet: 700_000, 'claude/vendor/long[1m]': 700_000 });
});

it('takes the environment’s window over every setting, as the engine reads it, and never more than the model holds', async () => {
  await settings(home, { autoCompactWindow: 550_000 });
  for (const [text, tokens] of [['200000', 200_000], ['250k', 250_000], ['300', 300_000], ['5000', 100_000], ['2m', 1_000_000], ['lots', 550_000]] as const) {
    expect((await windows({ CLAUDE_CODE_AUTO_COMPACT_WINDOW: text })).sonnet, text).toBe(tokens);
  }
});

it('gives the model’s own window with auto-compact off, and 200,000 where the 1M context is turned off', async () => {
  await settings(home, { autoCompactWindow: 550_000, autoCompactEnabled: false });
  expect(await windows()).toMatchObject({ sonnet: 1_000_000, haiku: 1_000_000, 'claude/plain': null });
  await settings(home, { autoCompactWindow: 550_000 });
  expect(await windows({ CLAUDE_CODE_DISABLE_1M_CONTEXT: '1' })).toMatchObject({ sonnet: 200_000, 'claude/vendor/long[1m]': null });
  expect((await windows({ DISABLE_COMPACT: '1' })).sonnet).toBe(1_000_000);
  expect((await windows({ CLAUDE_CODE_DISABLE_1M_CONTEXT: '0' })).sonnet).toBe(550_000);
});

// what the installed engine answers for the same settings (spikes/protocol-probe/findings-context-window.txt)
it('says where a session’s context ends and compacts, as the engine answers it', async () => {
  await settings(home, { autoCompactWindow: 550_000 });
  const of = (model: string, env: Record<string, string> = {}) => contextWindowOf(model, { env: { HOME: home, ...env }, cwd: project, systemRoot: root });
  expect(await of('claude-opus-5-6')).toEqual({ maxTokens: 550_000, autoCompactThreshold: 517_000 });
  expect(await of('claude-opus-5-6', { CLAUDE_CODE_MAX_OUTPUT_TOKENS: '8000' })).toEqual({ maxTokens: 550_000, autoCompactThreshold: 529_000 });
  expect(await of('claude-opus-5-6', { DISABLE_AUTO_COMPACT: '1' })).toEqual({ maxTokens: 1_000_000, autoCompactThreshold: null });
  for (const short of ['claude-opus-4-6', 'claude-opus-4-5-20251101', 'claude-sonnet-4-20250514', 'claude-haiku-4-5-20251001', 'claude-3-7-sonnet-20250219']) {
    expect(await of(short), short).toEqual({ maxTokens: 200_000, autoCompactThreshold: 167_000 });
  }
  expect((await of('claude-sonnet-4-6[1m]'))?.maxTokens).toBe(550_000);
  expect(await of('claude-sonnet-4-6', { ANTHROPIC_DEFAULT_SONNET_MODEL: 'claude-sonnet-4-6[1m]' })).toBeNull(); // either
  expect((await of('claude-opus-9'))?.maxTokens).toBe(550_000);
  expect(await of('claude-opus-9', { CLAUDE_CODE_MAX_CONTEXT_TOKENS: '300000' })).toBeNull();
});

it('takes the managed settings’ environment over the launch’s and every other source’s', async () => {
  await settings(home, { autoCompactWindow: 550_000, env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '400k' } });
  const managed = join(root, managedSettingsDir());
  await mkdir(managed, { recursive: true });
  await writeFile(join(managed, 'managed-settings.json'), JSON.stringify({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '250k' } }));
  expect((await windows({ CLAUDE_CODE_AUTO_COMPACT_WINDOW: '300k' })).sonnet).toBe(250_000);
});

it('parses each settings file once for one answer, however many of its readers need it', async () => {
  await settings(home, { autoCompactWindow: 550_000 });
  await writeFile(join(home, '.claude.json'), JSON.stringify({ marker: 'the-global-config' }));
  const parse = vi.spyOn(JSON, 'parse');
  try {
    const sources = { env: { HOME: home }, cwd: project, systemRoot: root, files: new Map() };
    await effectiveBaseUrl(sources);
    await catalogueKey('2.1.357', 'direct', sources);
    expect((await withEffectiveWindows(MODELS, sources)).find((m) => m.value === 'sonnet')).toMatchObject({ effectiveWindow: 550_000 });
    expect(parse.mock.calls.filter(([text]) => text.includes('the-global-config'))).toHaveLength(1);
  } finally {
    parse.mockRestore();
  }
});
