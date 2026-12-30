// A folder no session is in, asked from another machine (RW9 F1; docs/doperpowers/specs/2026-12-30-rw9-f1-binding-design.md,
// "Who"), through the real gate over the services' own handlers and real folders. It is a member owner's alone: anyone
// else, an org-owned machine's administrator among them, hears `owners-only` whatever they name and whatever is there,
// and nothing reaches the machine's services.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { checkoutIdOf, decodeBinding } from '@shared/machine/folder-statement';
import { runGit } from '../support/git-fixture';
import { keyId, signRecord, SIGNING_DOMAINS, type Grant } from 'org-protocol';
import { FOLDER_ACTS, FOLDER_ASKS } from '../../src/shared/ipc/schema/folder';
import { createFilesService } from '../../src/services/files/service';
import { FolderBindings } from '../../src/services/folders/bindings';
import { registerFolderHandlers } from '../../src/services/folders/register';
import { GitService } from '../../src/services/git/service';
import { trustStateOf } from '../../src/services/sessions/trust';
import { iso, successor } from './org-fixtures';
import { act, done, evs, makeOrg, openRemote, ORG, sleep, startEndpoint, stopAll, waitFor, type Fixture, type Msg, type Org, type Remote } from './sub-harness';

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

async function machine(options: Parameters<typeof startEndpoint>[2] = {}) {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'folder-rows-')));
  const site = join(home, 'site');
  const documents = join(home, 'Documents', 'notes');
  for (const dir of [site, documents]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(site, 'a.txt'), 'hello');
  const where = { home, platform: 'darwin' as const };
  const f = await startEndpoint(org, started, { setup: where, ...options });
  const emitted: { name: string; payload: unknown }[] = [];
  const tell = (payload: unknown) => {
    emitted.push({ name: 'folder.changed', payload });
    f.host.emitMachine('folder.changed', payload);
  };
  const files = createFilesService({ records: () => null, homes: () => [home], emitFolder: tell });
  const git = new GitService();
  const projects: string[] = [];
  const bindings = new FolderBindings({ machine: f.ref, where, homes: () => [home], projects: () => projects, own: () => [] });
  registerFolderHandlers({
    bus: { ...f.spine.bus, emit: (name: string, payload: unknown) => f.host.emitMachine(name, payload), onEmitted: () => () => undefined } as never, bindings, files, git,
    sessions: { trustCheck: (directory, guarded) => trustStateOf(directory, { git: runGit, env: { HOME: home }, ...guarded }) },
  });
  ends.push(() => (files.dispose(), void git.dispose(), void bindings.dispose(), rmSync(home, { recursive: true, force: true })));
  const asked = () => f.host.calls.filter((c) => c.name.startsWith('folder.'));
  return { f, home, site, documents, files, git, tell, asked, projects };
}
async function grant(f: Fixture, member: string, rights: Grant['rights']): Promise<void> {
  const body: Grant = { org: ORG, machine: f.ref, machineKey: await keyId(f.key.pub), member, rights, version: 1, issued: iso(Date.now()) };
  await f.endpoint.cli('grant', ['-'], JSON.stringify(await signRecord(SIGNING_DOMAINS.grant, body, org.a1.stepUp.privateKey, org.a1.stepUp.pub)));
}
async function call(r: Remote, name: string, input: unknown): Promise<Msg> {
  const id = `c${r.inbox.length}-${Math.random().toString(36).slice(2, 8)}`;
  await r.channel.send({ t: 'call', id, name, input });
  return waitFor(r, (m) => m.t === 'result' && m.id === id, `the result of ${name}`);
}
const code = (m: Msg) => (m.ok === true ? 'ok' : (m.error as { code: string }).code);
const output = async (r: Remote, name: string, input: unknown) => {
  const answer = await call(r, name, input);
  expect(answer.error).toBeUndefined();
  return answer.output as Record<string, unknown>;
};
async function feed(r: Remote, sub: string, folder: string): Promise<Msg> {
  const from = r.inbox.length;
  await r.channel.send({ t: 'sub', sub, feed: 'folder', folder, cursor: null, credit: 1024 * 1024 });
  return waitFor(r, (m) => m.sub === sub && (m.t === 'subbed' || m.t === 'ended'), `the answer to feed ${sub}`, from);
}

