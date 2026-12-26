// Main's file frames (UX wave U6b-2, docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md, Interfaces §D; M4,
// decisions 1 to 9; "The refusals of the route"; sequences 6 and 7; "Nothing new is asked of or offered to another
// machine"): `layout.frameFile` issues a token to the asking page after one raw read of the file's head on this Mac, or
// after copying another machine's file into a descriptor that never has a name; `layout.releaseFrame` releases it for
// its page alone; a read that fails for a live token tells that page alone. This Mac's reads are the real files service,
// and another machine's are the real files service behind a link, so what crosses is what would. Every path, name and
// byte here is invented.
import { mkdtemp, open, readdir, realpath, rename, rm, stat, writeFile, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FRAME_TOKEN, frameUrl } from '@shared/files/framed';
import type { AppSessionId } from '@shared/graph/ids';
import { thrownError } from '@shared/host/runtime';
import { endableClientRef, type ClientRef, type EndableClientRef } from '@shared/ipc/client';
import { ipcError, type IpcError } from '@shared/ipc/errors';
import type { CommandOutput } from '@shared/ipc/schema';
import type { FilesReadInput, FilesReadOutput } from '@shared/ipc/schema/files';
import { REMOTE_COPY_MAX_BYTES } from '@shared/ipc/schema/remote';
import type { MachineRef } from '@shared/machine/ref';
import { STORE_FRAME_CSP } from '../../services/artifacts/scheme/scheme-handler';
import { createFilesService, type FilesService } from '../../services/files/service';
import { fetchInto } from '../lane-b/remote-copy';
import { REMOTE_READ_PAGE_BYTES, REMOTE_READ_TRIES } from '../lane-b/remote-files-read';
import type { RemoteLink } from '../machines/remote/link';
import { FRAME_HEAD_BYTES } from './charset';
import type { RawRead } from './source';
import { FRAME_TOKENS_MAX } from './tokens';
import { FRAME_COPIES_DIR, SEALED_FRAME_NAME, startFileFrames, type FileFramesDeps } from '.';
import { codeFramePolicy } from '@shared/client-frame/serve'; // the mod client repair's U5
import { SEALED_FRAME_POLICY } from '@shared/sealed-frame/policy'; // the Task Board's B7

const LOCAL = 'LocalMachineRef0000000' as MachineRef;
const MINI = 'MiniMachineRef00000000' as MachineRef;
const SESSION = 'app-session-lark-91' as AppSessionId;
const UNHELD = 'c0ffee11d00d4e5fa6b7c8d9e0f1a2b3';
/** What the copy of "Open externally" sends today when it proves a text file, and nothing else. */
const SENT = ['appSessionId', 'path', 'offset', 'length', 'hash'];

type FrameAnswer = CommandOutput<'layout.frameFile'>;
type Ready = Extract<FrameAnswer, { status: 'ready' }>;
type Answer<T> = { ok: true; value: T } | { ok: false; error: IpcError };

const dirs: string[] = [];
const services: FilesService[] = [];
const stops: Array<() => void> = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) stop();
  for (const service of services.splice(0)) service.dispose();
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});
const scratch = async (prefix: string) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
};

/** This Mac's files service over a session whose folder is `root`, as main's raw reads reach it; what it was asked, as whom. */
function serviceRead(root: string): RawRead & { asked: Array<{ input: FilesReadInput; as: ClientRef }> } {
  const files = createFilesService({ records: (id) => (id === SESSION ? { directory: root, additionalDirectories: [], worktree: null } : null) });
  services.push(files);
  const asked: Array<{ input: FilesReadInput; as: ClientRef }> = [];
  const read: RawRead = async (input, as) => {
    asked.push({ input, as });
    try {
      return { ok: true, value: await files.read(input) };
    } catch (error) {
      return { ok: false, error: ipcError('invalid_input', (error as Error).message) };
    }
  };
  return Object.assign(read, { asked });
}

