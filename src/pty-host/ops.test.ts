// The pty host's operation ledger (P5 O7 M3; docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M3 "Acts, then
// streams", Interfaces §O): `pty.op` and `pty.opQuery` over a real pty table and real node-pty, the ledger in a scratch
// directory standing for `<profile>/mawsd/pty-host/`. Every shell starts over a scratch home, never the owner's. Each
// lifecycle is tested at its transitions: a reseal after a lost channel, the ledger reopened by a new process with an
// op still claimed, a pty that moved on between an act and its replay.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { EventName, EventPayload } from '@shared/ipc/schema';
import { anchorOf } from '../services/index/anchor';
import { writeScratchShellHome } from '../../test/support/shell-home';
import { terminalEnvironment } from './env';
import { openPtyOpsLedger, ptyOps } from './ops';
import { createPtyTable, type PtyTable } from './table';

vi.setConfig({ testTimeout: 20_000 }); // real shells and floods, as table.test.ts waits on them
const WAIT_MS = 18_000;
const SHELL_HOME = writeScratchShellHome(mkdtempSync(join(tmpdir(), 'maws-ptyops-home-')));
const BASE_ENV: NodeJS.ProcessEnv = { ...process.env, HOME: SHELL_HOME.dir, ...SHELL_HOME.env };
const ENVIRONMENT = terminalEnvironment(BASE_ENV, { appVersion: '9.9.9' });
afterAll(() => rmSync(SHELL_HOME.dir, { recursive: true, force: true }));

