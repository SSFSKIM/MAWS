// RW5, "Discovery is not a continuation" (docs/doperpowers/specs/2026-12-20-remote-workstation-design.md): a follow can
// start before its transcript holds anything (a session bound before its first record). Its backfill finds no file, or
// none of it, and ends, so "nothing read" is not yet "nothing before the seam": a file written since may be under a
// read, or not looked at yet. Until a read of the follower's own, begun after the seam was asked, is through, the seam
// is SEAM_READING at once (a cursor the host issues and the pager asks again), never null, which tells the window that
// no earlier messages exist, and never a wait on the read: the live first page is not held for it. Only the follower's
// queue stats or reads the file, and the look a seam asks for is the owner's poke, behind its agent listing.
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, EventId, MessageUuid, SessionId } from '@shared/graph/ids';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { StoreFixture } from '../../../test/support/store-fixture';
import type { FileReader } from './chain-follower';
import { decodeCheckpoint, type CheckpointResult } from './fold-checkpoint';
import { Follow, FsFileReader, QuietFollow, SEAM_READING } from './follow';
import { FsService } from './service';
import { SubagentReader } from './subagents';
import { DEBOUNCE_MS, type WatchFn } from './watcher';

const sessionId = randomUUID() as SessionId;
const first = randomUUID() as MessageUuid;
const ancestor = randomUUID() as MessageUuid;
const live = randomUUID() as MessageUuid;
const row = (uuid: string, parentUuid: string | null, content: string, session: string = sessionId) =>
  JSON.stringify({ type: 'user', uuid, parentUuid, sessionId: session, cwd: '/fixture', timestamp: '2026-12-20T01:00:00.000Z', message: { role: 'user', content } });
const transcript = `${row(ancestor, null, 'ancestor')}\n${row(live, ancestor, 'live')}\n`;
const texts = (events: readonly SessionEvent[]) => events.flatMap((e) => (e.kind === 'user.message' ? [e.content] : []));
const gate = () => {
  let open!: () => void;
  const shut = new Promise<void>((resolve) => (open = resolve));
  return { shut, open };
};

// A reader whose stats and reads can be held, as a slow disk or a long read holds them; each hold lets go only the calls
// begun under it, and a held stat answers what the file was when it began. `caps`: what the next reads answer at most, in bytes (0: none, as a read of a replaced file answers)
class HeldReader implements FileReader {
  readonly memory = new MemoryFileReader(Buffer.alloc(0), { exists: false });
  private readGate: Promise<void> | null = null;
  private statGate: Promise<void> | null = null;
  readonly reads: number[] = []; // each read's offset, as it began
  stats = 0;
  failReads = 0; // the next reads that reject, as a disk error does
  failStats = 0;
  caps: number[] = [];
  get path() {
    return this.memory.path;
  }
  holdReads(): () => void {
    const held = gate();
    this.readGate = held.shut;
    return () => {
      if (this.readGate === held.shut) this.readGate = null;
      held.open();
    };
  }
  holdStats(): () => void {
    const held = gate();
    this.statGate = held.shut;
    return () => {
      if (this.statGate === held.shut) this.statGate = null;
      held.open();
    };
  }
  async stat() {
    this.stats += 1;
    const sampled = await this.memory.stat();
    if (this.statGate) await this.statGate;
    if (this.failStats > 0) {
      this.failStats -= 1;
      throw new Error('EACCES: the stat was refused');
    }
    return sampled;
  }
  async read(offset: number, length: number) {
    this.reads.push(offset);
    if (this.readGate) await this.readGate;
    if (this.failReads > 0) {
      this.failReads -= 1;
      throw new Error('EIO: the disk refused the read');
    }
    const bytes = await this.memory.read(offset, length);
    const cap = this.caps.shift();
    return cap === undefined ? bytes : bytes.subarray(0, cap);
  }
}

// The service's two follows a seam is asked of: the history's quiet one, and a session's event follow it reuses
const kinds = [
  ['quiet history follow', (reader: FileReader) => new QuietFollow({ appSessionId: 'app-seam' as AppSessionId, sessionId, agent: null, reader, emit: () => true, index: true })],
  ['event follow', (reader: FileReader) => new Follow({ appSessionId: 'app-seam' as AppSessionId, sessionId, agent: null, reader, emit: () => true, index: true })],
] as const;

