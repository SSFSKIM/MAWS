// `ssh.*`'s handlers (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M5, §10, Interfaces 6
// and 7; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HandlerContext } from '@shared/ipc/client';
import type { CommandName } from '@shared/ipc/schema';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { SshAddStatus } from '@shared/ipc/schema/ssh';
import { clientOf } from '../ipc/clients';
import { CommandFailure } from '../ipc/router';
import type { EnrollHead } from '../org/enroll-port';
import { openLinks, type LinkRecord } from './links';
import { registerSshAddHandlers } from './register';
import { TargetRefused, type SshAddRun } from './run';

const REF = 'AAAAAAAAAAAAAAAAAAAAAA';
const OTHER = 'BBBBBBBBBBBBBBBBBBBBBB';
const APP = { sha: 'a'.repeat(40), commit: 'aaaaaaa' };
const LINK: LinkRecord = { ref: REF, host: { alias: 'build-box' }, platform: 'linux', arch: 'x64', mawsd: { sha: 'c'.repeat(40), stands: 'older', against: APP.sha } };

type Handler = (input: unknown, context: HandlerContext) => unknown;
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function world(options: { run?: SshAddRun | null; listed?: string[] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'maws-ssh-register-'));
  dirs.push(dir);
  const logs: string[] = [];
  const links = openLinks({ file: join(dir, 'ssh-machines.json'), log: (line) => void logs.push(line) });
  const handlers = new Map<CommandName, Handler>();
  const emit = vi.fn();
  let listed = new Set(options.listed ?? [REF]);
  let held = true;
  let head: EnrollHead | null = {
    version: 3,
    org: 'org-a',
    hub: 'https://hub.example.test',
    lists: (ref) => (listed.has(ref) ? { name: ref === REF ? 'build-box' : 'gpu-1', keyId: 'k' } : null),
    certified: () => false,
    boundName: () => null,
    held: () => held,
  };
  const headListeners = new Set<() => void>();
  let machines: MachineState[] = [];
  const machineListeners = new Set<(machines: MachineState[]) => void>();
  const runListeners = new Set<(status: SshAddStatus) => void>();
  const run =
    options.run === undefined
      ? ({
          start: vi.fn(async () => ({ ok: true, run: 1 })),
          status: () => null,
          checkName: vi.fn(async () => ({ ok: true })),
          install: vi.fn(async () => ({ ok: true })),
          answer: vi.fn(),
          approve: vi.fn(),
          cancel: vi.fn(async () => {}),
          onChanged: (listener: (status: SshAddStatus) => void) => (runListeners.add(listener), () => void runListeners.delete(listener)),
          close: async () => {},
        } as unknown as SshAddRun)
      : options.run;
  const registered = registerSshAddHandlers({
    register: (name, handler) => void handlers.set(name, handler as Handler),
    emit,
    run,
    links,
    hosts: () => ({ hosts: [{ alias: 'build-box', literal: { user: null, hostname: 'build-box.example.com', port: null } }, { alias: 'gpu-1', literal: { user: 'dev', hostname: null, port: 2222 } }], problem: null }),
    head: async () => head,
    onHeadChanged: (listener) => (headListeners.add(listener), () => void headListeners.delete(listener)),
    machines: () => machines,
    onMachines: (listener) => (machineListeners.add(listener), () => void machineListeners.delete(listener)),
    app: APP,
    log: (line) => void logs.push(line),
  });
  const client = clientOf(Object.assign(new EventEmitter(), { id: 7, isDestroyed: () => false }) as never);
  const invoke = (name: CommandName, input?: unknown) => handlers.get(name)!(input, { client });
  return {
    handlers,
    emit,
    links,
    logs,
    run,
    registered,
    invoke,
    client,
    setListed: (refs: string[]) => void (listed = new Set(refs)),
    /** The head read is one an adoption has replaced since (its key ids hashed meanwhile). */
    setHeld: (still: boolean) => void (held = still),
    signOut: () => void (head = null),
    headMoved: () => headListeners.forEach((l) => l()),
    setMachines: (next: MachineState[]) => {
      machines = next;
      machineListeners.forEach((l) => l(next));
    },
    runChanged: (status: SshAddStatus) => runListeners.forEach((l) => l(status)),
  };
}