describe('who may open a folder', () => {
  it('a member owner, and nobody else hears more than that', async () => {
    const { f, site, asked } = await machine();
    const a = await openRemote(f, org.a1, org.A);
    const b = await openRemote(f, org.b1, org.B);
    const { binding } = await output(a, 'folder.open', { path: '~/site' });
    expect(await output(a, 'folder.list', { binding })).toMatchObject({ status: 'listed', path: site, entries: [{ name: 'a.txt' }] });
    expect(await output(a, 'folder.read', { binding, path: join(site, 'a.txt') })).toMatchObject({ status: 'read', content: 'hello' });
    for (const holder of ['a member', 'a grant-holder']) {
      if (holder === 'a grant-holder') await grant(f, org.B, ['spawn', 'shell', 'machine-admin']);
      const before = asked().length;
      for (const input of [{ path: site }, { path: '/no-such' }, { binding }, { binding: 'nonsense', path: site }, null]) for (const name of FOLDER_ASKS) expect([holder, name, code(await call(b, name, input))]).toEqual([holder, name, 'owners-only']);
      expect(await feed(b, `feed-${holder}`, binding as string)).toMatchObject({ t: 'ended', reason: 'owners-only' });
      expect(asked()).toHaveLength(before);
    }
    expect(await act(a, await a.device.stepUp(a.device.action({ machine: f.ref, action: 'folder.open', args: { path: site } })))).toBe('not-offered');
    expect(code(await call(a, 'folder.asked', { command: 'folder.open', input: { path: site }, by: { enrollment: 'x', opened: [] } }))).toBe('not-offered');
  });

  it('nobody on an org-owned machine, its administrator as little as a member', async () => {
    const { f, site, asked } = await machine({ owners: 'org' as never });
    for (const r of [await openRemote(f, org.a1, org.A), await openRemote(f, org.b1, org.B)]) {
      expect(code(await call(r, 'folder.open', { path: site }))).toBe('owners-only');
      expect(await feed(r, 'f', 'f1.x')).toMatchObject({ t: 'ended', reason: 'owners-only' });
    }
    expect(asked()).toEqual([]);
    expect(code(await call(await openRemote(f, org.a1, org.A), 'machine.folders.list', {}))).not.toBe('owners-only'); // which that row still admits
  });

  it('each owner by their own statement, gone when they are enrolled again', async () => {
    const { f, site } = await machine({ owners: [org.A, org.B] });
    const a = await openRemote(f, org.a1, org.A);
    const b = await openRemote(f, org.b1, org.B);
    const { binding } = await output(a, 'folder.open', { path: site });
    expect(await output(b, 'folder.open', { binding })).toEqual({ status: 'refused', reason: 'enrollment' });
    expect(await feed(b, 'f', binding as string)).toMatchObject({ t: 'ended', reason: 'removed' });
    f.chain.push(await successor(f.chain.at(-1)!, [org.a1], (s) => void (s.machines[0].owners = [org.A])));
    const again = await openRemote(f, org.a1, org.A); // the machine's entry changed: another statement of the enrollment
    expect(await output(again, 'folder.open', { binding })).toEqual({ status: 'refused', reason: 'enrollment' });
  });
});

