// A login shell too slow for the daemon's start, which then names another sminos home, engine folder or switch than was
// opened: the daemon starts over by itself rather than serve the wrong ones for as long as it runs.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MawsdScene, until } from '../../test/support/mawsd-scene';
import { EXIT_RESTART } from './daemon';

const shell = vi.hoisted(() => ({ moved: null as (() => void) | null }));
vi.mock('@shared/host/shell-env', async (importOriginal) => {
  const { knownShell } = await import('../../test/support/known-shell');
  return { ...(await importOriginal<object>()), shellEnvironment: () => ({ ...knownShell({}), onMoved: (listener: () => void) => void (shell.moved = listener) }) };
});

let scene: MawsdScene;
beforeEach(() => void (scene = new MawsdScene('maws-daemon-shell-')));
afterEach(() => scene.dispose());

it('starts over once the login shell names others than it opened', { timeout: 20_000 }, async () => {
  await scene.start({ kind: 'unit' });
  expect(scene.exits).toEqual([]);
  shell.moved!();
  await until(() => scene.exits.length > 0, 5_000, 'the exit');
  expect(scene.exits).toEqual([EXIT_RESTART]);
});
