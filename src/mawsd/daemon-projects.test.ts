// The project registry's M12 (Interfaces §K): `projects.registry` on a real daemon's machine.sock, on a daemon
// with no enrolled endpoint: the read of an unenrolled machine, named as machine.identity names it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hostname } from 'node:os';
import { machineName } from '@shared/machine/identity';
import { MawsdScene } from '../../test/support/mawsd-scene';

let scene: MawsdScene;
beforeEach(() => {
  scene = new MawsdScene('maws-pr-');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
  await scene.dispose();
  vi.restoreAllMocks();
});

describe('projects.registry on machine.sock', () => {
  it('answers an unenrolled machine with no projects, by the name machine.identity gives it', async () => {
    const daemon = await scene.start();
    const terminal = await scene.app('machine', { capabilities: [] });
    expect(await terminal.request('projects.registry')).toMatchObject({ ok: true, value: { enrolled: false, machine: { ref: daemon.ref, name: machineName({ MAWS_USER_DATA: scene.root }, hostname()) }, machines: [], contested: [], projects: [] } });
  });
});