describe('a folder macOS protects', () => {
  it('checks the binding, current registration and protected pointers on a trust read outside home', async () => {
    const { f, documents, projects } = await machine({ owners: [org.A, org.B] });
    const a = await openRemote(f, org.a1, org.A);
    const b = await openRemote(f, org.b1, org.B);
    const path = realpathSync.native(mkdtempSync(join(tmpdir(), 'registered-')));
    ends.push(() => rmSync(path, { recursive: true, force: true }));
    projects.push(path);
    const { binding } = await output(a, 'folder.open', { path });
    expect(code(await call(a, 'session.trust.check', { directory: path }))).toBe('outside-home');
    expect(code(await call(a, 'folder.trust', { binding, directory: documents }))).toBe('malformed');
    expect(await output(b, 'folder.trust', { binding })).toEqual({ status: 'refused', reason: 'enrollment' });
    const review = () => output(a, 'folder.trust', { binding });
    expect(await review()).toMatchObject({ status: 'read', trust: { directory: path, found: [] } });
    writeFileSync(join(documents, 'project.json'), JSON.stringify({ mcpServers: { build: {} } }));
    symlinkSync(join(documents, 'project.json'), join(path, '.mcp.json'));
    expect(await review()).toEqual({ status: 'refused', reason: 'protected' });
    await output(a, 'folder.open', { path: documents, open: true });
    expect(await review()).toMatchObject({ status: 'read', trust: { found: [{ file: '.mcp.json' }] } });
    projects.pop();
    expect(await review()).toEqual({ status: 'refused', reason: 'outside-home' });
  });

  it('opens for the person who asked for it, and for no other owner', async () => {
    const { f, documents } = await machine({ owners: [org.A, org.B] });
    const a = await openRemote(f, org.a1, org.A);
    const b = await openRemote(f, org.b1, org.B);
    expect(await output(a, 'folder.open', { path: documents })).toEqual({ status: 'refused', reason: 'protected' });
    const { binding } = await output(a, 'folder.open', { path: documents, open: true });
    expect(await output(a, 'folder.list', { binding })).toMatchObject({ status: 'listed' });
    expect(await output(b, 'folder.open', { path: documents })).toEqual({ status: 'refused', reason: 'protected' });
  });
});

describe('the `folder` feed', () => {
  it('carries its own folder’s changes, and the watches end with the channel', async () => {
    const { f, site, documents, files } = await machine();
    const a = await openRemote(f, org.a1, org.A);
    const { binding, id } = await output(a, 'folder.open', { path: site });
    const other = await output(a, 'folder.open', { path: documents, open: true });
    expect(await feed(a, 'f', binding as string)).toMatchObject({ t: 'subbed', mode: 'snapshot', seq: 0 });
    expect(await output(a, 'folder.watch', { binding, path: site })).toEqual({ status: 'watching', id });
    expect(await output(a, 'folder.watch', { binding: other.binding, path: documents })).toEqual({ status: 'watching', id: other.id });
    writeFileSync(join(documents, 'b.txt'), 'b');
    writeFileSync(join(site, 'b.txt'), 'b');
    await waitFor(a, (m) => m.t === 'ev' && m.sub === 'f', 'the change');
    await sleep(600);
    expect(evs(a, 'f').map((e) => e.body)).toContainEqual({ name: 'folder.changed', payload: { id, path: join(site, 'b.txt'), kind: 'created' } });
    expect(JSON.stringify(evs(a, 'f'))).not.toContain('notes');
    expect(files.watching().sort()).toEqual([documents, site].sort());
    a.channel.close('done');
    await waitForNone(() => files.watching());
  });

  it('carries what Git says changed there, and no other folder’s', async () => {
    const { f, site, documents } = await machine();
    const a = await openRemote(f, org.a1, org.A);
    const { binding, id } = await output(a, 'folder.open', { path: site });
    const other = await output(a, 'folder.open', { path: documents, open: true });
    expect(await output(a, 'folder.git.watch', { binding })).toEqual({ status: 'refused', reason: 'no-repository' });
    await feed(a, 'f', binding as string);
    const checkout = checkoutIdOf(decodeBinding(binding as string)!); // what the watch's answer calls it
    for (const told of [checkoutIdOf(decodeBinding(other.binding as string)!), id, checkout]) f.host.emitMachine('folder.git.changed', { id: told, status: null, reason: 'initial' });
    await waitFor(a, (m) => m.t === 'ev' && m.sub === 'f', 'the change');
    expect(evs(a, 'f').map((e) => e.body)).toEqual([{ name: 'folder.git.changed', payload: { id: checkout, status: null, reason: 'initial' } }]);
  });

  it('a checkout’s watch whose answer the channel can’t carry is given back', async () => {
    const { f, site, git } = await machine();
    await runGit(site, ['init', '-q', '-b', 'main']);
    const watch = git.watch.bind(git);
    vi.spyOn(git, 'watch').mockImplementation(async (...args) => {
      const status = await watch(...args);
      return { ...status, files: Array.from({ length: 40_000 }, (_, i) => ({ path: `${'x'.repeat(100)}${i}`, oldPath: null, index: '.', worktree: 'M', untracked: false })) };
    });
    const release = vi.spyOn(git, 'release');
    const a = await openRemote(f, org.a1, org.A);
    const { binding } = await output(a, 'folder.open', { path: site });
    expect(code(await call(a, 'folder.git.watch', { binding }))).toBe('too-large');
    await vi.waitFor(() => expect(release).toHaveBeenCalledTimes(1));
  });

  it('ends when its member no longer owns the machine, and nothing goes between', async () => {
    const { f, site, tell } = await machine({ owners: [org.A, org.B] });
    const b = await openRemote(f, org.b1, org.B);
    const { binding, id } = await output(b, 'folder.open', { path: site });
    await feed(b, 'f', binding as string);
    f.chain.push(await successor(f.chain.at(-1)!, [org.a1], (s) => void (s.machines[0].owners = [org.A])));
    await openRemote(f, org.a1, org.A); // brings the head
    tell({ id, path: site, kind: 'changed' });
    expect(await waitFor(b, (m) => m.t === 'ended' && m.sub === 'f', 'the end')).toMatchObject({ reason: 'removed' });
    expect(evs(b, 'f')).toEqual([]);
    expect(code(await call(b, 'folder.list', { binding }))).toBe('owners-only');
  });
});

