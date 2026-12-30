// RW11 H5: how this machine's parts stand for a press on its page, and the look whether a new chats' part could write.
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { HostFacts } from '@shared/host/host-supervisor';
import { OpLedger } from '@shared/host/op-ledger';
import { JOURNAL_MAX_BYTES } from '../engine-host/journal';
import { createMachineRenew, ROOM_BYTES, type MachineRenewDeps } from './machine-renew';

let dir: string;
beforeEach(() => void (dir = fs.mkdtempSync(join(tmpdir(), 'maws-renew-'))));
afterEach(() => {
  fs.chmodSync(dir, 0o700);
  fs.rmSync(dir, { recursive: true, force: true });
});
const DAY = new Date().toISOString();
const claim = { member: 'm', device: 'd', fingerprint: 'f', target: null, name: 'n' };
const ledgerOf = () => OpLedger.open(join(dir, 'supervisor'), 'ops.jsonl', { orphanAtOpen: true });
const file = () => join(dir, 'supervisor', 'ops.jsonl');

const none = { transport: 'detached', reason: null, refused: null, waitingLiveSessions: null, lastExit: null } as HostFacts;
function renew(fields: { host?: Partial<MachineRenewDeps['hosts']>; free?: () => number } = {}) {
  const hosts = { snapshot: () => ({ state: 'ready', pid: 7, restarts: 0, revision: 4 }), parked: () => false, facts: () => none, welcome: () => null, renewing: () => false, ...fields.host } as unknown as MachineRenewDeps['hosts'];
  return createMachineRenew({ profileDir: dir, ptyDir: join(dir, 'pty'), hosts, builds: { 'engine-host': () => 'now', 'pty-host': () => 'now' }, pages: () => [], settleMs: 60, ...(fields.free && { free: fields.free }) });
}

describe('room for the chats’ part that would come', () => {
  it('is there where its ledger takes a write and the disk has what a journal may grow to; the ledger holds what it held', () => {
    const before = ledgerOf();
    before.begin('op-1', DAY, claim, () => null);
    before.finish('op-1', { fine: true });
    const name = before.name;
    const whole = fs.readFileSync(file());
    expect([renew().room(), renew().room()]).toEqual([null, null]);
    expect(fs.readFileSync(file()).equals(whole)).toBe(true); // a look is no write to it
    expect(fs.readdirSync(join(dir, 'supervisor'))).toEqual(['ops.jsonl']);
    const after = ledgerOf();
    expect([after.closed, after.name, after.query('op-1', DAY, false)]).toMatchObject([null, name, { state: 'done', outcome: { fine: true } }]);
    expect(ROOM_BYTES).toBe(JOURNAL_MAX_BYTES);
  });

  it('makes no ledger where there is none', () => {
    expect(renew().room()).toBeNull();
    expect(fs.readdirSync(join(dir, 'supervisor'))).toEqual([]);
  });

  it('is not there on a disk with room for a small file and no more, counting the ledger, which is written whole again', () => {
    expect(renew({ free: () => ROOM_BYTES - 1 }).room()).toBe('no-room');
    expect(fs.existsSync(file())).toBe(false); // nothing is tried on it
    ledgerOf().begin('op-1', DAY, claim, () => null);
    expect(renew({ free: () => ROOM_BYTES }).room()).toBe('no-room');
    expect(renew({ free: () => ROOM_BYTES + fs.statSync(file()).size }).room()).toBeNull();
  });

  it('is not said to be the disk’s where the ledger can’t be written for another reason', () => {
    fs.mkdirSync(join(dir, 'supervisor'));
    fs.symlinkSync(join(dir, 'elsewhere'), file());
    expect(renew().room()).toBe('no-write');
    expect(fs.existsSync(join(dir, 'elsewhere'))).toBe(false);
    fs.unlinkSync(file());
    fs.chmodSync(join(dir, 'supervisor'), 0o500);
    expect(renew().room()).toBe('no-write');
    fs.chmodSync(join(dir, 'supervisor'), 0o700);
    ledgerOf().begin('op-1', DAY, claim, () => null);
    fs.chmodSync(join(dir, 'supervisor'), 0o500); // it takes an append, and can't be written anew beside itself
    expect(renew().room()).toBe('no-write');
    fs.chmodSync(join(dir, 'supervisor'), 0o700);
    for (const mode of [0o400, 0o644]) { // no append; open to others, which its opening refuses
      fs.chmodSync(file(), mode);
      expect(renew().room(), mode.toString(8)).toBe('no-write');
    }
    fs.chmodSync(file(), 0o600);
    expect(renew().room()).toBeNull();
    expect(renew({ free: () => { throw new Error('no statfs here'); } }).room()).toBe('no-write');
  });
});