// What `seamCursor` answers within the turn of the event loop it is asked in: a wait on a read, a stat or a timer is not
// through by then (setImmediate runs once every promise the answer chains on a settled one has)
const promptly = <T>(answer: Promise<T>): Promise<T | 'still waiting'> => Promise.race([answer, new Promise<'still waiting'>((resolve) => setImmediate(() => resolve('still waiting')))]);
const followerOf = (follow: Follow) => (follow as unknown as { follower: { poke(): Promise<void>; settled(): Promise<void> } }).follower;
const pokesOf = (follow: Follow) => vi.spyOn(followerOf(follow), 'poke');
const settledOf = (follow: Follow) => followerOf(follow).settled();
const cursor = (seam: EventId | null | 'still waiting') => typeof seam === 'string' && seam.startsWith('history-seam:');
// The host's ask again for a cursor it issued on SEAM_READING (ipc.ts `beforeReading`); a bare `seamCursor` is a new page's
const again = (follow: Follow) => follow.seamCursor([live], undefined, undefined, 'older');
// The pager on a cursor: asked again after each look until it is answered; how many asks that took. Its own patience is 30
// (older.ts PAGE_RETRIES)
const paged = async (follow: Follow): Promise<{ seam: EventId | null; asks: number }> => {
  for (let asks = 1; asks <= 30; asks++) {
    const seam = await again(follow);
    if (seam !== SEAM_READING) return { seam, asks };
    await settledOf(follow);
  }
  throw new Error('still reading after 30 asks');
};
const before = async (follow: Follow, seam: EventId | null) => texts((await follow.snapshot({ before: seam as EventId })).events);