describe('a save in a folder', () => {
  const sha = (text: string) => createHash('sha256').update(text).digest('hex');
  const write = (f: Fixture, r: Remote, input: Record<string, unknown>) => r.device.action({ machine: f.ref, action: 'folder.write', args: { content: 'mine', expectedHash: sha('hello'), ...input } });

  it('binds a staged save to the owner’s device and the exact file, rechecks the right, and commits only the verified whole', async () => {
    const { f, site } = await machine();
    const a = await openRemote(f, org.a1, org.A);
    const other = await openRemote(f, org.b1, org.B);
    const { binding } = await output(a, 'folder.open', { path: site });
    const path = join(site, 'a.txt');
    const head = 'x'.repeat(2 * 1024 ** 2);
    const part = (r: Remote, data: string, offset: number, file = path) =>
      r.device.action({ machine: f.ref, action: 'folder.writePart', args: { binding, path: file, expectedHash: sha('hello'),
        part: { id: 'transfer-000000001', bytes: head.length + 1, sha256: sha(head + '!'), offset, data: Buffer.from(data).toString('base64') } } });
    const start = await part(a, head, 0);
    expect(await act(a, start)).toBe('ok');
    expect(await done(a, start)).toMatchObject({ state: 'done', result: { status: 'more', offset: head.length } });
    const end = await part(other, '!', head.length);
    expect(await act(other, end)).toBe('owners-only');
    const moved = await part(a, '!', head.length, join(site, 'b.txt'));
    expect(await act(a, moved)).toBe('ok');
    expect(await done(a, moved)).toMatchObject({ state: 'failed' });
    f.endpoint.policy.set({ read_only: true });
    expect(await act(a, await part(a, '!', head.length))).toBe('read-only');
    f.endpoint.policy.set({ read_only: false });
    const bad = await part(a, '?', head.length);
    expect(await act(a, bad)).toBe('ok');
    expect(await done(a, bad)).toMatchObject({ state: 'failed' });
    expect(readFileSync(path, 'utf8')).toBe('hello');
  });

  it('is an owner’s act: once under its operation, asked about by its name, its text kept in no ledger', async () => {
    const { f, site } = await machine();
    const a = await openRemote(f, org.a1, org.A);
    const { binding } = await output(a, 'folder.open', { path: site });
    const path = join(site, 'a.txt');
    const action = await write(f, a, { binding, path });
    expect(await act(a, action)).toBe('ok');
    expect(await done(a, action)).toEqual({ state: 'done', result: { status: 'ok', hash: sha('mine') } });
    // the same operation again, as after a lost answer: it runs nothing, though the file holds what it names once more
    writeFileSync(path, 'hello');
    expect(await act(a, action)).toBe('replayed');
    expect(readFileSync(path, 'utf8')).toBe('hello');
    await a.channel.send({ t: 'query', opId: action.opId, opCreated: action.opCreated, executor: 'machine' });
    expect(await waitFor(a, (m) => m.t === 'queried' && m.opId === action.opId, 'the answer')).toMatchObject({ state: 'done', outcome: { state: 'done', result: { status: 'ok' } } });
    const ops = f.host.calls.filter((c) => c.name === 'machine.op').map((c) => c.input as Record<string, unknown>);
    expect(ops.length).toBeGreaterThan(0);
    for (const op of ops) expect(op).not.toHaveProperty('action');
  });

  it('is nobody else’s, whatever they name, no call, and not a read-only machine’s', async () => {
    const { f, site } = await machine();
    const a = await openRemote(f, org.a1, org.A);
    const b = await openRemote(f, org.b1, org.B);
    const { binding } = await output(a, 'folder.open', { path: site });
    const path = join(site, 'a.txt');
    await grant(f, org.B, ['spawn', 'shell', 'machine-admin']);
    for (const input of [{ binding, path }, { binding: 'nonsense', path }, { path: 1 }]) expect(await act(b, await write(f, b, input))).toBe('owners-only');
    for (const name of FOLDER_ACTS) expect(code(await call(a, name, { binding, path, content: 'mine', expectedHash: sha('hello') }))).toBe('act-required');
    expect(await act(a, await a.device.action({ machine: f.ref, action: 'folder.acted', args: { command: 'folder.write', input: {}, by: { enrollment: 'x', opened: [] } } }))).toBe('not-offered');
    f.endpoint.policy.set({ read_only: true });
    expect(await act(a, await write(f, a, { binding, path }))).toBe('read-only');
    expect(readFileSync(path, 'utf8')).toBe('hello');
  });
});

