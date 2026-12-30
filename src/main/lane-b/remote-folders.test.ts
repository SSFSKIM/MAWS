// A folder on another machine as main asks for it (RW9 F1; ./remote-folders.ts), over a link in memory.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endableClientRef, type EndableClientRef } from '@shared/ipc/client';
import type { CommandName } from '@shared/ipc/schema';
import { FakeLink, MINI } from '../../../test/lane-b/fake-link';
import { createRemoteFolders } from './remote-folders';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const BINDING = 'f1.binding';
const DIR = '/Users/me/Code/site';
const flush = () => vi.advanceTimersByTimeAsync(1);

function lab() {
  const link = new FakeLink();
  link.peers = ['rl2.feeds', 'rl2.folders'];
  link.answers.set('folder.watch', () => ({ ok: true, output: { status: 'watching', id: 'site' } }));
  link.answers.set('folder.unwatch', () => ({ ok: true, output: undefined }));
  const told: { path: string; kind: string }[] = [];
  const logs: string[] = [];
  const saves: unknown[] = [];
  let saved: unknown = { ok: true, value: { status: 'ok', hash: 'h' } };
  const folders = createRemoteFolders({
    save: async (_link, fields) => (saves.push(fields), saved as never),
    remote: (machine) => (machine === MINI ? link : null),
    emit: (machine, name, payload) => {
      expect(machine).toBe(MINI);
      told.push((name === 'folder.changed' ? payload : { ...payload, name }) as never);
    },
    log: (line) => void logs.push(line),
  });
  const page = endableClientRef('page-1');
  const feed = () => link.open().find((sub) => sub.request.feed === 'folder');
  return {
    saves, saveAs: (answer: unknown) => void (saved = answer),
    link, folders, told, logs, page, feed,
    subbed: () => feed()!.sink.subbed('snapshot', { epoch: 'folder:boot', seq: 0 }),
    ask: (name: string, input: Record<string, unknown> = {}, client: EndableClientRef = page) => folders.dispatch(link, name as CommandName, { binding: BINDING, ...input }, client),
    sent: () => link.calls.map((call) => call.name),
  };
}