/** Another machine whose `files.read` is the real files service; each call it was sent, the `n`th held by `before[n]`. */
function machine(before: Record<number, () => Promise<void>> = {}) {
  const files = createFilesService({ records: () => null });
  services.push(files);
  const calls: Array<{ name: string; input: Record<string, unknown> }> = [];
  const link = {
    machine: MINI,
    name: 'mini',
    call: async (name: string, input: { path: string; offset?: number; length?: number; hash?: boolean }) => {
      calls.push({ name, input });
      await before[calls.length]?.();
      return { ok: true, output: await files.readResolved({ path: input.path, ...(input.offset !== undefined && { offset: input.offset }), ...(input.length !== undefined && { length: input.length }), ...(input.hash !== undefined && { hash: input.hash }) }) };
    },
  } as unknown as RemoteLink;
  return { link, calls };
}

/** Main's file frames over a session folder of this Mac, and `link` for the machine MINI. */
async function lab(options: { link?: RemoteLink; read?: RawRead } = {}) {
  const userData = await scratch('maws-file-frames-profile-');
  const root = await scratch('maws-file-frames-session-');
  const read = options.read ?? serviceRead(root);
  const registered = new Map<string, (input: unknown, context: { client: ClientRef; target: MachineRef }) => unknown>();
  const pages = new Map<string, { id: number; live: boolean; sent: Array<{ name: string; payload: { token: string } }> }>();
  const logged: string[] = [];
  const sinks: FileHandle[] = [];
  const deps: FileFramesDeps = {
    local: LOCAL,
    read,
    copy: async (to, source, sink, max, copyOptions) => {
      sinks.push(sink);
      return to === MINI && options.link ? fetchInto(options.link, source, sink, max, (line) => void logged.push(line), copyOptions) : null;
    },
    page: (client) => {
      const page = pages.get(client.id);
      return page?.live ? { id: page.id, send: (name, payload) => void page.sent.push({ name, payload }) } : null;
    },
    userData: () => userData,
    register: ((name: string, handler: (input: unknown, context: { client: ClientRef; target: MachineRef }) => unknown) => void registered.set(name, handler)) as unknown as FileFramesDeps['register'],
    log: (line) => void logged.push(line),
  };
  const started = startFileFrames(deps);
  stops.push(() => started.stop());
  /** An app page whose web contents' id is `id`, live until it ends. */
  const pageOf = (id: number): EndableClientRef => {
    const ref = endableClientRef(`page:${id}.1`);
    const page = { id, live: true, sent: [] as Array<{ name: string; payload: { token: string } }> };
    pages.set(ref.id, page);
    ref.onGone(() => void (page.live = false));
    return ref;
  };
  /** A command as the router answers it: the handler's value, or its failure's IpcError. */
  const call = async <T>(name: string, input: unknown, client: ClientRef, target: MachineRef = LOCAL): Promise<Answer<T>> => {
    const handler = registered.get(name);
    if (!handler) throw new Error(`${name} is not registered`);
    try {
      return { ok: true, value: (await handler(input, { client, target })) as T };
    } catch (error) {
      return { ok: false, error: thrownError(error) };
    }
  };
  const frameFile = (path: string, client: ClientRef, target: MachineRef = LOCAL) => call<FrameAnswer>('layout.frameFile', { appSessionId: SESSION, path }, client, target);
  const ready = async (path: string, client: ClientRef, target: MachineRef = LOCAL): Promise<Ready> => {
    const answer = await frameFile(path, client, target);
    if (!answer.ok || answer.value.status !== 'ready') throw new Error(`not ready: ${JSON.stringify(answer)}`);
    return answer.value;
  };
  const get = async (url: string, init?: RequestInit) => (await started.responder(new Request(url, init)))!;
  const copies = () => readdir(join(userData, FRAME_COPIES_DIR)).catch((error: NodeJS.ErrnoException) => (error.code === 'ENOENT' ? [] : Promise.reject(error)));
  const sentTo = (client: ClientRef) => pages.get(client.id)!.sent;
  return { started, root, userData, read, logged, sinks, pageOf, call, frameFile, ready, get, copies, sentTo };
}