describe.each(kinds)('RW5: the seam of a %s started before its transcript held anything', (_, make) => {
  let follow: Follow | null = null;
  afterEach(() => {
    follow?.stop();
    follow = null;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('has nothing before the seam while there is no file, or an empty one, once a look of its own is through', async () => {
    const reader = new HeldReader();
    follow = make(reader);
    await follow.started;
    expect(follow.backfillDone).toBe(true);
    for (const file of ['none', 'empty'] as const) {
      if (file === 'empty') reader.memory.append('');
      // asked again and again: each ask is answered at once, and each look ends in none, never reading for ever
      for (let round = 0; round < 2; round++) {
        expect(await promptly(follow.seamCursor([live]))).toBe(SEAM_READING);
        await settledOf(follow);
        expect(await promptly(again(follow))).toBeNull();
        expect(await promptly(again(follow))).toBeNull(); // the cursor's asks all have it; a new page's looks again
      }
    }
  });

  it('never answers a new page with what an earlier look found: a file written since is looked at anew', async () => {
    const reader = new HeldReader();
    follow = make(reader);
    await follow.started;
    expect(await follow.seamCursor([live])).toBe(SEAM_READING);
    await settledOf(follow); // that look found no file, and its cursor's asks were never made
    reader.memory.append(transcript);
    expect(await promptly(follow.seamCursor([live]))).toBe(SEAM_READING);
    await vi.waitFor(async () => expect(cursor(await again(follow!))).toBe(true));
    expect(await before(follow, await again(follow))).toEqual(['ancestor']);
  });

  it('notices a file that appeared since, though nothing told the follow of it: reading, then the real seam', async () => {
    const reader = new HeldReader();
    follow = make(reader);
    await follow.started;
    reader.memory.append(transcript); // listed, and no poke has reached the follow yet
    expect(await follow.seamCursor([live])).toBe(SEAM_READING); // never null: the ancestor is not read yet
    await vi.waitFor(async () => expect(cursor(await again(follow!))).toBe(true));
    expect(await before(follow, await again(follow))).toEqual(['ancestor']);
  });

  it('answers SEAM_READING at once under a held read, with no clock moved, one look shared by every ask', async () => {
    const reader = new HeldReader();
    follow = make(reader);
    await follow.started;
    const release = reader.holdReads();
    reader.memory.append(transcript);
    const poked = follow.poke(); // the service's poke on the listing: a read starts, and is held
    await vi.waitFor(() => expect(reader.reads.length).toBeGreaterThan(0));
    const pokes = pokesOf(follow);
    const stats = reader.stats;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    for (let ask = 0; ask < 5; ask++) expect(await promptly(follow.seamCursor([live]))).toBe(SEAM_READING);
    expect(vi.getTimerCount()).toBe(0); // no wait armed under the answer
    expect(pokes).toHaveBeenCalledTimes(1); // the asks share one look; none piles up behind the held read
    expect(reader.stats).toBe(stats); // and none stats the file beside the follower
    vi.useRealTimers();
    release();
    await poked;
    await vi.waitFor(async () => expect(cursor(await again(follow!))).toBe(true));
    expect(await before(follow, await again(follow))).toEqual(['ancestor']);
  });

  it('stays reading while an earlier read covers only what was there before the ask, until a read of the rest is through', async () => {
    const reader = new HeldReader();
    follow = make(reader);
    await follow.started;
    reader.memory.append(`${row(first, null, 'first')}\n`); // A
    const releaseA = reader.holdReads();
    const poked = follow.poke(); // the service's poke: its stat sees A alone, and its read is held
    await vi.waitFor(() => expect(reader.reads).toEqual([0]));
    const sizeA = reader.memory.size;
    reader.memory.append(`${row(ancestor, first, 'ancestor')}\n${row(live, ancestor, 'live')}\n`); // B, then the launch's own
    expect(await promptly(follow.seamCursor([live]))).toBe(SEAM_READING);
    const releaseB = reader.holdReads(); // the next read, of B, is held; A's is let go alone
    releaseA();
    await poked;
    await vi.waitFor(() => expect(reader.reads.at(-1)).toBe(sizeA));
    // A is read through, and a seam over it alone would put B's ancestor out of reach for good
    for (let ask = 0; ask < 3; ask++) expect(await promptly(again(follow))).toBe(SEAM_READING);
    releaseB();
    await vi.waitFor(async () => expect(cursor(await again(follow!))).toBe(true));
    expect(await before(follow, await again(follow))).toEqual(['first', 'ancestor']);
  });

  it('a read cut short after a few bytes is no read through: reading, never none, until one is', async () => {
    const reader = new HeldReader();
    follow = make(reader);
    await follow.started;
    reader.memory.append(transcript);
    reader.caps = [5, 0, 0, 0, 0]; // five bytes, then reads that answer nothing (a file replaced under the read)
    const answers: Array<EventId | null> = [];
    answers.push(await follow.seamCursor([live]));
    await vi.waitFor(async () => {
      const seam = await again(follow!);
      answers.push(seam);
      expect(cursor(seam)).toBe(true);
    });
    expect(answers).not.toContain(null);
    expect(await before(follow, answers.at(-1)!)).toEqual(['ancestor']);
  });

  it('answers six asks at once under a held stat, sharing one look, and the real seam once it is through', async () => {
    const reader = new HeldReader();
    follow = make(reader);
    await follow.started;
    reader.memory.append(transcript);
    const release = reader.holdStats();
    const stats = reader.stats;
    const pokes = pokesOf(follow);
    const asks = await Promise.all(Array.from({ length: 6 }, () => promptly(follow!.seamCursor([live]))));
    expect(asks).toEqual(Array(6).fill(SEAM_READING));
    expect(pokes).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(reader.stats).toBe(stats + 1)); // the follower's own stat, on its queue, alone
    expect(await promptly(again(follow))).toBe(SEAM_READING);
    release();
    await vi.waitFor(async () => expect(cursor(await again(follow!))).toBe(true));
    expect(await before(follow, await again(follow))).toEqual(['ancestor']);
  });

  // scalpel-4#1: a second page asked while the first one's look already has its sample of the file
  it.each([
    ['an empty file', '', transcript, ['ancestor']],
    ['a short prefix', `${row(first, null, 'first')}\n`, `${row(ancestor, first, 'ancestor')}\n${row(live, ancestor, 'live')}\n`, ['first', 'ancestor']],
  ])('answers a page asked after a look sampled %s only from a look begun after it', async (_file, sampled, written, history) => {
    const reader = new HeldReader();
    follow = make(reader);
    await follow.started;
    reader.memory.append(sampled);
    const pokes = pokesOf(follow);
    const release = reader.holdStats();
    const stats = reader.stats;
    expect(await follow.seamCursor([live])).toBe(SEAM_READING);
    await vi.waitFor(() => expect(reader.stats).toBe(stats + 1)); // the look has its sample, and is held
    reader.memory.append(written);
    const releaseNext = reader.holdStats();
    for (let ask = 0; ask < 3; ask++) expect(await promptly(follow.seamCursor([live]))).toBe(SEAM_READING);
    release();
    await new Promise((resolve) => setTimeout(resolve, 20)); // the first look is through, the next held
    expect(await promptly(again(follow))).toBe(SEAM_READING);
    expect(reader.stats).toBe(stats + 2);
    expect(pokes).toHaveBeenCalledTimes(2); // the later pages share the one look not begun yet
    releaseNext();
    await settledOf(follow);
    const { seam } = await paged(follow);
    expect(cursor(seam)).toBe(true);
    expect(await before(follow, seam)).toEqual(history);
  });

  // scalpel-4#2: bytes are not records
  const meta = `${JSON.stringify({ type: 'mode', mode: 'default', sessionId })}\n`;
  it.each([
    ['its first record', transcript.slice(0, 40), transcript.slice(40)],
    ['its first message, past a line of metadata', `${meta}${transcript.slice(0, 40)}`, transcript.slice(40)],
  ])('reads on over a file that ends half way through %s, and places the seam once it is whole', async (_half, half, rest) => {
    const reader = new HeldReader();
    follow = make(reader);
    await follow.started;
    reader.memory.append(half);
    expect(await follow.seamCursor([live])).toBe(SEAM_READING);
    await settledOf(follow);
    expect(await again(follow)).toBe(SEAM_READING);
    await settledOf(follow);
    reader.memory.append(rest);
    const { seam } = await paged(follow);
    expect(cursor(seam)).toBe(true);
    expect(await before(follow, seam)).toEqual(['ancestor']);
  });

  it('looks at the file when the first read itself ended half way through the first record', async () => {
    const reader = new HeldReader();
    reader.memory.append(transcript.slice(0, 40));
    follow = make(reader);
    await follow.started;
    reader.memory.append(transcript.slice(40));
    expect(await follow.seamCursor([live])).toBe(SEAM_READING);
    await settledOf(follow);
    expect(await before(follow, (await paged(follow)).seam)).toEqual(['ancestor']);
  });

  it('has none before the seam when a first record is never finished, not reading for ever', async () => {
    const reader = new HeldReader();
    follow = make(reader);
    await follow.started;
    reader.memory.append(transcript.slice(0, 40));
    expect(await follow.seamCursor([live])).toBe(SEAM_READING);
    await settledOf(follow);
    expect((await paged(follow)).seam).toBeNull();
  });

  // scalpel-1#7: a look that failed says nothing of what the file holds
  it.each(['failReads', 'failStats'] as const)('looks again after a look that failed (%s), never none, and places the seam', async (fail) => {
    const reader = new HeldReader();
    follow = make(reader);
    await follow.started;
    reader.memory.append(transcript);
    reader[fail] = 2;
    expect(await follow.seamCursor([live])).toBe(SEAM_READING);
    await settledOf(follow);
    const { seam } = await paged(follow);
    expect(cursor(seam)).toBe(true);
    expect(await before(follow, seam)).toEqual(['ancestor']);
  });

  it.each(['failReads', 'failStats'] as const)('has none when every look fails (%s), not reading for ever, and looks again when asked anew', async (fail) => {
    const reader = new HeldReader();
    follow = make(reader);
    await follow.started;
    reader.memory.append(transcript);
    reader[fail] = Infinity;
    expect(await follow.seamCursor([live])).toBe(SEAM_READING);
    await settledOf(follow);
    const { seam, asks } = await paged(follow);
    expect(seam).toBeNull();
    expect(asks).toBeGreaterThan(1);
    expect(await promptly(again(follow))).toBeNull(); // every cursor of those looks has it, with no further look
    reader[fail] = 0;
    expect(await follow.seamCursor([live])).toBe(SEAM_READING);
    await settledOf(follow);
    expect(await before(follow, (await paged(follow)).seam)).toEqual(['ancestor']);
  });

  it('leaves the follower\'s replacement check alone: a seam asked under a held read stats nothing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rw5-seam-'));
    try {
      const path = join(dir, 'transcript.jsonl');
      const file = new FsFileReader(() => path);
      let held: Promise<void> | null = null;
      const answered: number[] = [];
      follow = make({
        path,
        stat: () => file.stat(),
        async read(offset, length) {
          if (held) await held;
          const bytes = await file.read(offset, length);
          answered.push(bytes.length);
          return bytes;
        },
      });
      await follow.started;
      await writeFile(path, transcript);
      const hold = gate();
      held = hold.shut;
      const poked = follow.poke(); // stats the file, and its read is held
      await vi.waitFor(() => expect(answered).toEqual([]));
      await new Promise((resolve) => setTimeout(resolve, 20));
      await writeFile(join(dir, 'next.jsonl'), transcript); // the engine's rewrite: a new inode under the same name
      await rename(join(dir, 'next.jsonl'), path);
      for (let ask = 0; ask < 6; ask++) expect(await promptly(follow.seamCursor([live]))).toBe(SEAM_READING);
      held = null;
      hold.open();
      await poked;
      expect(answered[0]).toBe(0); // the held read met another file than its stat's, and read none of it
      await vi.waitFor(async () => expect(cursor(await again(follow!))).toBe(true));
      expect(await before(follow, await again(follow))).toEqual(['ancestor']);
    } finally {
      follow?.stop();
      follow = null;
      await rm(dir, { recursive: true, force: true });
    }
  });
});