describe('a call', () => {
  it('does not send a bound trust read to a peer that only knows how to start there', async () => {
    const l = lab();
    l.link.peers = [...l.link.peers!, 'rl2.folders.start'];
    expect(await l.ask('folder.trust')).toMatchObject({ ok: false, error: { issues: { refusal: 'not-offered' } } });
    expect(l.sent()).toEqual([]);
    l.link.peers.push('rl2.folders.trust');
    l.link.answers.set('folder.trust', () => ({ ok: true, output: { status: 'refused', reason: 'replaced' } }));
    expect(await l.ask('folder.trust')).toEqual({ ok: true, value: { status: 'refused', reason: 'replaced' } });
    expect(l.sent()).toEqual(['folder.trust']);
  });

  it('goes to a machine that opens folders, and to no other', async () => {
    const l = lab();
    l.link.answers.set('folder.open', () => ({ ok: true, output: { status: 'refused', reason: 'gone' } }));
    expect(await l.ask('folder.open')).toEqual({ ok: true, value: { status: 'refused', reason: 'gone' } });
    l.link.peers = ['rl2.feeds'];
    for (const name of ['folder.open', 'folder.list', 'folder.read', 'folder.watch']) expect(await l.ask(name)).toMatchObject({ ok: false, error: { issues: { refusal: 'not-offered' } } });
    expect(l.sent()).toEqual(['folder.open']);
    expect(l.link.subs).toEqual([]);
  });

  it('refused to someone who isn’t an owner is a refusal like the machine’s own', async () => {
    const l = lab();
    l.link.answers.set('folder.list', () => ({ ok: false, error: { code: 'owners-only' } }));
    expect(await l.ask('folder.list')).toEqual({ ok: true, value: { status: 'refused', reason: 'owners-only' } });
  });

  it('a save goes as an act to a machine that saves in folders, and to no other', async () => {
    const l = lab();
    const input = { path: `${DIR}/a.txt`, content: 'mine', expectedHash: 'a'.repeat(64) };
    expect(await l.ask('folder.write', input)).toMatchObject({ ok: false, error: { message: 'Not saved: update MAWS on mini and try again', issues: { refusal: 'not-offered' } } });
    expect(l.saves).toEqual([]);
    l.link.peers = [...l.link.peers!, 'rl2.folders.write'];
    expect(await l.ask('folder.write', input)).toMatchObject({ ok: true, value: { status: 'ok' } });
    expect(l.saves).toMatchObject([input]);
    l.saveAs({ ok: false, error: { code: 'internal', message: '', issues: { refusal: 'owners-only' } } });
    expect(await l.ask('folder.write', input)).toEqual({ ok: true, value: { status: 'refused', reason: 'owners-only' } });
    expect(l.sent()).toEqual([]);
  });

  it('past the channel is read in pages of one version', async () => {
    const l = lab();
    const text = 'abcdefgh'.repeat(200_000);
    let version = 1;
    let swapAt = 3;
    let calls = 0;
    l.link.answers.set('folder.read', ({ offset = 0, length = text.length }) => {
      calls += 1;
      if (calls === swapAt) version += 1;
      if ((length as number) > 750_000 || calls === 1) return { ok: false, error: { code: 'too-large' } };
      const content = text.slice(offset as number, (offset as number) + (length as number));
      return { ok: true, output: { status: 'read', version: `v${version}`, encoding: 'utf8', content, bytes: text.length, offset, length: content.length, truncated: (offset as number) + content.length < text.length, mime: 'text/plain', hash: null, utf8: null } };
    });
    const read = await l.ask('folder.read', { path: `${DIR}/a.txt`, length: text.length });
    expect(read).toMatchObject({ ok: true, value: { status: 'read', version: 'v2', content: text, truncated: false } });
    expect(l.logs.join('\n')).not.toContain(DIR);

    // a page refused for the folder is the answer
    swapAt = -1;
    calls = 0;
    const answer = l.link.answers.get('folder.read')!;
    l.link.answers.set('folder.read', (input) => (calls === 2 ? { ok: true, output: { status: 'refused', reason: 'replaced' } } : answer(input)));
    expect(await l.ask('folder.read', { path: `${DIR}/a.txt`, length: text.length })).toEqual({ ok: true, value: { status: 'refused', reason: 'replaced' } });
    // a file frame's copy hears it as a failure that says it is the folder's (RW9 F3)
    calls = 0;
    expect(await l.folders.readFile(l.link as never, { binding: 'b', path: `${DIR}/a.txt`, length: text.length })).toMatchObject({ ok: false, error: { issues: { folder: 'replaced' } } });
  });
});