const dirs: string[] = [];
const tables: PtyTable[] = [];
afterEach(async () => {
  for (const table of tables.splice(0)) for (const info of table.list().ptys) if (info.alive) await table.kill({ ptyId: info.ptyId, signal: 'SIGKILL' });
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-ptyops-'));
  dirs.push(dir);
  return join(dir, 'mawsd', 'pty-host');
};

// A table over real node-pty, its environment resolving when `gate` does (at once by default), and the output it emitted.
function harness(gate: Promise<Record<string, string>> = Promise.resolve(ENVIRONMENT)) {
  const output = new Map<string, Uint8Array[]>();
  const emit = <N extends EventName>(name: N, payload: EventPayload<N>) => {
    if (name === 'pty.data') {
      const { ptyId, data } = payload as EventPayload<'pty.data'>;
      output.set(ptyId, [...(output.get(ptyId) ?? []), data]);
    }
    return true;
  };
  const table = createPtyTable({ emit, environment: gate });
  tables.push(table);
  const bytes = (ptyId: string) => new Uint8Array(Buffer.concat(output.get(ptyId) ?? []));
  const text = (ptyId: string) => new TextDecoder().decode(bytes(ptyId));
  const until = (check: () => boolean, what: string) =>
    vi.waitFor(() => {
      if (!check()) throw new Error(`${what} did not hold`);
    }, { timeout: WAIT_MS, interval: 10 });
  return { table, bytes, text, until };
}

let ops = 0;
const opId = () => `op-${String(++ops).padStart(4, '0')}-abcdefghijkl`;
const now = () => new Date().toISOString();
const CLAIM = { member: 'member-1', device: 'device-1', fingerprint: 'fp-1' };
const act = (name: string, input: unknown, id = opId(), extra: object = {}) => ({ opId: id, opCreated: now(), claim: CLAIM, name, input: input as never, ...extra });
const query = (id: string, tombstoneIfAbsent = false, opCreated = now()) => ({ opId: id, opCreated, tombstoneIfAbsent });
let labels = 0;
const spawnArgs = (rest: { appSessionId?: string; args?: string[] } = {}) => ({
  appSessionId: rest.appSessionId ?? 'app-session-1',
  label: `terminal-${++labels}`,
  cwd: '/tmp',
  cols: 80,
  rows: 24,
  shell: '/bin/sh',
  args: rest.args ?? ['-c', 'echo ready-marker; exec cat'],
});

describe('pty.op', () => {
  it('runs a claimed spawn once; a replay of its opId answers the stored result and spawns nothing', async () => {
    const h = harness();
    const run = ptyOps({ ledger: openPtyOpsLedger(scratch()), table: h.table });
    const spawn = act('pty.spawn', spawnArgs());
    const first = await run.op(spawn);
    expect(first).toMatchObject({ state: 'done', result: { ok: true, value: { ptyId: expect.any(String), pid: expect.any(Number) } } });
    const again = await run.op(spawn);
    expect(again).toEqual(first);
    expect(h.table.list().ptys).toHaveLength(1);
  });

  it('answers opQuery’s states: not-received, a tombstone that refuses the late copy, in-progress, done with its binding, expired, op-conflict', async () => {
    let release!: (env: Record<string, string>) => void;
    const h = harness(new Promise((resolve) => (release = resolve)));
    const run = ptyOps({ ledger: openPtyOpsLedger(scratch()), table: h.table });

    const absent = opId();
    expect(run.opQuery(query(absent))).toEqual({ state: 'not-received', ledgerName: expect.any(String) });
    expect(run.opQuery(query(absent, true))).toEqual({ state: 'not-received', ledgerName: expect.any(String) });
    expect(await run.op(act('pty.spawn', spawnArgs(), absent))).toEqual({ state: 'refused', reason: 'tombstoned' });

    const spawn = act('pty.spawn', spawnArgs({ appSessionId: 'app-session-2' }));
    const running = run.op(spawn); // claimed; the spawn waits on the login-shell environment
    const binding = { ...CLAIM, target: 'app-session-2', name: 'pty.spawn' };
    expect(run.opQuery(query(spawn.opId))).toEqual({ state: 'in-progress', ...binding });
    expect(await run.op(spawn)).toEqual({ state: 'in-progress' });
    release(ENVIRONMENT);
    const done = await running;
    expect(run.opQuery(query(spawn.opId))).toEqual({ state: 'done', outcome: (done as { result: unknown }).result, ...binding });

    expect(run.opQuery(query(spawn.opId, false, '2020-01-01T00:00:00.000Z'))).toEqual({ state: 'expired' });
    expect(await run.op({ ...spawn, claim: { ...CLAIM, fingerprint: 'fp-other' } })).toEqual({ state: 'refused', reason: 'op-conflict' });
    expect(await run.op(act('pty.spawn', spawnArgs(), opId(), { opCreated: '2020-01-01T00:00:00.000Z' }))).toEqual({ state: 'refused', reason: 'expired' });
  });

  it('a claimed attach takes no credit whatever its args say: a paused reader stays paused, its acked offset unchanged', async () => {
    const h = harness();
    const { ptyId } = await h.table.spawn(spawnArgs({ args: ['-c', 'yes | head -c 5000000'] }));
    await h.until(() => h.table.inspect(ptyId).flow.mode === 'paused', 'paused');
    h.table.ack({ ptyId, offset: 100 * 1024 });
    const before = h.table.inspect(ptyId).flow;
    const run = ptyOps({ ledger: openPtyOpsLedger(scratch()), table: h.table });
    const attached = await run.op(act('pty.attach', { ptyId, credit: true }));
    expect(attached).toMatchObject({ state: 'done', result: { ok: true, value: { nextOffset: before.total, info: { ptyId, paused: true } } } });
    expect(h.table.inspect(ptyId).flow).toEqual(before);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(h.table.inspect(ptyId).flow).toEqual(before); // and nothing flows
  });

  it('keeps an attach as {info, ringStart, nextOffset}, no bytes, read back whole by a reopened ledger; a reseal answers that metadata though the pty moved on', async () => {
    const h = harness();
    const { ptyId } = await h.table.spawn(spawnArgs());
    await h.until(() => h.text(ptyId).includes('ready-marker'), 'the marker');
    h.table.checkpoint({ ptyId, offset: 4, state: 'LOCAL-STATE' });
    const dir = scratch();
    const run = ptyOps({ ledger: openPtyOpsLedger(dir), table: h.table });
    const attach = act('pty.attach', { ptyId });
    const answered = await run.op(attach);
    const value = (answered as { result: { value: Record<string, unknown> } }).result.value;
    expect(Object.keys(value).sort()).toEqual(['info', 'nextOffset', 'ringStart']);
    expect(value).toMatchObject({ ringStart: 0, nextOffset: h.table.list().ptys[0]!.offset });
    expect(JSON.parse(JSON.stringify(value))).toEqual(value); // nothing a JSON copy changes: no bytes, no checkpoint

    h.table.write({ ptyId, data: 'more-output\n' }); // the pty moves on after the act
    await h.until(() => h.text(ptyId).includes('more-output'), 'the echo');
    const reopened = ptyOps({ ledger: openPtyOpsLedger(dir), table: h.table }); // a new process over the same file
    expect(reopened.opQuery(query(attach.opId))).toMatchObject({ state: 'done', outcome: { ok: true, value }, target: ptyId, name: 'pty.attach' });
    expect(await reopened.op(attach)).toEqual(answered); // the reseal after a lost channel: the stored metadata, not today's
  });

  it('refuses any name outside spawn, attach, kill and listFor as unavailable, claiming nothing', async () => {
    const h = harness();
    const run = ptyOps({ ledger: openPtyOpsLedger(scratch()), table: h.table });
    for (const name of ['pty.write', 'pty.resize', 'pty.ack', 'pty.checkpoint', 'pty.list', 'pty.replay', 'pty.op', 'pty.opQuery', 'pty.recaptureEnv', 'session.send', 'constructor', 'nothing']) {
      const asked = act(name, { ptyId: 'p-1', data: 'x', offset: 0, state: '' });
      expect(await run.op(asked)).toEqual({ state: 'refused', reason: 'unavailable' });
      expect(run.opQuery(query(asked.opId))).toEqual({ state: 'not-received', ledgerName: expect.any(String) });
    }
  });

  it('refuses an input outside its command’s schema as malformed, claiming nothing', async () => {
    const h = harness();
    const run = ptyOps({ ledger: openPtyOpsLedger(scratch()), table: h.table });
    for (const [name, input] of [['pty.spawn', { appSessionId: 'a', label: 't', cwd: '/tmp', cols: 80, rows: 24, env: {} }], ['pty.attach', { ptyId: 'p', credit: 'yes' }], ['pty.listFor', {}], ['pty.kill', null]] as const) {
      const asked = act(name, input);
      expect(await run.op(asked)).toEqual({ state: 'refused', reason: 'malformed' });
      expect(run.opQuery(query(asked.opId))).toEqual({ state: 'not-received', ledgerName: expect.any(String) });
    }
  });

  it('a claim the last process left unfinished answers expired at the next open and is never run again', async () => {
    const dir = scratch();
    const stuck = harness(new Promise(() => {})); // the last process: its spawn never got past the environment
    const last = ptyOps({ ledger: openPtyOpsLedger(dir), table: stuck.table });
    const spawn = act('pty.spawn', spawnArgs());
    void last.op(spawn);
    expect(last.opQuery(query(spawn.opId))).toMatchObject({ state: 'in-progress' });

    const h = harness(); // the next process: a new table, empty, over the same file
    const next = ptyOps({ ledger: openPtyOpsLedger(dir), table: h.table });
    expect(next.opQuery(query(spawn.opId))).toEqual({ state: 'expired' });
    expect(await next.op(spawn)).toEqual({ state: 'in-progress' });
    expect(h.table.list().ptys).toEqual([]);
  });
});

describe('pty.replay and pty.listFor on the table', () => {
  it('pty.replay answers the ring from an offset below the local checkpoint, and never touches the credit', async () => {
    const h = harness();
    const { ptyId } = await h.table.spawn(spawnArgs({ args: ['-c', 'yes | head -c 5000000'] }));
    await h.until(() => h.table.inspect(ptyId).flow.mode === 'paused', 'paused');
    const checkpoint = 200 * 1024;
    h.table.ack({ ptyId, offset: checkpoint });
    h.table.checkpoint({ ptyId, offset: checkpoint, state: 'LOCAL-STATE' });
    const before = h.table.inspect(ptyId).flow;
    const from = 1000;
    const replayed = h.table.replay({ ptyId, from });
    expect(replayed.replayFrom).toBe(from); // the viewer's own offset, not the local checkpoint
    expect(replayed.nextOffset).toBe(before.total);
    expect(replayed.replay).toEqual(h.bytes(ptyId).subarray(from)); // the ring reaches back past the checkpoint
    expect(h.table.inspect(ptyId).flow).toEqual(before);
    expect(h.table.attach({ ptyId, credit: false }).checkpoint).toEqual({ offset: checkpoint, state: 'LOCAL-STATE' }); // kept as it was
    expect(h.table.replay({ ptyId, from: before.total + 10 })).toMatchObject({ replayFrom: before.total + 10, nextOffset: before.total, replay: new Uint8Array(0) });
    expect(() => h.table.replay({ ptyId: 'never-issued', from: 0 })).toThrow('unknown pty');
  });

  it('pty.listFor lists a session’s ptys, a dead one kept for a reload included', async () => {
    const h = harness();
    const dead = await h.table.spawn(spawnArgs({ appSessionId: 'app-mine', args: ['-c', 'exit 0'] }));
    const live = await h.table.spawn(spawnArgs({ appSessionId: 'app-mine' }));
    await h.table.spawn(spawnArgs({ appSessionId: 'app-other' }));
    await h.until(() => h.table.list().ptys.some((pty) => pty.ptyId === dead.ptyId && !pty.alive), 'the exit');
    const { ptys } = h.table.listFor({ appSessionId: 'app-mine' as never });
    expect(ptys.map((pty) => pty.ptyId).sort()).toEqual([dead.ptyId, live.ptyId].sort());
    expect(h.table.listFor({ appSessionId: 'app-none' as never })).toEqual({ ptys: [] });
  });
});

// RW9 F5: a terminal in a folder before any chat runs there, and the same terminal given to the session once one does.
describe('a terminal of a chat that isn’t started', () => {
  const CHAT = 'chat-before-1';
  const folder = () => {
    const dir = scratch();
    const path = join(dir, 'studio');
    mkdirSync(path, { recursive: true });
    const real = realpathSync.native(path);
    return { path: real, anchor: anchorOf(lstatSync(real, { bigint: true })) };
  };
  const swapped = (path: string) => {
    renameSync(path, `${path}.was`);
    mkdirSync(path);
  };
  const setup = () => {
    const h = harness();
    const run = ptyOps({ ledger: openPtyOpsLedger(scratch()), table: h.table });
    const done = async (name: string, input: unknown, id?: string) => {
      const answer = await run.op(act(name, input, id));
      if (answer.state !== 'done' || !answer.result.ok) throw new Error(JSON.stringify(answer));
      return answer.result.value as never;
    };
    const start = (at: unknown, rest: object = {}) => ({ chat: CHAT, label: `terminal-${++labels}`, cols: 80, rows: 24, folder: at, ...rest });
    return { ...h, run, done, start };
  };
  type Started = { status: 'started'; ptyId: string; pid: number; cwd: string };
  type Before = { ptys: { ptyId: string; pid: number; appSessionId: string | null; chat: string; alive: boolean; idle: boolean; offset: number }[] };

  it('starts in the folder that was checked, with nothing of the check in its output', async () => {
    const { table, done, start, text, until } = setup();
    const at = folder();
    const started = await done('pty.spawnIn', start(at)) as Started;
    expect(started).toMatchObject({ status: 'started', cwd: at.path });
    table.write({ ptyId: started.ptyId as never, data: 'printf "at=%s." "$PWD"\r' });
    await until(() => text(started.ptyId).includes(`at=${at.path}.`), 'the shell to say where it is');
    expect(text(started.ptyId)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
    expect(table.all().ptys).toHaveLength(1);
  });

  it('is no terminal at all when another folder is there by then, or none', async () => {
    const { table, done, start } = setup();
    const at = folder();
    swapped(at.path);
    expect(await done('pty.spawnIn', start(at))).toEqual({ status: 'refused', reason: 'replaced' });
    rmSync(at.path, { recursive: true });
    expect(await done('pty.spawnIn', start(at))).toEqual({ status: 'refused', reason: 'gone' });
    expect(await done('pty.spawnIn', start({ refused: 'enrollment' }))).toEqual({ status: 'refused', reason: 'enrollment' });
    expect(table.all().ptys).toEqual([]);
  });

  it('goes on in the folder it started in when that is moved away under it', async () => {
    const { table, done, start, text, until } = setup();
    const at = folder();
    const { ptyId } = await done('pty.spawnIn', start(at)) as Started;
    swapped(at.path);
    table.write({ ptyId: ptyId as never, data: 'touch here; printf done.\r' });
    await until(() => text(ptyId).includes('done.') && existsSync(join(`${at.path}.was`, 'here')), 'the file in the folder it was');
    expect(existsSync(join(at.path, 'here'))).toBe(false);
  });

  it('is started once for one act, whatever was asked of it again', async () => {
    const { table, run, start } = setup();
    const at = folder();
    const asked = act('pty.spawnIn', start(at));
    const first = await run.op(asked);
    swapped(at.path);
    expect(await run.op(asked)).toEqual(first);
    // the services judged the folder again for the copy, and it is gone by now: what ran is still the answer
    expect(await run.op({ ...asked, input: { ...(asked.input as object), folder: { refused: 'replaced' } } as never })).toEqual(first);
    expect(table.all().ptys).toHaveLength(1);
  });

  it('is found by its chat alone: in no session’s list and in no list of sessions’ terminals', async () => {
    const { table, done, start } = setup();
    const { ptyId } = await done('pty.spawnIn', start(folder())) as Started;
    await done('pty.spawnIn', start(folder(), { chat: 'chat-before-2' }));
    const { ptys } = await done('pty.listBefore', { chat: CHAT }) as Before;
    expect(ptys.map((pty) => [pty.ptyId, pty.appSessionId, pty.chat])).toEqual([[ptyId, null, CHAT]]);
    expect(table.list().ptys).toEqual([]);
    expect(table.listFor({ appSessionId: CHAT as never }).ptys).toEqual([]);
    expect(table.all().ptys).toHaveLength(2);
  });

  it('a start still under way is in the chat’s list once it has come to something', async () => {
    const { done, start } = setup();
    const starting = done('pty.spawnIn', start(folder())) as Promise<Started>;
    await new Promise((resolve) => setTimeout(resolve, 30)); // the folder is being compared by now
    const { ptys } = await done('pty.listBefore', { chat: CHAT }) as Before;
    expect(ptys.map((pty) => pty.ptyId)).toEqual([(await starting).ptyId]);
  });

  it('a start still under way when the chat becomes a session is the session’s', async () => {
    const { table, done, start } = setup();
    const starting = done('pty.spawnIn', start(folder())) as Promise<Started>;
    expect(await done('pty.handOver', { chat: CHAT, appSessionId: 'session-9' })).toEqual({ ptys: [] });
    const { ptyId } = await starting;
    expect(table.listFor({ appSessionId: 'session-9' as never }).ptys.map((pty) => pty.ptyId)).toEqual([ptyId]);
  });

  it('ends with its chat, one still starting too, but for a tab that outlives it', async () => {
    const { table, run, done, start } = setup();
    const { ptyId } = await done('pty.spawnIn', start(folder())) as Started;
    const { ptyId: pinned } = await done('pty.spawnIn', { ...(start(folder()) as object), label: 'pinned' }) as Started;
    const starting = run.op(act('pty.spawnIn', { ...(start(folder()) as object), label: 'late' }));
    await done('pty.endBefore', { chat: CHAT, keep: ['pinned'] });
    expect(await starting).toMatchObject({ result: { ok: false } });
    expect(table.all().ptys.map((pty) => pty.ptyId)).toEqual([pinned]);
    expect(ptyId).not.toBe(pinned);
    await done('pty.endBefore', { chat: CHAT, keep: ['pinned'] }); // asked again: nothing more to end
    expect(table.all().ptys).toHaveLength(1);
  });

  it('says whether anything but the shell runs in it', async () => {
    const { table, done, start } = setup();
    const { ptyId } = await done('pty.spawnIn', start(folder())) as Started;
    const idle = async () => ((await done('pty.listBefore', { chat: CHAT })) as Before).ptys[0]!.idle;
    await vi.waitFor(async () => expect(await idle()).toBe(true), { timeout: WAIT_MS });
    table.write({ ptyId: ptyId as never, data: 'sleep 60 &\r' });
    await vi.waitFor(async () => expect(await idle()).toBe(false), { timeout: WAIT_MS });
  });

  it('passes to the session with its process, its output and its id unchanged, and the process hears nothing', async () => {
    const { table, run, done, start, text, until } = setup();
    const { ptyId, pid } = await done('pty.spawnIn', start(folder())) as Started;
    // a program that would say so of any signal, and that a key is still answered by
    table.write({ ptyId: ptyId as never, data: `exec /bin/sh -c 'for s in HUP INT TERM USR1 USR2 WINCH CONT TTIN TTOU; do trap "echo signal-$s" $s; done; echo up-$$; while read line; do echo "got-$line"; done'\r` });
    await until(() => text(ptyId).includes(`up-${pid}`), 'the program to run in the shell’s place');
    const offset = table.inspect(ptyId).flow.total;
    const handing = act('pty.handOver', { chat: CHAT, appSessionId: 'session-9' });
    expect(await run.op(handing)).toEqual({ state: 'done', result: { ok: true, value: { ptys: [ptyId] } } });
    expect(table.listFor({ appSessionId: 'session-9' as never }).ptys).toMatchObject([{ ptyId, pid, alive: true, offset }]);
    expect(table.list().ptys.map((pty) => pty.ptyId)).toEqual([ptyId]);
    table.write({ ptyId: ptyId as never, data: 'one\r' });
    await until(() => text(ptyId).includes('got-one'), 'the key to be answered by the same process');
    expect(text(ptyId)).not.toMatch(/^signal-/m);
    // asked again, by a lost answer or an app started anew: the same, and still told as the session's
    expect(await done('pty.handOver', { chat: CHAT, appSessionId: 'session-9' })).toEqual({ ptys: [ptyId] });
    expect(await done('pty.handOver', { chat: CHAT, appSessionId: 'session-10' })).toEqual({ ptys: [] });
    expect((await done('pty.listBefore', { chat: CHAT }) as Before).ptys).toMatchObject([{ ptyId, appSessionId: 'session-9', chat: CHAT }]);
  });

  it('is attached to by its id before and after, told by whoever holds it', async () => {
    const { done, start } = setup();
    const { ptyId } = await done('pty.spawnIn', start(folder())) as Started;
    expect(await done('pty.attach', { ptyId })).toMatchObject({ info: { ptyId, appSessionId: null, chat: CHAT } });
    await done('pty.handOver', { chat: CHAT, appSessionId: 'session-9' });
    const after = await done('pty.attach', { ptyId }) as { info: object };
    expect(after).toMatchObject({ info: { ptyId, appSessionId: 'session-9' } });
    expect(after.info).not.toHaveProperty('chat'); // any session's terminal from here on
  });
});
