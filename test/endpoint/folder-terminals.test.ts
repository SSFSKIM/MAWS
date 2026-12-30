// A terminal in a folder no session is in, asked from another machine (RW9 F5; docs/protocol/folder-binding.md,
// "Terminals"), through the real gate over the services' own folder handlers and real folders; the pty host is the fake
// one (what it compares at the start is src/pty-host/ops.test.ts's). Its start is a member owner's and the folder's; what
// runs then stands under the terminal right alone, and a stream of it ends with that right.
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { keyId, signRecord, SIGNING_DOMAINS, type Grant } from 'org-protocol';
import { createFilesService } from '../../src/services/files/service';
import { FolderBindings } from '../../src/services/folders/bindings';
import { registerFolderHandlers } from '../../src/services/folders/register';
import { GitService } from '../../src/services/git/service';
import { FakePtyHost } from './fake-pty-host';
import { iso, successor } from './org-fixtures';
import { act, done, makeOrg, openRemote, ORG, startEndpoint, stopAll, until, waitFor, type Fixture, type Msg, type Org, type Remote } from './sub-harness';

let org: Org;
const started: Fixture[] = [];
const ends: (() => void)[] = [];
beforeAll(async () => {
  org = await makeOrg();
});
afterEach(async () => {
  await stopAll(started);
  for (const end of ends.splice(0)) end();
});
afterAll(() => stopAll(started));

const CHAT = 'chat-before-1';
const LIMITS = { perSource: { burst: 1000, perMinute: 60_000 }, overall: { burst: 1000, perMinute: 60_000 } };

async function machine(options: Parameters<typeof startEndpoint>[2] = {}) {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'folder-terminals-')));
  const site = join(home, 'site');
  mkdirSync(site);
  const where = { home, platform: 'darwin' as const };
  const f = (await startEndpoint(org, started, { setup: where, pty: new FakePtyHost(), limits: LIMITS, ...options })) as Fixture & { pty: FakePtyHost };
  const files = createFilesService({ records: () => null, homes: () => [home], emitFolder: () => {} });
  const git = new GitService();
  const bindings = new FolderBindings({ machine: f.ref, where, homes: () => [home], projects: () => [], own: () => [] });
  registerFolderHandlers({ bus: { ...f.spine.bus, onEmitted: () => () => undefined } as never, bindings, files, git });
  ends.push(() => (files.dispose(), void git.dispose(), void bindings.dispose(), rmSync(home, { recursive: true, force: true })));
  return { f, home, site };
}
async function grant(f: Fixture, member: string, rights: Grant['rights'], version = 1): Promise<void> {
  const body: Grant = { org: ORG, machine: f.ref, machineKey: await keyId(f.key.pub), member, rights, version, issued: iso(Date.now()) };
  await f.endpoint.cli('grant', ['-'], JSON.stringify(await signRecord(SIGNING_DOMAINS.grant, body, org.a1.stepUp.privateKey, org.a1.stepUp.pub)));
}
async function bind(r: Remote, path: string): Promise<string> {
  const id = randomBytes(8).toString('hex');
  await r.channel.send({ t: 'call', id, name: 'folder.open', input: { path } });
  const answer = await waitFor(r, (m) => m.t === 'result' && m.id === id, 'the folder');
  return (answer.output as { binding: string }).binding;
}
const signed = (f: Fixture, r: Remote, action: string, args: Record<string, unknown>) => r.device.stepUp(r.device.action({ machine: f.ref, action, args }));
async function run(f: Fixture, r: Remote, name: string, args: Record<string, unknown>) {
  const action = await signed(f, r, name, args);
  const from = r.inbox.length;
  const said = await act(r, action);
  if (said !== 'ok') return { action, said, result: undefined };
  const outcome = (await done(r, action, from)) as { state: string; result?: Record<string, unknown> };
  return { action, said: outcome.state, result: outcome.result };
}
const asked = (binding: string, label = 't1') => ({ binding, chat: CHAT, label, cols: 80, rows: 24 });
async function stream(r: Remote, op: string, ptyId: string): Promise<{ id: string; answer: Msg }> {
  const id = randomBytes(16).toString('base64url');
  const from = r.inbox.length;
  await r.channel.send({ t: 'streamOpen', id, kind: 'pty', op, credit: 1024 * 1024, pty: { ptyId, from: 0, inputEpoch: randomBytes(16).toString('base64url'), inputFrom: 0 } });
  return { id, answer: await waitFor(r, (m) => m.id === id && (m.t === 'streamOpened' || m.t === 'streamRefused'), 'the stream', from) };
}
const type = (r: Remote, id: string, text: string, offset = 0) => r.channel.send({ t: 'streamData', id, offset, data: Buffer.from(text).toString('base64url') });
const closed = (r: Remote, id: string) => r.inbox.find((m) => m.t === 'streamClose' && m.id === id) as Msg | undefined;