describe('a watch', () => {
  it('waits for its folder’s feed, which closes after the last', async () => {
    const l = lab();
    const first = l.ask('folder.watch', { path: DIR });
    await flush();
    expect(l.sent()).toEqual([]);
    expect(l.feed()!.request).toEqual({ feed: 'folder', folder: BINDING });
    l.subbed();
    expect(await first).toMatchObject({ ok: true, value: { status: 'watching' } });
    await l.ask('folder.watch', { path: `${DIR}/src` });
    expect(l.link.subs).toHaveLength(1);
    l.feed()!.sink.event({ epoch: 'folder:boot', seq: 1 }, { name: 'folder.changed', payload: { id: 'site', path: `${DIR}/b`, kind: 'created' } });
    expect(l.told).toEqual([{ id: 'site', path: `${DIR}/b`, kind: 'created' }]);
    await l.ask('folder.unwatch', { path: DIR });
    await flush();
    expect(l.feed()).toBeDefined();
    await l.ask('folder.unwatch', { path: `${DIR}/src` });
    await flush();
    expect(l.feed()).toBeUndefined();
  });

  it('is made again by its window after the feed opened again', async () => {
    const l = lab();
    const made = l.ask('folder.watch', { path: DIR });
    await flush();
    l.subbed();
    await made;
    l.subbed(); // a new channel
    await flush();
    expect(l.told).toEqual([{ id: 'site', path: DIR, kind: 'invalidated' }]);
    expect(l.sent()).toEqual(['folder.watch', 'folder.unwatch']);
    const again = l.ask('folder.watch', { path: DIR });
    await flush();
    l.subbed();
    expect(await again).toMatchObject({ ok: true });
    expect(l.told).toHaveLength(1);
  });

  it('refused with its feed says why, and asks the machine nothing', async () => {
    const l = lab();
    for (const [ended, reason] of [['owners-only', 'owners-only'], ['removed', 'enrollment']]) {
      const made = l.ask('folder.watch', { path: DIR });
      await flush();
      l.feed()!.sink.ended(ended);
      expect(await made).toEqual({ ok: true, value: { status: 'refused', reason } });
    }
    expect(l.sent()).toEqual([]);
    expect(l.feed()).toBeUndefined();
  });

  it('is told as ended when the feed ends for good', async () => {
    const l = lab();
    const made = l.ask('folder.watch', { path: DIR });
    await flush();
    l.subbed();
    await made;
    l.feed()!.sink.ended('removed');
    await flush();
    expect(l.told).toEqual([{ id: 'site', path: DIR, kind: 'invalidated' }]);
    expect(l.link.open()).toEqual([]);
  });

  it('is given back when its page ends, another page’s kept', async () => {
    const l = lab();
    const other = endableClientRef('page-2');
    const made = l.ask('folder.watch', { path: DIR });
    await flush();
    l.subbed();
    await made;
    await l.ask('folder.watch', { path: DIR }, other);
    l.page.end();
    await flush();
    expect(l.sent().filter((name) => name === 'folder.unwatch')).toHaveLength(1);
    expect(l.feed()).toBeDefined();
    other.end();
    await flush();
    expect(l.sent().filter((name) => name === 'folder.unwatch')).toHaveLength(2);
    expect(l.feed()).toBeUndefined();
    // a page that ended while its watch was being made holds nothing
    const late = endableClientRef('page-3');
    const making = l.ask('folder.watch', { path: DIR }, late);
    await flush();
    late.end();
    l.subbed();
    await making;
    await flush();
    expect(l.sent().filter((name) => name === 'folder.unwatch')).toHaveLength(3);
    expect(l.feed()).toBeUndefined();
  });

  it('waits no longer than its bound for a feed that doesn’t open', async () => {
    const l = lab();
    const made = l.ask('folder.watch', { path: DIR });
    await vi.advanceTimersByTimeAsync(10_001);
    expect(await made).toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
    await flush();
    expect(l.link.open()).toEqual([]); // and it leaves no feed behind
  });

  it('the machine ended is held no more: its feed closes, and watched again it is one watch', async () => {
    const l = lab();
    const made = l.ask('folder.watch', { path: DIR });
    await flush();
    l.subbed();
    await made;
    l.feed()!.sink.event({ epoch: 'folder:boot', seq: 1 }, { name: 'folder.changed', payload: { id: 'site', path: DIR, kind: 'invalidated' } });
    await flush();
    expect(l.told).toEqual([{ id: 'site', path: DIR, kind: 'invalidated' }]);
    expect(l.link.open()).toEqual([]); // nobody watches
    const again = l.ask('folder.watch', { path: DIR });
    await flush();
    l.subbed();
    await again;
    await l.ask('folder.unwatch', { path: DIR });
    await flush();
    expect(l.link.open()).toEqual([]);
  });
});