// Through the service, both kinds of follow a seam reads: the session's quiet history follow, and its event follow
describe.each(['history', 'events'] as const)('RW5 through the service: the %s follow of a transcript bound before it held anything', (mode) => {
  const appSessionId = 'app-rw5' as AppSessionId;
  const S = randomUUID() as SessionId;
  let fixture: StoreFixture;
  let service: FsService | null = null;
  let held: Promise<void> | null = null; // while set, a read that begins waits for it
  const reads: number[] = [];
  let projects: ((event: string, filename: string | null) => void) | null = null;
  const journal = async () => [live];
  const seam = (page: 'first' | 'older' = 'older') => service!.historySeam(appSessionId, journal, page);

  beforeEach(async () => {
    fixture = await StoreFixture.create();
    reads.length = 0;
    held = null;
    projects = null;
  });
  afterEach(async () => {
    held = null;
    service?.stop();
    service = null;
    vi.restoreAllMocks();
    await fixture.dispose();
  });

  const start = async () => {
    const watch: WatchFn = (path, _options, listener) => {
      if (path === fixture.paths.projects) projects = listener; // reports only what a test fires
      return Object.assign(new EventEmitter(), { close: () => {} });
    };
    service = new FsService({
      paths: fixture.paths,
      watch,
      emit: () => true,
      openReader(locate) {
        const file = new FsFileReader(locate);
        return {
          get path() {
            return file.path;
          },
          stat: () => file.stat(),
          async read(offset, length) {
            reads.push(offset);
            if (held) await held;
            return file.read(offset, length);
          },
        };
      },
    });
    await service.start();
    return service;
  };
  const hold = () => {
    const shut = gate();
    held = shut.shut;
    return () => {
      if (held === shut.shut) held = null;
      shut.open();
    };
  };
  // the follow the seam reads, made as the window makes it, its first look through on an empty transcript
  const followed = async (fs: FsService) => {
    if (mode === 'events') await fs.eventsSnapshot(appSessionId, null);
    expect(await seam('first')).toBe(SEAM_READING);
    await vi.waitFor(async () => expect(await seam()).toBeNull());
  };

  it('stays reading while the read the listing asked covers only what was there before the ask', async () => {
    const fs = await start();
    const path = await fixture.addTranscript('/fixture', S, []);
    await fs.scan([]);
    await fs.bind([{ sessionId: S, appSessionId }]);
    await followed(fs);
    const releaseA = hold();
    await fixture.appendLines(path, [row(first, null, 'first', S)]); // A
    projects!('change', relative(fixture.paths.projects, path)); // the watcher's poke: A's read starts, and is held
    await vi.waitFor(() => expect(reads.length).toBeGreaterThan(0));
    const readsA = reads.length;
    await fixture.appendLines(path, [row(ancestor, first, 'ancestor', S), row(live, ancestor, 'live', S)]); // B
    expect(await promptly(seam('first'))).toBe(SEAM_READING);
    const releaseB = hold();
    releaseA();
    await vi.waitFor(() => expect(reads.length).toBeGreaterThan(readsA)); // A read through; the next read, of B, held
    for (let ask = 0; ask < 3; ask++) expect(await seam()).toBe(SEAM_READING);
    releaseB();
    await vi.waitFor(async () => expect(cursor(await seam())).toBe(true));
    const page = await fs.eventsSnapshot(appSessionId, null, { before: (await seam()) as EventId }, true);
    expect(texts(page.events)).toEqual(['first', 'ancestor']);
  });

  it('looks at the file behind the agent listing, so a child reported before the parent\'s result keeps its lifecycle', async () => {
    const meta = { agentType: 'general-purpose', description: 'c1', toolUseId: 'toolu_c1', spawnDepth: 1 };
    const agentCall = [
      JSON.stringify({ type: 'assistant', uuid: 'a-toolu_c1', parentUuid: first, sessionId: S, timestamp: '2026-12-20T01:00:01.000Z', message: { id: 'msg-c1', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_c1', name: 'Agent', input: { description: 'c1', prompt: 'do it', subagent_type: 'general-purpose' } }] } }),
      JSON.stringify({ type: 'user', uuid: 'r-toolu_c1', parentUuid: 'a-toolu_c1', sessionId: S, timestamp: '2026-12-20T01:00:02.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_c1', content: 'done' }] } }),
    ];
    const list = SubagentReader.prototype.list;
    let walkHeld: Promise<void> | null = null;
    let walks = 0;
    vi.spyOn(SubagentReader.prototype, 'list').mockImplementation(async function (this: SubagentReader, dir: string) {
      walks += 1;
      const wait = walkHeld;
      const agents = await list.call(this, dir);
      await wait;
      return agents;
    });
    const fs = await start();
    const path = await fixture.addTranscript('/fixture', S, []);
    await fs.scan([]);
    await fs.bind([{ sessionId: S, appSessionId }]);
    await followed(fs);
    await fs.subagents(appSessionId);
    const walk = gate();
    walkHeld = walk.shut;
    const walksBefore = walks;
    const asked = fs.subagents(appSessionId); // a walk read the tree before the child, and is held
    await vi.waitFor(() => expect(walks).toBeGreaterThan(walksBefore));
    const sessionDir = path.slice(0, -'.jsonl'.length);
    for (const [rel, content] of [['subagents/agent-c1.jsonl', `${row('u-c1', null, 'do c1', S)}\n`], ['subagents/agent-c1.meta.json', meta]] as const) {
      await fixture.addSidecar(S, rel, content);
      projects!('change', relative(fixture.paths.projects, join(sessionDir, rel))); // gathered behind the held walk
    }
    await new Promise((resolve) => setTimeout(resolve, DEBOUNCE_MS * 2));
    await fixture.appendLines(path, [row(first, null, 'first', S), ...agentCall]); // never reported: the seam's look reads it
    expect(await seam('first')).toBe(SEAM_READING);
    await new Promise((resolve) => setTimeout(resolve, 300)); // a look that skipped the listing has read the result by now
    walkHeld = null;
    walk.open();
    await asked;
    await vi.waitFor(async () => expect(cursor(await seam())).toBe(true), { timeout: 3_000 });
    const page = await fs.eventsSnapshot(appSessionId, null, {}, true);
    expect(page.events.flatMap((e) => (e.kind === 'subagent.started' || e.kind === 'subagent.finished' ? [`${e.kind} ${e.taskId}`] : []))).toEqual(['subagent.started c1', 'subagent.finished c1']);
  });
});