describe('layout.frameFile on this Mac', () => {
  it('reads the file’s head once, raw, as the asking page, and its token serves the file to that page’s web contents', async () => {
    const l = await lab();
    const bytes = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(FRAME_HEAD_BYTES * 2, 0x20)]);
    const path = join(l.root, 'ledger.pdf');
    await writeFile(path, bytes);
    const owner = l.pageOf(7);
    const answer = await l.ready(path, owner);
    expect(answer).toStrictEqual({ status: 'ready', token: answer.token, url: frameUrl(answer.token, 'ledger.pdf'), framed: 'pdf' });
    expect(answer.token).toMatch(FRAME_TOKEN);
    expect((l.read as ReturnType<typeof serviceRead>).asked).toStrictEqual([{ input: { appSessionId: SESSION, path, offset: 0, length: FRAME_HEAD_BYTES, raw: true, named: true }, as: owner }]);
    expect(l.started.tokens.ownerOf(answer.token)).toBe(7);
    const served = await l.get(answer.url);
    expect(served.status).toBe(200);
    expect(served.headers.get('content-type')).toBe('application/pdf');
    expect(served.headers.get('content-security-policy')).toBeNull();
    expect(Buffer.from(await served.arrayBuffer()).equals(bytes)).toBe(true);
    // a video's token carries the store's frame policy, fixed at issue
    await writeFile(join(l.root, 'clip.webm'), Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]));
    const clip = await l.ready(join(l.root, 'clip.webm'), owner);
    expect(clip.framed).toBe('video');
    expect((await l.get(clip.url)).headers.get('content-security-policy')).toBe(STORE_FRAME_CSP);
  });

  // UX wave U6e arrived with the chain ("What this document assumes of landings in flight"): a frame asked with `agent`
  // reads with it, at the head and at every range its token serves, so the daemon admits each read as the tab's own
  it('a frame asked with agent reads with agent, its head and every range its token serves; one asked without reads without', async () => {
    const l = await lab();
    const path = join(l.root, 'ledger.pdf');
    await writeFile(path, Buffer.from('%PDF-1.4\ninvented\n'));
    const owner = l.pageOf(7);
    const asked = await l.call<FrameAnswer>('layout.frameFile', { appSessionId: SESSION, path, agent: true }, owner);
    if (!asked.ok || asked.value.status !== 'ready') throw new Error(`not ready: ${JSON.stringify(asked)}`);
    expect((await l.get(asked.value.url)).status).toBe(200);
    const reads = (l.read as ReturnType<typeof serviceRead>).asked.map(({ input }) => input);
    expect(reads.length).toBeGreaterThanOrEqual(2);
    for (const input of reads) expect(input).toMatchObject({ appSessionId: SESSION, path, raw: true, named: true, agent: true });
    const before = reads.length;
    const plain = await l.ready(path, owner);
    expect((await l.get(plain.url)).status).toBe(200);
    const after = (l.read as ReturnType<typeof serviceRead>).asked.slice(before).map(({ input }) => input);
    expect(after.length).toBeGreaterThanOrEqual(2);
    for (const input of after) expect(input).not.toHaveProperty('agent');
  });

  it('answers unserved for a daemon that answers no identity or text, and unframed for a type no frame draws', async () => {
    const plain = (extra: Partial<FilesReadOutput>): RawRead => async () => ({ ok: true, value: { encoding: 'base64', content: '', bytes: 10, offset: 0, length: 0, truncated: true, mime: 'application/pdf', hash: null, utf8: null, ...extra } });
    const older = await lab({ read: plain({}) }); // a daemon that does not know `raw` drops it and answers the plain read
    const issue = vi.spyOn(older.started.tokens, 'issue');
    expect(await older.frameFile('/w/invented/ledger.pdf', older.pageOf(7))).toEqual({ ok: true, value: { status: 'row', why: 'unserved' } });
    const text = await lab({ read: plain({ encoding: 'utf8', mime: 'text/html', identity: '1:2:10:3:4' }) });
    expect(await text.frameFile('/w/invented/notes.html', text.pageOf(7))).toEqual({ ok: true, value: { status: 'row', why: 'unserved' } });
    const l = await lab();
    await writeFile(join(l.root, 'notes.txt'), 'plain invented words');
    expect(await l.frameFile(join(l.root, 'notes.txt'), l.pageOf(7))).toEqual({ ok: true, value: { status: 'row', why: 'unframed' } });
    expect(issue).not.toHaveBeenCalled();
  });

  it('frameFile refuses a path the files service refuses, with its words', async () => {
    const l = await lab();
    const outside = await scratch('maws-file-frames-outside-');
    await writeFile(join(outside, 'ledger.pdf'), '%PDF-1.4 invented');
    const issue = vi.spyOn(l.started.tokens, 'issue');
    for (const path of [join(outside, 'ledger.pdf'), join(l.root, 'nothing-here.pdf')]) {
      const direct = await l.read({ appSessionId: SESSION, path, offset: 0, length: FRAME_HEAD_BYTES, raw: true, named: true }, l.pageOf(9));
      expect(direct.ok, path).toBe(false);
      expect(await l.frameFile(path, l.pageOf(7))).toEqual(direct);
    }
    expect(issue).not.toHaveBeenCalled();
  });
});