const up = (build: string): MachineState => ({ ref: REF as never, name: 'build-box', local: false, state: 'up', since: '2026-12-01T00:00:00.000Z', generation: 1, build });
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('ssh.hosts and ssh.links (§10)', () => {
  it('names the machine a host was added as, while the org lists it, and offers Update mawsd by §10', async () => {
    const w = world();
    w.links.record(LINK);
    expect(await w.invoke('ssh.hosts')).toEqual({
      hosts: [
        { alias: 'build-box', literal: { user: null, hostname: 'build-box.example.com', port: null }, machine: { ref: REF, name: 'build-box', update: false } },
        { alias: 'gpu-1', literal: { user: 'dev', hostname: null, port: 2222 }, machine: null },
      ],
      problem: null,
    });
    w.setMachines([up('0.1.0+ccccccc')]);
    expect(await w.invoke('ssh.links')).toEqual({ links: [{ ref: REF, host: 'build-box', update: true }] });
    w.setMachines([up(`0.1.0+${APP.commit}`)]);
    expect(await w.invoke('ssh.links')).toEqual({ links: [{ ref: REF, host: 'build-box', update: false }] });
  });

  it('drops a link once the org no longer lists its ref; signed out, it keeps it and names no machine', async () => {
    const w = world();
    w.links.record(LINK);
    w.signOut();
    expect(await w.invoke('ssh.links')).toEqual({ links: [{ ref: REF, host: 'build-box', update: false }] });
    expect((await w.invoke('ssh.hosts')) as { hosts: Array<{ machine: unknown }> }).toMatchObject({ hosts: [{ machine: null }, { machine: null }] });
    const v = world({ listed: [OTHER] });
    v.links.record(LINK);
    expect(await v.invoke('ssh.links')).toEqual({ links: [] });
    expect(v.links.read(null)).toEqual([]);
  });

  it('drops nothing against a head an adoption replaced while it was read: a link recorded meanwhile stays', async () => {
    const w = world({ listed: [OTHER] });
    w.links.record(LINK);
    w.setHeld(false); // the head read does not list REF; the head held now does, and REF's link was recorded under it
    expect(await w.invoke('ssh.links')).toEqual({ links: [] });
    expect(w.links.read(null)).toEqual([LINK]);
    w.setHeld(true);
    w.setListed([REF]);
    expect(await w.invoke('ssh.links')).toEqual({ links: [{ ref: REF, host: 'build-box', update: false }] });
  });

  it('emits ssh.links.changed when a link, the head or a machine moves what it says, and only then', async () => {
    const w = world();
    const linksEvents = () => w.emit.mock.calls.filter(([name]) => name === 'ssh.links.changed').map(([, payload]) => payload);
    w.links.record(LINK);
    await settle();
    expect(linksEvents()).toEqual([{ links: [{ ref: REF, host: 'build-box', update: false }] }]);
    w.setMachines([up('0.1.0+ccccccc')]);
    await settle();
    w.setMachines([up('0.1.0+ccccccc')]); // nothing it says moved
    w.headMoved();
    await settle();
    expect(linksEvents()).toEqual([{ links: [{ ref: REF, host: 'build-box', update: false }] }, { links: [{ ref: REF, host: 'build-box', update: true }] }]);
    w.setListed([]);
    w.headMoved();
    await settle();
    expect(linksEvents().at(-1)).toEqual({ links: [] });
  });
});

describe('ssh.add.*', () => {
  it('passes each command to the run with the asking window, and the run’s every change goes out as ssh.add.changed', async () => {
    const w = world();
    expect(await w.invoke('ssh.add.start', { target: { alias: 'build-box' }, purpose: 'add' })).toEqual({ ok: true, run: 1 });
    expect(w.run!.start).toHaveBeenCalledWith({ target: { alias: 'build-box' }, purpose: 'add' }, w.client.id);
    await w.invoke('ssh.add.answer', { run: 1, prompt: 2, answer: 'hunter2' });
    expect(w.run!.answer).toHaveBeenCalledWith({ run: 1, prompt: 2, answer: 'hunter2' });
    await w.invoke('ssh.add.install', { run: 1, name: 'build-box' });
    await w.invoke('ssh.add.approve', { run: 1 });
    await w.invoke('ssh.add.cancel', { run: 1 });
    expect([w.run!.install, w.run!.approve, w.run!.cancel].map((f) => (f as ReturnType<typeof vi.fn>).mock.calls.length)).toEqual([1, 1, 1]);
    w.runChanged(null);
    expect(w.emit).toHaveBeenCalledWith('ssh.add.changed', null);
    expect(w.logs.join('\n')).not.toContain('hunter2');
  });

  it('answers a target that is not one invalid_input', async () => {
    const w = world();
    (w.run!.start as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new TargetRefused('"-oProxyCommand=x" is not a host'));
    const refused = await Promise.resolve(w.invoke('ssh.add.start', { target: { alias: '-oProxyCommand=x' }, purpose: 'add' })).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(CommandFailure);
    expect((refused as CommandFailure).error).toMatchObject({ code: 'invalid_input' });
  });

  it('with no org session (MAWS_DEV_ORG), refuses every start and every run command', async () => {
    const w = world({ run: null });
    expect(await w.invoke('ssh.add.start', { target: { alias: 'build-box' }, purpose: 'add' })).toMatchObject({ ok: false, reason: 'busy' });
    expect(await w.invoke('ssh.add.status')).toBeNull();
    expect(await w.invoke('ssh.add.checkName', { run: 1, name: 'x' })).toMatchObject({ ok: false, reason: 'busy' });
  });
});
