import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { effectiveWindowOf } from '@shared/sessions/models';
import { withEffectiveWindows } from './context-window';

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

it('gives a model asked for with the 1M context the configured window, and says nothing of one whose own window is not known', async () => {
  await settings(home, { autoCompactWindow: 550_000, env: { ...MAPPED, CLAUDE_CODE_MAX_CONTEXT_TOKENS: '500000' } });
  expect(await windows()).toEqual({ default: 550_000, opus: 550_000, sonnet: 550_000, haiku: null, 'claude/vendor/long[1m]': 550_000, 'claude/plain': null });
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

it('gives the model’s own window with auto-compact off, and nothing where the 1M context or compaction is turned off', async () => {
  await settings(home, { autoCompactWindow: 550_000, autoCompactEnabled: false });
  expect(await windows()).toMatchObject({ sonnet: 1_000_000, haiku: null });
  await settings(home, { autoCompactWindow: 550_000 });
  expect((await windows({ CLAUDE_CODE_DISABLE_1M_CONTEXT: '1' })).sonnet).toBeNull();
  expect((await windows({ DISABLE_COMPACT: '1' })).sonnet).toBeNull();
  expect((await windows({ CLAUDE_CODE_DISABLE_1M_CONTEXT: '0' })).sonnet).toBe(550_000);
});