describe('layout.frameFile for another machine', () => {
  it('frameFile for another machine sends that machine nothing but the copy’s pages', async () => {
    const { link, calls } = machine();
    const l = await lab({ link });
    const bytes = Buffer.from(Array.from({ length: REMOTE_READ_PAGE_BYTES + 4096 }, (_, i) => i % 251));
    const path = join(l.root, 'ledger.pdf');
    await writeFile(path, bytes);
    const owner = l.pageOf(7);
    const answer = await l.ready(path, owner, MINI);
    expect(answer).toStrictEqual({ status: 'ready', token: answer.token, url: frameUrl(answer.token, 'ledger.pdf'), framed: 'pdf' });
    expect(calls.length).toBeGreaterThan(1);
    for (const { name, input } of calls) {
      expect(name).toBe('files.read');
      expect(input).toMatchObject({ appSessionId: SESSION, path, hash: true });
      expect(Object.keys(input).filter((key) => !SENT.includes(key))).toEqual([]);
    }
    expect((l.read as ReturnType<typeof serviceRead>).asked).toEqual([]); // this Mac's daemon is asked nothing for it
    const sent = calls.length;
    const served = await l.get(answer.url);
    expect(Buffer.from(await served.arrayBuffer()).equals(bytes)).toBe(true);
    expect(calls).toHaveLength(sent); // served from the copy, not from the machine
    expect(await l.copies()).toEqual([]);
    expect(l.logged.filter((line) => line.includes(path) || line.includes(answer.token))).toEqual([]);
    // the page's end releases its token and closes the copy, which has no name: the copy's end
    (owner as EndableClientRef).end();
    expect((await l.get(answer.url)).status).toBe(404);
    await vi.waitFor(() => expect(l.sinks[0]!.fd).toBe(-1));
  });

  it('frameFile answers too-large past the copy’s bound, with its descriptor closed', async () => {
    const { link, calls } = machine();
    const l = await lab({ link });
    const path = join(l.root, 'long take.mp4');
    const handle = await open(path, 'w');
    await handle.truncate(REMOTE_COPY_MAX_BYTES + 1); // sparse: nothing of it is written
    await handle.close();
    expect(await l.frameFile(path, l.pageOf(7), MINI)).toEqual({ ok: true, value: { status: 'row', why: 'too-large' } });
    expect(calls).toHaveLength(1);
    expect(l.sinks).toHaveLength(1);
    expect(l.sinks[0]!.fd).toBe(-1);
    expect(await l.copies()).toEqual([]);
  });

  it('at every held point of a copy the copies folder lists no entry: before the first page, between two pages, between two passes, after the answer, after the release', async () => {
    const size = REMOTE_READ_PAGE_BYTES + 4096;
    const looked: Array<[string, string[]]> = [];
    let l: Awaited<ReturnType<typeof lab>> | null = null;
    let path = '';
    const look = (point: string) => async () => void looked.push([point, await l!.copies()]);
    const { link, calls } = machine({
      1: look('before the first page'),
      2: async () => {
        await look('between two pages')();
        await writeFile(`${path}.next`, Buffer.alloc(size, 0x62)); // another file of the same size, put in its place
        await rename(`${path}.next`, path);
      },
      3: look('between two passes'),
    });
    l = await lab({ link });
    path = join(l.root, 'ledger.pdf');
    await writeFile(path, Buffer.alloc(size, 0x61));
    const owner = l.pageOf(7);
    const answer = await l.ready(path, owner, MINI);
    await look('after the answer')();
    expect(calls).toHaveLength(4); // two pages, then both again
    expect(Buffer.from(await (await l.get(answer.url)).arrayBuffer()).equals(Buffer.alloc(size, 0x62))).toBe(true); // one version
    expect(await l.call('layout.releaseFrame', { token: answer.token }, owner)).toEqual({ ok: true, value: undefined });
    await look('after the release')();
    expect(looked).toEqual([
      ['before the first page', []],
      ['between two pages', []],
      ['between two passes', []],
      ['after the answer', []],
      ['after the release', []],
    ]);
    expect((await stat(join(l.userData, FRAME_COPIES_DIR))).mode & 0o777).toBe(0o700);
    await vi.waitFor(() => expect(l!.sinks[0]!.fd).toBe(-1)); // the release closed the copy's descriptor
  });

  // Decision Log 30: a copy is written only when it reaches the size its first page gave
  it('a link that keeps the size and sends no bytes on a later page leads to no token, and an empty file is still issued one', async () => {
    const size = REMOTE_READ_PAGE_BYTES + 4096;
    const calls: Array<Record<string, unknown>> = [];
    const short = {
      machine: MINI,
      name: 'mini',
      call: async (_name: string, input: { offset?: number; length?: number }) => {
        calls.push(input);
        const offset = input.offset ?? 0;
        const length = offset === 0 ? Math.min(input.length ?? size, size) : 0; // the size kept, no hash, then no bytes
        return { ok: true, output: { encoding: 'base64', content: Buffer.alloc(length, 0x61).toString('base64'), bytes: size, offset, length, truncated: true, mime: 'application/pdf', hash: null, utf8: null } };
      },
    } as unknown as RemoteLink;
    const l = await lab({ link: short });
    const issue = vi.spyOn(l.started.tokens, 'issue');
    expect(await l.frameFile('/w/invented/ledger.pdf', l.pageOf(7), MINI)).toEqual({ ok: false, error: ipcError('internal', 'files.read: the file kept changing on machine mini while it was copied') });
    expect(calls).toHaveLength(2 * REMOTE_READ_TRIES);
    expect(issue).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(l.sinks[0]!.fd).toBe(-1));
    expect(await l.copies()).toEqual([]);

    const { link } = machine();
    const there = await lab({ link });
    const empty = join(there.root, 'empty.pdf');
    await writeFile(empty, Buffer.alloc(0));
    expect((await there.ready(empty, there.pageOf(7), MINI)).framed).toBe('pdf'); // a token: the copy of no bytes is whole
  });

  it('an HTML file with no declared charset is issued as text/html; charset=utf-8 and one that declares its own as text/html, on this Mac and from a copy', async () => {
    const bare = '<!doctype html><title>Kassenbuch</title><p>Grüße aus der Werkstatt</p>';
    const declared = '<!doctype html><meta charset="utf-8"><title>Kassenbuch</title><p>Grüße aus der Werkstatt</p>';
    const { link } = machine();
    const l = await lab({ link });
    await writeFile(join(l.root, 'bare.html'), bare);
    await writeFile(join(l.root, 'declared.html'), declared);
    const owner = l.pageOf(7);
    for (const target of [LOCAL, MINI]) {
      const plain = await l.ready(join(l.root, 'bare.html'), owner, target);
      const own = await l.ready(join(l.root, 'declared.html'), owner, target);
      expect([plain.framed, own.framed], target).toEqual(['html', 'html']);
      const a = await l.get(plain.url);
      expect(a.headers.get('content-type'), target).toBe('text/html; charset=utf-8');
      expect(a.headers.get('content-security-policy'), target).toBe(STORE_FRAME_CSP);
      expect(await a.text(), target).toBe(bare);
      const b = await l.get(own.url);
      expect(b.headers.get('content-type'), target).toBe('text/html');
      expect(await b.text(), target).toBe(declared);
    }
  });
});