describe('a terminal in a folder', () => {
  it('starts for a member owner in the folder their binding names, once, and is read and typed into under that act', async () => {
    const { f, site } = await machine();
    const a = await openRemote(f, org.a1, org.A);
    const binding = await bind(a, '~/site');
    const { action, said, result } = await run(f, a, 'pty.spawnIn', asked(binding));
    expect([said, result]).toEqual(['done', { status: 'started', ptyId: 'pty-1', pid: 1001, cwd: site }]);
    // the pty host is told the folder, and neither the binding nor any session
    const op = f.pty.calls.find((c) => c.name === 'pty.op')!.input as { input: object };
    expect(op.input).toEqual({ chat: CHAT, label: 't1', cols: 80, rows: 24, folder: { path: site, anchor: expect.any(Object) } });
    const opened = await stream(a, action.opId, 'pty-1');
    expect(opened.answer).toMatchObject({ t: 'streamOpened', pty: { info: { appSessionId: null, chat: CHAT } } });
    await type(a, opened.id, 'ls\r');
    await until(() => f.pty.writes.length === 1, 'the keys');
    expect(f.pty.writes).toEqual([{ ptyId: 'pty-1', data: 'ls\r' }]);
    // the same act again, with another folder there by now: what ran is what it hears
    renameSync(site, `${site}.was`);
    mkdirSync(site);
    const from = a.inbox.length;
    expect(await act(a, a.device.reseal(action))).toBe('ok');
    expect(await done(a, action, from)).toMatchObject({ state: 'done', result: { ptyId: 'pty-1' } });
    expect(f.pty.runs).toEqual(['pty.spawnIn']);
    expect(await run(f, a, 'pty.spawnIn', asked(binding, 't2'))).toMatchObject({ said: 'done', result: { status: 'refused', reason: 'replaced' } });
    expect(f.pty.ptys.size).toBe(1);
  });

  it('starts in the home, whose files are given to nobody from there', async () => {
    const { f, home } = await machine();
    const a = await openRemote(f, org.a1, org.A);
    expect(await run(f, a, 'pty.spawnIn', asked(await bind(a, '~')))).toMatchObject({ result: { status: 'started', cwd: home } });
  });

  it('is started by no one else, whatever rights they hold, and nothing of the folder is asked for them', async () => {
    const { f } = await machine();
    const a = await openRemote(f, org.a1, org.A);
    const binding = await bind(a, '~/site');
    await grant(f, org.B, ['spawn', 'shell', 'machine-admin']);
    const b = await openRemote(f, org.b1, org.B);
    const before = f.host.calls.filter((c) => c.name === 'folder.place').length;
    expect(await run(f, b, 'pty.spawnIn', asked(binding))).toMatchObject({ said: 'owners-only' });
    expect(f.host.calls.filter((c) => c.name === 'folder.place')).toHaveLength(before);
    expect(f.pty.runs).toEqual([]);
  });

  it('stands under the terminal right once it runs: an owner no more keeps it by that right, and loses it with it', async () => {
    const { f } = await machine({ owners: [org.A, org.B] });
    await grant(f, org.B, ['shell']);
    const b = await openRemote(f, org.b1, org.B);
    const binding = await bind(b, '~/site');
    const { action } = await run(f, b, 'pty.spawnIn', asked(binding));
    const { id, answer } = await stream(b, action.opId, 'pty-1');
    expect(answer.t).toBe('streamOpened');
    f.chain.push(await successor(f.chain.at(-1)!, [org.a1], (s) => void (s.machines[0].owners = [org.A])));
    await openRemote(f, org.a1, org.A); // who brings the machine the organization's new head
    expect(await run(f, b, 'pty.spawnIn', asked(binding, 't2'))).toMatchObject({ said: 'owners-only' });
    await type(b, id, 'x');
    await until(() => f.pty.writes.length === 1, 'the key of a terminal that still stands');
    expect(closed(b, id)).toBeUndefined();
    await grant(f, org.B, [], 2);
    await until(() => closed(b, id) !== undefined, 'its end with the right');
    expect(closed(b, id)!.reason).toBe('removed');
  });

  it('is listed for its chat and given to the session under the terminal right', async () => {
    const { f } = await machine();
    const a = await openRemote(f, org.a1, org.A);
    await run(f, a, 'pty.spawnIn', asked(await bind(a, '~/site')));
    const b = await openRemote(f, org.b1, org.B);
    for (const [name, args] of [['pty.listBefore', { chat: CHAT }], ['pty.handOver', { chat: CHAT, appSessionId: 's-1' }], ['pty.endBefore', { chat: CHAT, keep: [] }]] as const) expect([name, (await run(f, b, name, args)).said]).toEqual([name, 'grade']);
    expect(await run(f, a, 'pty.listBefore', { chat: CHAT })).toMatchObject({ result: { ptys: [{ ptyId: 'pty-1', appSessionId: null, chat: CHAT, idle: true }] } });
    expect(await run(f, a, 'pty.handOver', { chat: CHAT, appSessionId: 's-1' })).toMatchObject({ result: { ptys: ['pty-1'] } });
    expect(await run(f, a, 'pty.listFor', { appSessionId: 's-1' })).toMatchObject({ result: { ptys: [{ ptyId: 'pty-1', appSessionId: 's-1' }] } });
  });

  it('says so where the machine’s terminals are from before this', async () => {
    const { f } = await machine();
    f.pty.older = true;
    const a = await openRemote(f, org.a1, org.A);
    expect(await run(f, a, 'pty.spawnIn', asked(await bind(a, '~/site')))).toMatchObject({ said: 'done', result: { status: 'refused', reason: 'older-terminals' } });
    // and a session's terminals there go on as ever
    const { action, result } = await run(f, a, 'pty.spawn', { appSessionId: 's-1', label: 't9', cwd: '/work', cols: 80, rows: 24 });
    expect((await stream(a, action.opId, result!.ptyId as string)).answer.t).toBe('streamOpened');
  });
});