// The stored transcript index: a follow loaded from its checkpoint holds the file without a sync of its own, so its
// seam is placed at once and asks for no look
describe('RW5: the seam of a follow loaded from a stored index', () => {
  it.each([['unchanged', false], ['grown since', true]])('is placed at the first ask, the file %s', async (_, grown) => {
    const reader = new MemoryFileReader(Buffer.from(grown ? `${row(ancestor, null, 'ancestor')}\n` : transcript));
    const options = { appSessionId: 'app-seam' as AppSessionId, sessionId, agent: null, reader, emit: () => true, index: true as const };
    const saved: CheckpointResult[] = [];
    const source = new QuietFollow({ ...options, checkpoint: { minBytes: 1, report: (result) => saved.push(result) } });
    await source.answerable;
    source.stop();
    const checkpoint = saved[0]!;
    if (checkpoint.kind !== 'checkpoint') throw new Error(`no checkpoint: ${checkpoint.kind}`);
    if (grown) reader.append(Buffer.from(`${row(live, ancestor, 'live')}\n`));
    const follow = new QuietFollow({ ...options, resume: decodeCheckpoint(checkpoint, checkpoint.sections) });
    try {
      await follow.answerable;
      const poke = pokesOf(follow);
      const seam = await follow.seamCursor([live]);
      expect(cursor(seam)).toBe(true);
      expect(poke).not.toHaveBeenCalled();
      expect(await before(follow, seam)).toEqual(['ancestor']);
    } finally {
      follow.stop();
    }
  });
});