describe('a chat’s start in a folder (RW9 F6)', () => {
  const spawn = async (f: Fixture, r: Remote, args: Record<string, unknown>) => r.device.stepUp(r.device.action({ machine: f.ref, action: 'session.spawn', args: { permission_mode: 'default', until: 'ready', ...args } }));

  it('is an owner’s in any folder the machine finds, handed on with who asks, its proof saying nothing of the folder but its path', async () => {
    const { f, site } = await machine();
    f.spine.handle('session.spawn', () => ({ status: 'ok', appSessionId: 'app-new' }));
    const a = await openRemote(f, org.a1, org.A);
    const { binding } = await output(a, 'folder.open', { path: site });
    const { word } = await output(a, 'folder.entry', { binding });
    const action = await spawn(f, a, { checkout: site, folder: word });
    expect(await act(a, action)).toBe('ok');
    expect(await done(a, action)).toEqual({ state: 'done', result: { status: 'ok', appSessionId: 'app-new' } });
    const op = f.host.calls.filter((c) => c.name === 'machine.op').map((c) => c.input as Record<string, unknown>).at(-1)!;
    expect(op).toMatchObject({ name: 'session.spawn', input: { checkout: site, folder: word, until: 'ready', by: { enrollment: expect.any(String), opened: [] } }, action });
    expect(Object.keys((op.action as typeof action).args as object).sort()).toEqual(['checkout', 'folder', 'permission_mode', 'until']);
    // a folder nobody named by the machine's word is still no known checkout
    expect(await act(a, await spawn(f, a, { checkout: site }))).toBe('unknown-checkout');
  });

  it('is no right to spawn’s, no caller says who asks, and the machine’s policy holds it as any spawn', async () => {
    const { f, site } = await machine();
    const a = await openRemote(f, org.a1, org.A);
    const b = await openRemote(f, org.b1, org.B);
    const { word } = await output(a, 'folder.entry', { binding: (await output(a, 'folder.open', { path: site })).binding });
    await grant(f, org.B, ['spawn', 'shell', 'machine-admin']);
    expect(await act(b, await spawn(f, b, { checkout: site, folder: word }))).toBe('owners-only');
    expect(await act(a, await spawn(f, a, { checkout: site, folder: word, by: { enrollment: 'x', opened: ['/'] } }))).toBe('spec-field');
    expect(await act(a, await spawn(f, a, { checkout: site, folder: word, permission_mode: 'bypassPermissions' }))).toBe('ceiling');
    f.endpoint.policy.set({ read_only: true });
    expect(await act(a, await spawn(f, a, { checkout: site, folder: word }))).toBe('read-only');
    expect(f.host.calls.filter((c) => c.name === 'machine.op')).toEqual([]);
  });
});

async function waitForNone(read: () => readonly unknown[]): Promise<void> {
  for (let i = 0; i < 100 && read().length > 0; i += 1) await sleep(20);
  expect(read()).toEqual([]);
}