describe('the watch of a folder’s checkout', () => {
  const STATUS = { repoRoot: DIR, gitDir: `${DIR}/.git`, commonDir: `${DIR}/.git`, isWorktree: false, branch: 'main', head: 'a', upstream: null, remoteUrl: null, ahead: 0, behind: 0, dirty: false, files: [], stashCount: 0, checkedAt: '2026-12-30T00:00:00.000Z' };
  function checkout() {
    const l = lab();
    l.link.peers = ['rl2.feeds', 'rl2.folders', 'rl2.folders.git'];
    l.link.answers.set('folder.git.watch', () => ({ ok: true, output: { status: 'watching', id: 'site', value: STATUS } }));
    l.link.answers.set('folder.git.unwatch', () => ({ ok: true, output: undefined }));
    return l;
  }
  const watched = async (l: ReturnType<typeof lab>) => {
    const made = l.ask('folder.git.watch');
    await flush();
    l.subbed();
    expect(await made).toMatchObject({ ok: true, value: { status: 'watching', id: 'site' } });
  };

  it('is asked only of a machine that reads a folder’s Git', async () => {
    const l = checkout();
    l.link.peers = ['rl2.feeds', 'rl2.folders'];
    for (const name of ['folder.git.watch', 'folder.git.diff', 'folder.git.changesSince', 'folder.git.commitDiff', 'folder.git.branchCommits']) expect(await l.ask(name)).toMatchObject({ ok: false, error: { issues: { refusal: 'not-offered' } } });
    expect(l.sent()).toEqual([]);
    expect(l.link.subs).toEqual([]);
  });

  it('keeps the feed beside the directories’, each given back as its own', async () => {
    const l = checkout();
    await watched(l);
    await l.ask('folder.watch', { path: DIR });
    expect(l.link.subs).toHaveLength(1);
    await l.ask('folder.unwatch', { path: DIR });
    await flush();
    expect(l.feed()).toBeDefined();
    await l.ask('folder.git.unwatch');
    await flush();
    expect(l.feed()).toBeUndefined();
    expect(l.sent()).toEqual(['folder.git.watch', 'folder.watch', 'folder.unwatch', 'folder.git.unwatch']);
  });

  it('is told each status, and that it ended', async () => {
    const l = checkout();
    await watched(l);
    const tell = (payload: unknown) => l.feed()!.sink.event({ epoch: 'folder:boot', seq: 1 }, { name: 'folder.git.changed', payload });
    tell({ id: 'site', status: { nonsense: true }, reason: 'files' });
    expect(l.told).toEqual([]);
    tell({ id: 'site', status: STATUS, reason: 'refs' });
    expect(l.told).toEqual([{ name: 'folder.git.changed', id: 'site', status: STATUS, reason: 'refs' }]);
    tell({ id: 'site', status: null, reason: 'initial' }); // the checkout was replaced
    await flush();
    expect(l.told).toHaveLength(2);
    expect(l.feed()).toBeUndefined();
    await l.ask('folder.git.unwatch'); // nothing is left to give back
    expect(l.sent()).toEqual(['folder.git.watch']);
  });

  it('answers with what was told while its answer was on the way', async () => {
    const l = checkout();
    const later = { ...STATUS, head: 'b', checkedAt: '2026-12-30T00:00:01.000Z' };
    const tells: unknown[] = [{ id: 'another', status: null, reason: 'initial' }, { id: 'site', status: later, reason: 'head' }];
    l.link.answers.set('folder.git.watch', () => {
      for (const payload of tells) l.feed()!.sink.event({ epoch: 'folder:boot', seq: 1 }, { name: 'folder.git.changed', payload });
      return { ok: true, output: { status: 'watching', id: 'site', value: STATUS } };
    });
    const made = l.ask('folder.git.watch');
    await flush();
    l.subbed();
    expect(await made).toMatchObject({ ok: true, value: { value: { head: 'b' } } });
    // told as ended before it was here: asked again, and held once
    const ends = [{ id: 'site', status: null, reason: 'initial' }];
    l.link.answers.set('folder.git.watch', () => {
      for (const payload of ends.splice(0)) l.feed()!.sink.event({ epoch: 'folder:boot', seq: 2 }, { name: 'folder.git.changed', payload });
      return { ok: true, output: { status: 'watching', id: 'site', value: later } };
    });
    expect(await l.ask('folder.git.watch')).toMatchObject({ ok: true, value: { status: 'watching' } });
    expect(l.sent()).toEqual(['folder.git.watch', 'folder.git.watch', 'folder.git.unwatch', 'folder.git.watch']);
    await l.ask('folder.git.unwatch');
    await flush();
    expect(l.feed()).toBeUndefined();
  });

  it('is told as ended by a status larger than the channel carries', async () => {
    const l = checkout();
    await watched(l);
    l.feed()!.sink.event({ epoch: 'folder:boot', seq: 1 }, { omitted: 'too-large', bytes: 5_000_000 });
    await flush();
    expect(l.told).toEqual([{ name: 'folder.git.changed', id: 'site', status: null, reason: 'initial' }]);
    expect(l.sent()).toEqual(['folder.git.watch', 'folder.git.unwatch']);
  });

  it('is made again by its window after a new channel or a feed that ended', async () => {
    const l = checkout();
    await watched(l);
    l.subbed();
    await flush();
    expect(l.told).toEqual([{ name: 'folder.git.changed', id: 'site', status: null, reason: 'initial' }]);
    expect(l.sent()).toEqual(['folder.git.watch', 'folder.git.unwatch']);
    await watched(l);
    l.feed()!.sink.ended('removed');
    await flush();
    expect(l.told).toHaveLength(2);
  });

  it('goes with its page', async () => {
    const l = checkout();
    await watched(l);
    l.page.end();
    await flush();
    expect(l.sent()).toEqual(['folder.git.watch', 'folder.git.unwatch']);
    expect(l.feed()).toBeUndefined();
  });
});