// M5, decision 14 (the owner's answer to card 2): an HTML file's ready answer says whether its head names files beside
// it, read from the head already read for the charset; never for another kind.
describe('the files beside an HTML page', () => {
  it('an HTML file’s ready answer carries neighbours from its head, on this Mac and from a copy', async () => {
    const { link } = machine();
    const l = await lab({ link });
    await writeFile(join(l.root, 'styled.html'), '<!doctype html><link rel="stylesheet" href="ledger.css"><p>Kassenbuch</p>');
    await writeFile(join(l.root, 'alone.html'), '<!doctype html><style>p { margin: 0 }</style><p>Kassenbuch</p><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">');
    const owner = l.pageOf(7);
    for (const target of [LOCAL, MINI]) {
      const styled = await l.ready(join(l.root, 'styled.html'), owner, target);
      expect(styled, target).toStrictEqual({ status: 'ready', token: styled.token, url: frameUrl(styled.token, 'styled.html'), framed: 'html', neighbours: true });
      const alone = await l.ready(join(l.root, 'alone.html'), owner, target);
      expect(alone, target).toStrictEqual({ status: 'ready', token: alone.token, url: frameUrl(alone.token, 'alone.html'), framed: 'html', neighbours: false });
    }
  });
});

describe('a token’s page', () => {
  it('an issue whose page ended during its admission read, or during its copy, records nothing and closes the copy’s descriptor', async () => {
    // on this Mac: the head's read held while the page reloads
    let readHeld!: () => void;
    let readAsked!: () => void;
    const asked = new Promise<void>((resolve) => (readAsked = resolve));
    const root = await scratch('maws-file-frames-held-');
    await writeFile(join(root, 'ledger.pdf'), '%PDF-1.4 invented');
    const inner = serviceRead(root);
    const read: RawRead = async (input, as) => {
      readAsked();
      await new Promise<void>((resolve) => (readHeld = resolve));
      return inner(input, as);
    };
    const here = await lab({ read });
    const issueHere = vi.spyOn(here.started.tokens, 'issue');
    const reloading = here.pageOf(7);
    const pending = here.frameFile(join(root, 'ledger.pdf'), reloading);
    await asked;
    reloading.end();
    readHeld();
    expect((await pending).ok).toBe(false);
    expect(issueHere.mock.results.filter((result) => typeof result.value !== 'string')).toEqual([]); // no token came of it

    // from another machine: the copy's first page held while the page reloads
    let away: EndableClientRef | null = null;
    const { link } = machine({ 1: async () => away!.end() });
    const there = await lab({ link });
    await writeFile(join(there.root, 'ledger.pdf'), '%PDF-1.4 invented');
    const issueThere = vi.spyOn(there.started.tokens, 'issue');
    away = there.pageOf(8);
    expect((await there.frameFile(join(there.root, 'ledger.pdf'), away, MINI)).ok).toBe(false);
    expect(issueThere.mock.results.filter((result) => typeof result.value !== 'string')).toEqual([]);
    expect(there.sinks[0]!.fd).toBe(-1);
    expect(await there.copies()).toEqual([]);
  });

  it('layout.releaseFrame fails with one sentence for another page’s token and an unknown one, and its owner’s release ends the token’s answers', async () => {
    const l = await lab();
    const path = join(l.root, 'ledger.pdf');
    await writeFile(path, '%PDF-1.4 invented');
    const owner = l.pageOf(7);
    const other = l.pageOf(8);
    const answer = await l.ready(path, owner);
    const refusal = { ok: false, error: ipcError('invalid_input', 'layout.releaseFrame: no frame of this window') };
    expect(await l.call('layout.releaseFrame', { token: answer.token }, other)).toEqual(refusal);
    expect(await l.call('layout.releaseFrame', { token: UNHELD }, owner)).toEqual(refusal);
    expect((await l.get(answer.url)).status).toBe(200); // still its owner's
    expect(await l.call('layout.releaseFrame', { token: answer.token }, owner)).toEqual({ ok: true, value: undefined });
    expect((await l.get(answer.url)).status).toBe(404);
    expect(await l.call('layout.releaseFrame', { token: answer.token }, owner)).toEqual(refusal);
  });

  it('a read that fails for a live token tells its owner’s page alone, with layout.frameFailed', async () => {
    const l = await lab();
    const path = join(l.root, 'ledger.pdf');
    await writeFile(path, '%PDF-1.4 invented');
    const owner = l.pageOf(7);
    const other = l.pageOf(8);
    const mine = await l.ready(path, owner);
    const theirs = await l.ready(path, other);
    await rm(path);
    expect((await l.get(mine.url)).status).toBe(404);
    expect(l.sentTo(owner)).toEqual([{ name: 'layout.frameFailed', payload: { token: mine.token } }]);
    expect(l.sentTo(other)).toEqual([]);
    expect((await l.get(theirs.url)).status).toBe(404);
    expect(l.sentTo(other)).toEqual([{ name: 'layout.frameFailed', payload: { token: theirs.token } }]);
    expect(l.logged.filter((line) => line.includes(mine.token) || line.includes(theirs.token) || line.includes(path))).toEqual([]);
  });
});