describe('how a part stands', () => {
  const welcome = (build: string, capabilities: string[] = ['host.holder']) => ({ pid: 7, startedAt: 'T', liveSessions: 0, rows: 0, peer: { major: 3, minor: 0, build, capabilities } });
  const crashed = (reason: HostFacts['reason'], revision = 4) => ({ snapshot: () => ({ state: 'crashed' as const, pid: 7, restarts: 3, revision }), facts: () => ({ ...none, reason }) });
  const stands = (host: Partial<MachineRenewDeps['hosts']>, part: 'chats' | 'terminals' = 'chats') => renew({ host }).stands(part);

  it('names the process that runs, its build and whether it can hand over', () => {
    expect(stands({ welcome: () => welcome('now') })).toEqual({ is: 'runs', id: '7@T', otherBuild: false, handsOver: true });
    expect(stands({ welcome: () => welcome('before', []) }, 'terminals')).toEqual({ is: 'runs', id: '7@T', otherBuild: true, handsOver: false });
    expect(stands({ parked: () => true, welcome: () => welcome('now') })).toEqual({ is: 'rests' });
    expect(stands({ snapshot: () => ({ state: 'restarting', pid: null, restarts: 0, revision: 1 }) })).toEqual({ is: 'moves' });
  });

  it('a stop is another one each time; a place that is held is no stop', () => {
    const [first, second] = [stands(crashed(null)), stands(crashed(null, 9))];
    expect([first, second]).toMatchObject([{ is: 'stopped' }, { is: 'stopped' }]);
    expect(first).not.toEqual(second);
    expect(stands(crashed('held_lock'))).toEqual({ is: 'held' });
  });

  it('a service that refuses this build is the same one whatever it says lives in it, and another once another process is there', () => {
    fs.mkdirSync(join(dir, 'pty'));
    const lock = (pid: number) => fs.writeFileSync(join(dir, 'pty', 'host.lock'), JSON.stringify({ pid, procStart: `at-${pid}`, protocol: 3, buildId: 'b', socketPath: 's', startedAt: 'T' }));
    lock(41);
    const first = stands(crashed('incompatible', 4), 'terminals');
    expect(stands(crashed('incompatible', 5), 'terminals')).toEqual(first); // its count of shells moved, which is nobody's to know
    lock(42);
    expect(stands(crashed('incompatible', 5), 'terminals')).not.toEqual(first);
    expect(stands(crashed('incompatible'))).toEqual({ is: 'held' }); // no lock to name it by, so it is nothing to press
  });

  it('only what was seen is asked to go: the process that refused, handed on as its lock names it', async () => {
    fs.mkdirSync(join(dir, 'pty'));
    const lock = (pid: number) => fs.writeFileSync(join(dir, 'pty', 'host.lock'), JSON.stringify({ pid, procStart: `at-${pid}`, protocol: 3, buildId: 'b', socketPath: 's', startedAt: 'T' }));
    const asked: unknown[] = [];
    const service = renew({ host: { ...crashed('incompatible'), renew: (async (...args: unknown[]) => (asked.push(args[2]), 'taken')) as never } });
    lock(41);
    const seen = service.stands('terminals') as { id: string };
    lock(42);
    await expect(service.endTerminals(seen.id, async () => () => true)).resolves.toBe('changed');
    lock(41);
    await expect(service.endTerminals(seen.id, async () => () => true)).resolves.toBe('taken');
    expect(asked).toEqual([{ pid: 41, procStart: 'at-41' }]);
  });
});

it('a list asks a terminals’ part that runs, and wakes none that rests or went meanwhile', async () => {
  const asked: string[] = [];
  let runs = true;
  const info = { ptyId: 'p1', label: 'l', pid: 1, cwd: '/w', shell: 'sh', cols: 80, rows: 24, spawnedAt: DAY, paused: false, exit: null, offset: 0 };
  const dispatch = async (_: string, name: string) => {
    asked.push(name);
    if (name === 'pty.all') return { ok: false, error: { code: 'unknown_command', message: '' } };
    return { ok: true, value: { ptys: [{ ...info, appSessionId: 'app-1', alive: true }, { ...info, ptyId: 'p2', appSessionId: null, chat: 'c', alive: false }] } };
  };
  const host = { dispatch, parked: () => !runs } as never;
  await expect(renew({ host }).terminals()).resolves.toEqual([{ ptyId: 'p1', appSessionId: 'app-1', chat: null, cwd: '/w' }]);
  expect(asked).toEqual(['pty.all', 'pty.list']);
  runs = false;
  await expect(renew({ host }).terminals()).resolves.toEqual([]);
  runs = true;
  const goes = { dispatch: async (_: string, name: string) => ((runs = false), dispatch(_, name)), parked: () => !runs } as never;
  await expect(renew({ host: goes }).terminals()).resolves.toBeNull();
  expect(asked).toEqual(['pty.all', 'pty.list', 'pty.all']);

  // one that wakes just now is waited for, so that nobody learns that it does; one that doesn't come isn't said to hold none
  let state = 'restarting';
  const wakes = { dispatch, parked: () => false, snapshot: () => ({ state, pid: 7, restarts: 0, revision: 1 }) } as never;
  setTimeout(() => (state = 'ready'), 30);
  await expect(renew({ host: wakes }).terminals()).resolves.toHaveLength(1);
  state = 'restarting';
  await expect(renew({ host: wakes }).terminals()).resolves.toBeNull();
  state = 'crashed'; // its shells ended with it
  await expect(renew({ host: wakes }).terminals()).resolves.toEqual([]);
});