// The Task Board's B7 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §34, J5; M4's Proves): a sealed frame's
// document, handed by the asking page, served from memory at its token's one address under the sealed frame's policy
describe('layout.sealedFrame', () => {
  type Sealed = { token: string; url: string };
  // a document with a character of three bytes, so the bytes served are the UTF-8 the page handed and not its code units
  const DOCUMENT = '<!doctype html><meta charset="utf-8"><p>가 sealed frame</p><script>parent.postMessage({ sealedFrame: 1 }, "*")</script>';

  it('answers a token whose one address serves the document byte for byte as UTF-8 HTML under the sealed policy, to its page alone', async () => {
    const l = await lab();
    const owner = l.pageOf(7);
    const answer = await l.call<Sealed>('layout.sealedFrame', { document: DOCUMENT }, owner);
    if (!answer.ok) throw new Error(JSON.stringify(answer));
    const { token, url } = answer.value;
    expect(answer.value).toStrictEqual({ token, url: frameUrl(token, SEALED_FRAME_NAME) });
    expect(url).toBe(`maws-artifact://${token}/frame.html`);
    expect(token).toMatch(FRAME_TOKEN);
    expect(l.started.tokens.ownerOf(token)).toBe(7);
    expect(l.started.tokens.sealedOf(token)).toBe(true);
    const served = await l.get(url);
    expect(served.status).toBe(200);
    expect(served.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(served.headers.get('content-security-policy')).toBe(SEALED_FRAME_POLICY);
    expect(served.headers.get('x-content-type-options')).toBe('nosniff');
    expect(Buffer.from(await served.arrayBuffer()).equals(Buffer.from(DOCUMENT, 'utf8'))).toBe(true);
    expect((await l.get(`maws-artifact://${token}/other.html`)).status).toBe(404); // its one name alone
    expect((l.read as ReturnType<typeof serviceRead>).asked).toEqual([]); // nothing of a session is read for it
    expect(l.logged.filter((line) => line.includes(token))).toEqual([]);
    // a file's token is not sealed
    const path = join(l.root, 'ledger.pdf');
    await writeFile(path, '%PDF-1.4 invented');
    expect(l.started.tokens.sealedOf((await l.ready(path, owner)).token)).toBe(false);
  });

  it('counts against the page’s bound as any token: one past it is refused with main’s words, and another page still has its own', async () => {
    const l = await lab();
    const owner = l.pageOf(7);
    const path = join(l.root, 'ledger.pdf');
    await writeFile(path, '%PDF-1.4 invented');
    await l.ready(path, owner); // a file's token and the sealed ones share the bound
    for (let n = 1; n < FRAME_TOKENS_MAX; n++) expect((await l.call<Sealed>('layout.sealedFrame', { document: DOCUMENT }, owner)).ok).toBe(true);
    expect(await l.call('layout.sealedFrame', { document: DOCUMENT }, owner)).toEqual({ ok: false, error: ipcError('invalid_input', 'layout.sealedFrame: too many file frames in this window') });
    expect((await l.call<Sealed>('layout.sealedFrame', { document: DOCUMENT }, l.pageOf(8))).ok).toBe(true);
  });
});

// The mod client repair's U5 (docs/doperpowers/specs/2026-12-22-mod-client-repair-design.md)
describe('layout.codeFrame', () => {
  type Framed = { token: string; url: string };
  const FILES = [
    { key: 'surface:///hooks/board.tsx', source: 'import { cell } from "surface:///hooks/cell.ts"; export default () => cell("가")' },
    { key: 'surface:///hooks/cell.ts', source: 'export const cell = (text) => text' },
  ];

  it('serves a document and the scripts it runs at the token’s address, each under a policy with no network, and nothing else', async () => {
    const l = await lab();
    const owner = l.pageOf(7);
    const answer = await l.call<Framed>('layout.codeFrame', { files: FILES }, owner);
    if (!answer.ok) throw new Error(JSON.stringify(answer));
    const { token, url } = answer.value;
    const at = (name: string) => `maws-artifact://${token}/${name}`;
    expect(url).toBe(at('frame.html'));
    expect(l.started.tokens.ownerOf(token)).toBe(7);
    expect(l.started.tokens.sealedOf(token), 'no passage to the network').toBe(false);
    const document = await l.get(url);
    expect(document.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(document.headers.get('access-control-allow-origin')).toBeNull();
    const board = await l.get(at('0.js'));
    expect(board.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(board.headers.get('access-control-allow-origin')).toBe('*'); // its worker's origin is none
    expect(await board.text()).toBe(`import { cell } from "${at('1.js')}"; export default () => cell("가")`);
    for (const name of ['frame.html', 'shell.js', 'worker.js', '0.js', '1.js']) {
      const served = await l.get(at(name));
      expect(served.status, name).toBe(200);
      expect(served.headers.get('content-security-policy'), name).toBe(codeFramePolicy(token));
    }
    for (const name of ['2.js', 'hooks/board.tsx', '0.js?x', '']) expect((await l.get(at(name))).status, name).toBe(404);
    expect(await l.call('layout.releaseFrame', { token }, owner)).toEqual({ ok: true, value: undefined });
    for (const name of ['frame.html', '0.js']) expect((await l.get(at(name))).status, name).toBe(404);
  });
});
