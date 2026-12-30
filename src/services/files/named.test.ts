// The search for a file the transcript names, its memory and its queue (UX wave U6c,
// docs/doperpowers/plans/2026-11-12-ux-wave-U6c-linked-file.md, Interfaces §B and the sequences S4 to S15). Every
// transcript here is made of invented records, written into a scratch store.
import { cp, open as fsOpen, readFile, readdir, rename, symlink, unlink, writeFile, mkdir, stat, type FileHandle } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { callClass, rowClaim } from '@shared/files/named';
import { SubagentReader } from '../../engine-host/fs/subagents';
import { TEST_FIXTURE_DIR } from '../../../test/support/fixtures';
import { StoreFixture } from '../../../test/support/store-fixture';
import { OPENS_CONFIRMED, WALKED } from '../fs/no-link';
import { createNamedPaths, NAMED_FINGERPRINT_BYTES, NAMED_SCAN_BYTES, NAMED_PATH_MAX, type Naming, type NamedPathsOptions } from './named';

// UX wave U6b-4c (M3): the directories read (`readdir`, which the search over a subagent's transcript walks by), counted
const dirReads = vi.hoisted(() => ({ count: 0 }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, readdir: ((...args: Parameters<typeof actual.readdir>) => ((dirReads.count += 1), actual.readdir(...args))) as typeof actual.readdir };
});

const S = 'app-named' as AppSessionId;
const P = '/work/out/report.md';
const FP = NAMED_FINGERPRINT_BYTES;

// Records in the shapes the engine writes (test/fixtures/transcripts/), invented.
let serial = 0;
const text = (value: string) => ({ type: 'text', text: value });
const assistant = (...content: object[]) => ({ type: 'assistant', uuid: `a-${++serial}`, message: { role: 'assistant', content } });
const call = (id: string, name: string, input: object) => assistant({ type: 'tool_use', id, name, input });
// The person's origin, as the engine writes it on a typed prompt (Decision Log 22: only such a row counts as the person's)
const user = (content: string | object[], extra: object = {}) => ({ type: 'user', uuid: `u-${++serial}`, origin: { kind: 'human' }, message: { role: 'user', content }, ...extra });
const result = (id: string, content: string | object[], extra: object = {}) => user([{ type: 'tool_result', tool_use_id: id, content }], extra);
const filler = (n: number, size = 200) => Array.from({ length: n }, (_, i) => (i % 2 === 0 ? user(`note ${i} ${'x'.repeat(size)}`) : assistant(text(`reply ${i} ${'y'.repeat(size)}`))));
const linkTo = (path: string) => assistant(text(`Wrote [the report](${path}).`));
const lineOf = (record: object) => JSON.stringify(record);
const bytesOf = (records: object[]) => records.reduce((sum, record) => sum + Buffer.byteLength(lineOf(record)) + 1, 0);

let fixture: StoreFixture;
let file: string | null;
type HoldPoint = 'opened' | 'searched' | 'found' | 'walked';
let holds: Partial<Record<HoldPoint, () => Promise<void>>>;
let failRead: ((n: number) => boolean) | null;
const stats = { opens: 0, reads: 0, bytes: 0 };

// fs.open with every read counted, and a read that fails on request
const counting: NonNullable<NamedPathsOptions['open']> = async (path, flags) => {
  const handle = await fsOpen(path, flags);
  stats.opens += 1;
  const read = handle.read.bind(handle) as (buffer: Buffer, offset: number, length: number, position: number) => Promise<{ bytesRead: number; buffer: Buffer }>;
  Object.assign(handle, {
    read: async (buffer: Buffer, offset: number, length: number, position: number) => {
      stats.reads += 1;
      if (failRead?.(stats.reads)) throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' });
      const answer = await read(buffer, offset, length, position);
      stats.bytes += answer.bytesRead;
      return answer;
    },
  });
  return handle;
};
const reset = () => (Object.assign(stats, { opens: 0, reads: 0, bytes: 0 }), (dirReads.count = 0));

function paths(extra: Partial<NamedPathsOptions> = {}) {
  return createNamedPaths({
    transcript: async () => file,
    open: counting,
    hooks: {
      at: async (point) => {
        const hold = holds[point];
        if (!hold) return;
        delete holds[point]; // each hold runs once
        await hold();
      },
    },
    ...extra,
  });
}

async function writeTranscript(records: object[]): Promise<string> {
  file = await fixture.addTranscript('/work/repo', 'engine-session-1', records.map(lineOf));
  return file;
}
// Rewritten in place: the same inode, other bytes.
const rewriteInPlace = (records: object[]) => writeFile(file!, records.map((record) => `${lineOf(record)}\n`).join(''));
const append = (records: object[]) => fixture.appendLines(file!, records.map(lineOf));

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}
// A hold at `point` that says when it is reached and waits for the test's release.
function holdAt(point: HoldPoint, during?: () => Promise<void>) {
  const reached = deferred();
  const release = deferred();
  holds[point] = async () => {
    reached.resolve();
    await release.promise;
    await during?.();
  };
  return { reached: reached.promise, release: release.resolve };
}
const turns = async (n = 20) => {
  for (let i = 0; i < n; i += 1) await new Promise((resolve) => setImmediate(resolve));
};
// An open whose reads answer at once from the file's bytes as they were at the open, with no wait on the file system,
// each read noting `onRead` first: the loop then turns only where the search gives it back (fix round 1, item 4). U6b-4c:
// over the descriptor of a real open with the flags asked, which a subagent's open confirms on Linux.
function instant(onRead: () => void = () => {}): NonNullable<NamedPathsOptions['open']> {
  return async (path, flags) => {
    const opened = await fsOpen(path, flags);
    const bytes = await readFile(path);
    const status = await stat(path, { bigint: true });
    return {
      fd: opened.fd,
      stat: async () => status,
      read: (buffer: Buffer, offset: number, length: number, position: number) => {
        onRead();
        const n = Math.max(0, Math.min(length, bytes.length - position));
        bytes.copy(buffer, offset, position, position + n);
        return Promise.resolve({ bytesRead: n, buffer });
      },
      close: () => opened.close(),
    } as unknown as FileHandle;
  };
}
// A ticker on the loop's check phase: `ticks()` is how many turns it has had since `start`.
function ticker() {
  let count = 0;
  let done = false;
  const tick = () => {
    count += 1;
    if (!done) setImmediate(tick);
  };
  setImmediate(tick);
  return { ticks: () => count, stop: () => void (done = true) };
}

beforeEach(async () => {
  fixture = await StoreFixture.create();
  file = null;
  holds = {};
  failRead = null;
  reset();
});
afterEach(async () => {
  await fixture.dispose();
});

describe('names: what the transcript names', () => {
  // `~` is the home of the machine whose daemon reads the file: the window expands it with that home, and the search takes
  // a `~` link and the path it expands to as one, though the record holds none of the home's own letters
  it('a `~` link names the path under the machine’s home; under another home it names nothing', async () => {
    const home = '/home/user';
    await writeTranscript([...filler(4), assistant(text('Wrote [the notes](~/out/notes.md).')), ...filler(4)]);
    expect(await paths({ home: () => home }).names(S, `${home}/out/notes.md`)).toBe('counted');
    expect(await paths({ home: () => '/Users/me' }).names(S, `${home}/out/notes.md`)).toBe(false);
  });

  it('a name with a quote, a backslash, a space and non-ASCII letters is found', async () => {
    const odd = '/work/out/say "hi" \\x 보고서.md';
    await writeTranscript([...filler(4), assistant(text(`See [it](<${odd}>).`)), ...filler(4)]);
    expect(await paths().names(S, odd)).toBe('counted');
  });

  it('a line longer than the row bound is passed over', async () => {
    const long = assistant(text(`[r](${P}) ${'z'.repeat(9_000)}`));
    await writeTranscript([...filler(2), long, ...filler(2)]);
    expect(await paths({ bounds: { row: 8_000, chunk: 1_000 } }).names(S, P)).toBe(false);
    expect(await paths({ bounds: { row: 10_000, chunk: 1_000 } }).names(S, P)).toBe('counted');
  });

  it('a last line with no end is not read, and is searched once it is whole', async () => {
    await writeTranscript(filler(4));
    await fixture.appendBytes(file!, Buffer.from(lineOf(linkTo(P))));
    const named = paths();
    expect(await named.names(S, P)).toBe(false);
    await fixture.appendBytes(file!, Buffer.from('\n'));
    expect(await named.names(S, P)).toBe('counted');
  });

  it('no transcript, no file, a directory or a locator that throws: not named, and nothing thrown', async () => {
    expect(await paths().names(S, P)).toBe(false);
    expect(stats.opens).toBe(0);
    file = join(fixture.configHome, 'projects', 'nowhere', 'gone.jsonl');
    expect(await paths().names(S, P)).toBe(false);
    file = join(fixture.configHome, 'projects');
    expect(await paths().names(S, P)).toBe(false);
    expect(await paths({ transcript: () => Promise.reject(new Error('index closed')) }).names(S, P)).toBe(false);
  });
});

describe('what a remembered answer costs, and what it rests on (A8)', () => {
  it('after a hit, a later ask reads the naming record’s bytes again and no more', async () => {
    const naming = linkTo(P);
    await writeTranscript([...filler(50), naming, ...filler(5)]);
    const named = paths();
    expect(await named.names(S, P)).toBe('counted');
    reset();
    expect(await named.names(S, P)).toBe('counted');
    expect(stats.bytes).toBe(Buffer.byteLength(lineOf(naming)) + 2); // the line, the byte before and the byte after
  });

  it('after a result-only answer, a counted form written since makes the answer counted, and a record that no longer names drops the memory (S14)', async () => {
    const records = [...filler(50), call('t1', 'mcp__docs__save', {}), result('t1', `Saved to [r](${P})`), ...filler(3)];
    await writeTranscript(records);
    const named = paths();
    expect(await named.names(S, P)).toBe('result');
    await append([linkTo(P)]);
    expect(await named.names(S, P)).toBe('counted');
    await writeTranscript(records);
    const fresh = paths();
    expect(await fresh.names(S, P)).toBe('result');
    const unnamed = { ...result('t1', `Saved to [r](/work/out/rePort.md)`), uuid: (records[51] as { uuid: string }).uuid };
    await rewriteInPlace([...records.slice(0, 51), unnamed, ...records.slice(52)]);
    reset();
    expect(await fresh.names(S, P)).toBe(false);
    expect(stats.bytes).toBeGreaterThan(bytesOf(filler(50))); // the memory dropped: the whole window again
  });

  it('after a miss, only what was written since is searched', async () => {
    await writeTranscript(filler(500));
    const before = (await stat(file!)).size;
    const named = paths({ bounds: { chunk: 4096 } });
    expect(await named.names(S, P)).toBe(false);
    const added = [...filler(5), linkTo(P), ...filler(5)];
    await append(added);
    reset();
    expect(await named.names(S, P)).toBe('counted');
    expect(before).toBeGreaterThan(100_000);
    // what was added, and three fingerprints (the miss's, and the new checkpoint's twice)
    expect(stats.bytes).toBeLessThanOrEqual(bytesOf(added) + 3 * 2 * FP + 2 * 4096);
  });
});

describe('the sequences (S4 to S13)', () => {
  it('S4: growth seen only after the search does not change its answer', async () => {
    await writeTranscript(filler(20));
    const named = paths();
    const held = holdAt('searched', () => append([linkTo(P)]));
    const asked = named.names(S, P);
    await held.reached;
    held.release();
    expect(await asked).toBe(false);
    expect(await named.names(S, P)).toBe('counted');
  });

  // the branch review's finding 5: `/clear` keeps the app session id and binds it to a new transcript; a request made
  // after that never joins a search of the transcript the session had before
  it('a request made after the session is bound to another transcript does not join a search of the old one', async () => {
    const old = await writeTranscript([...filler(4), linkTo(P)]);
    const rebound = await fixture.addTranscript('/work/repo', 'engine-session-2', filler(4).map(lineOf));
    const named = paths({ transcript: async () => file });
    const held = holdAt('opened');
    const before = named.names(S, P);
    await held.reached;
    file = rebound; // the session's transcript is now another file, which does not link the path
    const after = named.names(S, P);
    held.release();
    expect(await before).toBe('counted'); // asked while the session was bound to the old transcript
    expect(await after).toBe(false); // answered as a fresh request is
    expect(await paths({ transcript: async () => rebound }).names(S, P)).toBe(false);
    expect(old).not.toBe(rebound);
  });

  it('S8: a search that fails in the middle names nothing and remembers nothing; the next ask searches again', async () => {
    await writeTranscript([linkTo(P), ...filler(100)]);
    const named = paths({ bounds: { chunk: 2048 } });
    failRead = (n) => n === 3;
    expect(await named.names(S, P)).toBe(false);
    failRead = null;
    reset();
    expect(await named.names(S, P)).toBe('counted');
    expect(stats.bytes).toBeGreaterThan(bytesOf(filler(100))); // the whole transcript searched again
  });

  it('S9: rewritten in place to the same length without the naming record: proven, dropped, searched again, not named', async () => {
    const records = [...filler(10), linkTo(P), ...filler(10)];
    await writeTranscript(records);
    const named = paths();
    expect(await named.names(S, P)).toBe('counted');
    const unnamed = linkTo('/work/out/rePort.md');
    unnamed.uuid = (records[10] as { uuid: string }).uuid;
    const rewritten = [...records.slice(0, 10), unnamed, ...records.slice(11)];
    expect(bytesOf(rewritten)).toBe(bytesOf(records));
    await rewriteInPlace(rewritten);
    expect(await named.names(S, P)).toBe(false);
  });

  it('S12: after a miss, a rewrite that puts the link before the checkpoint fails the fingerprint, and the whole window is searched', async () => {
    const records = [...filler(3), linkTo('/work/out/rePort.md'), ...filler(3)];
    await writeTranscript(records);
    const named = paths();
    expect(await named.names(S, P)).toBe(false);
    await rewriteInPlace([...records.slice(0, 3), { ...linkTo(P), uuid: (records[3] as { uuid: string }).uuid }, ...records.slice(4)]);
    expect(await named.names(S, P)).toBe('counted');
  });

  it('S13: a result added since a miss, whose call is older than the checkpoint, is named once its call is found', async () => {
    await writeTranscript([call('t1', 'mcp__docs__save', { title: 'r' }), call('t2', 'Edit', { file_path: '/work/out/x.md', old_string: 'a', new_string: 'b' }), ...filler(30)]);
    const named = paths({ bounds: { chunk: 1024 } });
    expect(await named.names(S, P)).toBe(false);
    expect(await named.names(S, '/work/out/edited.md')).toBe(false);
    await append([result('t1', `Saved to [r](${P})`), result('t2', 'ok', { toolUseResult: { filePath: '/work/out/edited.md' } })]);
    expect(await named.names(S, P)).toBe('result');
    expect(await named.names(S, '/work/out/edited.md')).toBe('result');
  });
});

describe('the queue (S14, S15)', () => {
  it('S14: one job runs, eight wait, a ninth distinct search is answered at once, and the others are unaffected', async () => {
    const others = Array.from({ length: 8 }, (_, i) => `/work/out/waiting-${i}.md`);
    await writeTranscript([linkTo(P), ...others.map(linkTo), ...filler(10)]);
    const named = paths();
    const held = holdAt('opened');
    const running = named.names(S, P);
    await held.reached;
    const waiting = others.map((path) => named.names(S, path));
    const sameAsWaiting = named.names(S, others[0]!); // joins a waiting job: no new one
    expect(await named.names(S, '/work/out/ninth.md')).toBe(false);
    expect(await named.names('app-other' as AppSessionId, P)).toBe(false); // another session's ask is a distinct job too
    held.release();
    expect(await running).toBe('counted');
    expect(await Promise.all(waiting)).toEqual(others.map(() => 'counted'));
    expect(await sameAsWaiting).toBe('counted');
  });

  it('S15: a running search left by its waiter reads nothing more', async () => {
    await writeTranscript([linkTo(P), ...filler(200)]);
    const named = paths({ bounds: { chunk: 4096 } });
    const controller = new AbortController();
    const held = holdAt('opened');
    const asked = named.names(S, P, controller.signal);
    await held.reached;
    controller.abort();
    expect(await asked).toBe(false);
    reset();
    held.release();
    await turns();
    expect(stats.bytes).toBe(0);
  });

  it('S15: a waiter whose patience runs out is answered not named; the job goes on for those still waiting', async () => {
    await writeTranscript([linkTo(P)]);
    const named = paths({ bounds: { waitMs: 30 } });
    const held = holdAt('opened');
    // Expire just the first waiter while both share the open file. Disk time spends neither waiter's patience.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const impatient = named.names(S, P);
      await held.reached;
      await vi.advanceTimersByTimeAsync(15);
      const patient = named.names(S, P);
      await vi.advanceTimersByTimeAsync(15);
      expect(await impatient).toBe(false);
      held.release();
      expect(await patient).toBe('counted');
      expect(stats.opens).toBe(1);
    } finally {
      held.release();
      vi.useRealTimers();
    }
  });

  // fix round 1, item 4: with reads that answer at once, the loop turns between two reads only if the search gives it
  // back there (a count of turns over real reads also counts the loop turning while a read waits)
  it('gives the event loop back after every read', async () => {
    await writeTranscript([linkTo(P), ...filler(400)]);
    const loop = ticker();
    const at: number[] = []; // the loop's turns at each read
    try {
      expect(await paths({ open: instant(() => at.push(loop.ticks())), bounds: { chunk: 2048 } }).names(S, P)).toBe('counted');
    } finally {
      loop.stop();
    }
    expect(at.length).toBeGreaterThan(20);
    for (let i = 1; i < at.length; i += 1) expect(at[i], `read ${i}`).toBeGreaterThan(at[i - 1]!);
  });

  // Decision Log 24: the rule's meter pauses each time its scan has done 64 KiB of work, and each pause is a turn of the
  // loop at once, not one step among NAMED_CLAIM_STEPS. A row of one long text and one link that does not name the path:
  // its two passes over three million characters pause at least once per 64 KiB of the text. The turns are counted from
  // the moment the transcript is open, so none is the loop turning while the file is read from the disk.
  it('gives the event loop back at every pause of the scan of one long text', async () => {
    const text = `${'x'.repeat(3_000_000)} [r](${P}.bak)`;
    await writeTranscript([assistant({ type: 'text', text })]);
    const loop = ticker();
    let opened = 0;
    holds.opened = async () => void (opened = loop.ticks());
    try {
      expect(await paths({ open: instant(), bounds: { chunk: 8 * 1024 * 1024 } }).names(S, P)).toBe(false);
    } finally {
      loop.stop();
    }
    expect(loop.ticks() - opened).toBeGreaterThanOrEqual(text.length / (64 * 1024));
  });

  // fix round 1, item 3: a request's patience and its signal run from the moment it is made, the locator's wait
  // included; the queue has only what is left; a locator that answers after the request ended queues nothing
  it('a held locator: the request answers not named on time, or at once when its signal ends, and queues nothing', async () => {
    await writeTranscript([linkTo(P)]);
    const located = deferred();
    const named = paths({ transcript: () => located.promise.then(() => file), bounds: { waitMs: 20 } });
    const late = Symbol('still pending');
    const within = (answer: Promise<Naming>, ms: number) => Promise.race([answer, new Promise<typeof late>((done) => setTimeout(() => done(late), ms))]);
    expect(await within(named.names(S, P), 500)).toBe(false);
    const controller = new AbortController();
    const aborted = named.names(S, P, controller.signal);
    controller.abort();
    expect(await within(aborted, 10)).toBe(false);
    located.resolve();
    await turns();
    expect(stats.opens).toBe(0); // neither request queued a job once the locator answered
  });
});

// The search answers what the rule answers record by record, calls resolved, within the bound: generated transcripts,
// a seeded generator so a failure replays.
describe('the search and the rule agree', () => {
  function generator(seed: number) {
    let state = seed >>> 0;
    return () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 2 ** 32;
    };
  }

  it('over generated transcripts', async () => {
    const random = generator(20261113);
    const pick = <T,>(items: T[]) => items[Math.floor(random() * items.length)]!;
    const other = '/work/out/report.md.bak';
    for (let round = 0; round < 120; round += 1) {
      const records: object[] = [];
      const ids: string[] = [];
      const count = 1 + Math.floor(random() * 24);
      for (let i = 0; i < count; i += 1) {
        const id = `toolu_${round}_${i}`;
        const roll = random();
        if (roll < 0.15) {
          ids.push(id);
          records.push(call(id, pick(['mcp__docs__save', 'Edit', 'Write', 'Bash', 'Read']), pick([{ file_path: '/work/out/x.md' }, { file_path: P }, { command: P }])));
        } else if (roll < 0.35 && ids.length > 0) {
          const target = random() < 0.85 ? pick(ids) : `toolu_none_${i}`;
          records.push(pick([result(target, `[r](${P})`), result(target, [text(`[r](${pick([P, other])})`)]), result(target, 'ok', { toolUseResult: { filePath: pick([P, other]) } }), result(target, P)]));
        } else if (roll < 0.45) {
          records.push(pick([linkTo(pick([P, other])), assistant(text(`see ${P}`)), user(`[r](${P})`, { isMeta: true }), user(`open [r](${pick([P, other])})`), user(`<task-notification>\n<summary>[r](${P})</summary>\n</task-notification>`, { origin: { kind: 'task-notification' } })]));
        } else if (roll < 0.55) {
          records.push(pick([{ type: 'api-request', messages: [{ content: `[r](${P})` }] }, { type: 'queue-operation', content: `[r](${P})` }, { type: 'summary', summary: `[r](${P})` }]));
        } else {
          records.push(...filler(1, Math.floor(random() * 300)));
        }
      }
      // what the rule says, record by record: a record that names, or a result whose nearest older call has the class it waits for
      const scan = random() < 0.3 ? Math.floor(bytesOf(records) * random()) : NAMED_SCAN_BYTES;
      const size = bytesOf(records);
      let offset = 0;
      const within = records.map((record) => {
        const start = offset;
        offset += Buffer.byteLength(lineOf(record)) + 1;
        return start >= size - scan;
      });
      // U6e: counted when a record names it by a counted form, else a result when one names it by a result form
      const claims = records.map((record, index) => (within[index] ? rowClaim(record, P) : null));
      const resolved = records.some((_, index) => {
        const claim = claims[index];
        if (!claim || claim.names) return false;
        if (claim.other) return true;
        return claim.pending.some(({ toolUseId, when }) => {
          for (let earlier = index - 1; earlier >= 0 && within[earlier]; earlier -= 1) {
            const found = callClass(records[earlier], toolUseId);
            if (found !== null) return found === when;
          }
          return false;
        });
      });
      const expected = claims.some((claim) => claim?.names === true) ? 'counted' : resolved ? 'result' : false;
      await writeTranscript(records);
      const chunk = 64 + Math.floor(random() * 2048);
      expect(await paths({ bounds: { chunk, scan } }).names(S, P), `round ${round}, chunk ${chunk}, scan ${scan}: ${records.map(lineOf).join('\n')}`).toBe(expected);
    }
  });
});

// UX wave U6b-4c (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4c-markdown-links.md, M3; Interfaces §E, R2 and R4): the
// search over one subagent's transcript, which a follow names by the agent's id. The file is found under the session's
// own transcript folder by reading directories alone, opened with no link on its way, and read by the subagent's rule.
describe('namesInAgent: what one subagent’s transcript names', () => {
  const AGENT = 'a1b2c3';
  const THEIRS = 'app-theirs' as AppSessionId;
  const folderOf = (transcript: string) => transcript.slice(0, -'.jsonl'.length);
  // The conversation a transcript is of (its engine session, the file's name), and the subagent a follow names in it
  const conversationOf = (transcript: string) => basename(transcript, '.jsonl');
  const agent = (id = AGENT, transcript: string | null = file) => ({ id, engineSessionId: transcript === null ? 'engine-session-none' : conversationOf(transcript) });
  const agentFile = (agentId: string, dirs: string[] = [], transcript = file!) => join(folderOf(transcript), 'subagents', ...dirs, `agent-${agentId}.jsonl`);
  // Every record as the engine writes a subagent's: its conversation's id and the agent's own (a record's own keys win)
  async function writeAgent(agentId: string, records: object[], dirs: string[] = [], transcript = file!): Promise<string> {
    const path = agentFile(agentId, dirs, transcript);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, records.map((record) => `${lineOf({ sessionId: conversationOf(transcript), agentId, ...record })}\n`).join(''));
    return path;
  }
  // A subagent's records as the engine writes them (test/fixtures/transcripts/…/subagents/): every one a sidechain and none
  // with an origin; its first `user` record is the prompt its parent wrote
  const sidechain = (record: object) => ({ ...record, isSidechain: true });
  const prompt = (content: string) => sidechain({ type: 'user', uuid: `u-${++serial}`, message: { role: 'user', content } });
  const returned = (id: string, content: string) => sidechain({ type: 'user', uuid: `u-${++serial}`, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } });
  const linking = () => [prompt('Look into the report.'), sidechain(linkTo(P))];
  // Replace `path` by a link to `target`, keeping it beside under another name.
  async function swapForLink(path: string, target: string) {
    await rename(path, `${path}.away`);
    await symlink(target, path);
  }
  // Another session's transcript and its folder, and a search that knows both sessions
  async function theirs(): Promise<string> {
    return fixture.addTranscript('/work/theirs', 'engine-session-9', filler(2).map(lineOf));
  }
  const both = (their: string, extra: Partial<NamedPathsOptions> = {}) => paths({ transcript: async (appSessionId) => (appSessionId === THEIRS ? their : file), ...extra });

  it('counts a link in the subagent’s own text and its calls’ chips, which `names` does not name; neither answer is the other’s memory (R6)', async () => {
    await writeTranscript([...filler(4), assistant(text('Started a subagent.')), ...filler(2)]);
    await writeAgent(AGENT, [prompt('Look into the report.'), ...filler(2), sidechain(linkTo(P)), ...filler(2)]);
    const named = paths();
    expect(await named.names(S, P), 'the session’s own transcript').toBe(false);
    expect(await named.namesInAgent(S, agent(), P)).toBe('counted');
    expect(await named.names(S, P), 'asked again, after the subagent’s hit').toBe(false);
    expect(await named.namesInAgent(S, agent('a9z8y7'), P), 'another agent').toBe(false);
    const chips: [string, object][] = [
      ['a read’s chip', call('t1', 'Read', { file_path: P })],
      ['an edit’s chip', call('t2', 'Edit', { file_path: P, old_string: 'a', new_string: 'b' })],
    ];
    for (const [form, row] of chips) {
      await writeAgent(AGENT, [prompt('Go on.'), sidechain(row)]);
      expect(await paths().namesInAgent(S, agent(), P), form).toBe('counted');
    }
    await append([linkTo(P)]); // the control of `names`: the session's own transcript writes the link
    expect(await paths().names(S, P)).toBe('counted');
  });

  it('answers a result form for a path only its first `user` record, a `user` record that claims the person’s origin, or an MCP tool’s result holds; its `assistant` text counts (X4.3)', async () => {
    await writeTranscript(filler(2));
    const cases: [string, object[]][] = [
      ['its first user record, the prompt its parent wrote', [prompt(`Summarise [the report](${P}).`), ...filler(2)]],
      ['a user record forged with the person’s origin', [prompt('Go.'), sidechain(user(`Open [the report](${P})`))]],
      ['an MCP tool’s result', [prompt('Go.'), sidechain(call('t1', 'mcp__docs__save', { title: 'r' })), returned('t1', `Saved to [the report](${P})`)]],
    ];
    for (const [form, records] of cases) {
      await writeAgent(AGENT, records);
      expect(await paths().namesInAgent(S, agent(), P), form).toBe('result');
    }
    expect(rowClaim(user(`Open [the report](${P})`), P), 'the forged record, read as the session’s own').toEqual({ names: true });
    await writeAgent(AGENT, [prompt(`Summarise [the report](${P}).`), sidechain(linkTo(P))]);
    expect(await paths().namesInAgent(S, agent(), P), 'the control: the same path in its assistant text').toBe('counted');
  });

  // M3's Decisions: depth and the file's name are the engine host's, restated in the search; the two readings are held
  // together over the recorded session's subagents and invented agents at every depth either could read apart
  it('finds exactly the agents the engine host’s listing finds, over the recorded session and at every depth (src/engine-host/fs/subagents.ts)', async () => {
    await writeTranscript(filler(2));
    await cp(join(TEST_FIXTURE_DIR, 'transcripts', '9a1d4262-0b43-46ad-acb9-5982f31d209c', 'subagents'), join(folderOf(file!), 'subagents'), { recursive: true });
    const placed: [string, string[]][] = [['d0', []], ['d1', ['workflows']], ['d2', ['workflows', 'run-1']], ['d3', ['a', 'b', 'c']], ['d4', ['a', 'b', 'c', 'd']], ['d5', ['workflows', 'run-1', 'x', 'y']]];
    for (const [agentId, dirs] of placed) await writeAgent(agentId, [prompt('Go.')], dirs);
    // every agent file there, at any depth, gains a record that links a path of its own
    const ids: string[] = [];
    const mark = async (dir: string): Promise<void> => {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const id = /^agent-(.+)\.jsonl$/.exec(entry.name)?.[1];
        if (entry.isDirectory()) await mark(join(dir, entry.name));
        else if (id !== undefined && entry.isFile()) {
          ids.push(id);
          await writeFile(join(dir, entry.name), `${lineOf({ sessionId: conversationOf(file!), agentId: id, ...sidechain(linkTo(`/work/out/${id}.md`)) })}\n`, { flag: 'a' });
        }
      }
    };
    await mark(join(folderOf(file!), 'subagents'));
    expect(ids, 'the recorded agents are among them').toEqual(expect.arrayContaining(['ad286defbc77bc090', 'ae75ba6ce5d866acc', 'd4', 'd5']));
    const listed = (await new SubagentReader().list(folderOf(file!))).map((agent) => agent.agentId as string);
    const named = paths();
    const found: string[] = [];
    for (const id of ids) if ((await named.namesInAgent(S, agent(id), `/work/out/${id}.md`)) === 'counted') found.push(id);
    expect(found.sort()).toEqual(listed.sort());
    expect(listed.sort()).toEqual(['ad286defbc77bc090', 'ae75ba6ce5d866acc', 'd0', 'd1', 'd2', 'd3']);
  });

  it('reads no subagent’s file reached through a link: the session’s folder, `subagents`, a folder under it, or the file itself; nor one whose folder became a link after the walk found it (X2.9)', async () => {
    const their = await theirs();
    await writeAgent(AGENT, linking(), ['workflows', 'run-1'], their);
    expect(await both(their).namesInAgent(THEIRS, agent(AGENT, their), P), 'the control: their file, under their session').toBe('counted');
    const mine = await writeTranscript(filler(2));
    const subagents = join(folderOf(mine), 'subagents');
    await symlink(folderOf(their), folderOf(mine));
    expect(await both(their).namesInAgent(S, agent(), P), 'the session’s folder a link').toBe(false);
    await unlink(folderOf(mine));
    await mkdir(folderOf(mine));
    await symlink(join(folderOf(their), 'subagents'), subagents);
    expect(await both(their).namesInAgent(S, agent(), P), '`subagents` a link').toBe(false);
    await unlink(subagents);
    await mkdir(subagents);
    await symlink(join(folderOf(their), 'subagents', 'workflows'), join(subagents, 'workflows'));
    expect(await both(their).namesInAgent(S, agent(), P), 'a folder under `subagents` a link').toBe(false);
    await unlink(join(subagents, 'workflows'));
    await mkdir(join(subagents, 'workflows', 'run-1'), { recursive: true });
    await symlink(agentFile(AGENT, ['workflows', 'run-1'], their), agentFile(AGENT, ['workflows', 'run-1']));
    expect(await both(their).namesInAgent(S, agent(), P), 'the file a link').toBe(false);
    await unlink(agentFile(AGENT, ['workflows', 'run-1']));
    await writeAgent(AGENT, linking(), ['workflows', 'run-1']);
    expect(await both(their).namesInAgent(S, agent(), P), 'the control: the same file, reached with no link').toBe('counted');
    // the session's file no longer links the path, theirs does: a way through a link would read theirs
    await writeAgent(AGENT, [prompt('Go.')], ['workflows', 'run-1']);
    holds.found = () => swapForLink(join(subagents, 'workflows'), join(folderOf(their), 'subagents', 'workflows'));
    expect(await both(their).namesInAgent(S, agent(), P), 'a folder on its way swapped for a link after the walk').toBe(false);
    expect(holds.found, 'the walk found the file').toBeUndefined();
  });

  // The branch panel (scalpel-2, finding 1): the walk and the open hand on a path alone, so a regular file renamed into the
  // found file's place between them is what is opened; only records that this agent of this conversation wrote count
  it('counts only records that carry its conversation’s id and the agent’s: a file put in the found file’s place between the walk and the open names nothing (the branch panel)', async () => {
    const their = await theirs();
    await writeTranscript(filler(2));
    const found = await writeAgent(AGENT, [prompt('Go.')]);
    // an agent of the same id in another conversation, and another agent of this one, each linking the path
    const elsewhere = await writeAgent(AGENT, linking(), [], their);
    const sibling = await writeAgent('d9e8f7', linking());
    for (const [what, replacement] of [['another conversation’s agent of the same id', elsewhere], ['another agent of this conversation', sibling]] as const) {
      const copy = `${found}.next`;
      await cp(replacement, copy);
      holds.found = () => rename(copy, found);
      expect(await both(their).namesInAgent(S, agent(), P), what).toBe(false);
      expect(holds.found, `${what}: the walk found the file`).toBeUndefined();
    }
    await writeAgent(AGENT, [prompt('Go.'), { ...sidechain(linkTo(P)), agentId: undefined }]);
    expect(await paths().namesInAgent(S, agent(), P), 'a record with no agent’s id').toBe(false);
    await writeAgent(AGENT, linking());
    expect(await paths().namesInAgent(S, agent(), P), 'the control: its own records').toBe('counted');
  });

  // Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §6): the engine moved the conversation to
  // its background host under a new id; its fork copies none of the old session's subagent files, and an agent running at
  // the move keeps writing its file in the old session's folder, its later records under the new id. A drill-in drawn
  // before the move names the old id; one drawn after, the new. Either is of the session's conversation, its file found
  // in whichever of the chain's folders holds it, and its records under any id of the chain are its own
  it('admits a follow from any id of the session’s chain, finds the agent in the chain’s folders, and reads its records under either id (board 940)', async () => {
    const oldOne = await fixture.addTranscript('/work/repo', 'engine-session-old', filler(2).map(lineOf));
    await writeTranscript(filler(2)); // the current transcript, the successor's
    const chain = async () => ['engine-session-old', 'engine-session-1'];
    const OLD = { id: AGENT, engineSessionId: 'engine-session-old' };
    // the agent's file is in the old session's folder alone; the successor's holds a link to it, as the worker writes one
    const real = await writeAgent(AGENT, [prompt('Look into the report.'), { ...sidechain(linkTo(P)), sessionId: 'engine-session-1' }], [], oldOne);
    await mkdir(join(folderOf(file!), 'subagents'), { recursive: true });
    await symlink(real, agentFile(AGENT));
    expect(await paths({ chain }).namesInAgent(S, OLD, P), 'drawn before the move').toBe('counted');
    expect(await paths({ chain }).namesInAgent(S, agent(), P), 'drawn after it').toBe('counted');
    expect(await paths().namesInAgent(S, OLD, P), 'the control: no chain, a conversation left behind').toBe(false);
    expect(await paths({ chain }).namesInAgent(S, { id: AGENT, engineSessionId: 'engine-session-0' }, P), 'an id not of the chain').toBe(false);
    // a record under an id of no conversation of the chain is not its own
    await writeAgent(AGENT, [prompt('Look into the report.'), { ...sidechain(linkTo(P)), sessionId: 'engine-session-9' }], [], oldOne);
    expect(await paths({ chain }).namesInAgent(S, OLD, P), 'a record of another conversation').toBe(false);
  });

  // Where the open helper walks the folders first (Linux), a folder swapped between its walk and its open is followed by
  // the open, and refused by the descriptor's own path (`confirmOpened`)
  it.runIf(WALKED && OPENS_CONFIRMED)('refuses a folder swapped for a link between the open’s own walk and the open, by the descriptor’s own path (X2.9, Linux)', async () => {
    const their = await theirs();
    await writeAgent(AGENT, linking(), ['workflows', 'run-1'], their);
    await writeTranscript(filler(2));
    await writeAgent(AGENT, [prompt('Go.')], ['workflows', 'run-1']);
    holds.walked = () => swapForLink(join(folderOf(file!), 'subagents', 'workflows'), join(folderOf(their), 'subagents', 'workflows'));
    expect(await both(their).namesInAgent(S, agent(), P)).toBe(false);
    expect(holds.walked, 'the open walked').toBeUndefined();
    expect(await both(their).namesInAgent(THEIRS, agent(AGENT, their), P), 'the control: the file the link leads to names the path').toBe('counted');
  });

  // Interfaces §D, Decision Log 10: a follow keeps its place until its search's call of the transcript locator has
  // settled. `located` is called exactly once, then: when the locator answered, threw, or was never asked, and also
  // after the request itself was answered.
  describe('`located`: once, when the request’s call of the locator has settled', () => {
    it('after the request was answered first: its patience ran out, or its client ended, while the locator was held', async () => {
      await writeTranscript(filler(2));
      await writeAgent(AGENT, linking());
      const locator = deferred();
      const named = paths({ transcript: () => locator.promise.then(() => file), bounds: { waitMs: 20 } });
      const timedOut = vi.fn();
      const ended = vi.fn();
      expect(await named.namesInAgent(S, agent(), P, undefined, timedOut)).toBe(false);
      const client = new AbortController();
      const asked = named.namesInAgent(S, agent(), P, client.signal, ended);
      client.abort();
      expect(await asked).toBe(false);
      expect({ timedOut: timedOut.mock.calls.length, ended: ended.mock.calls.length }, 'answered, the locator still held').toEqual({ timedOut: 0, ended: 0 });
      reset();
      locator.resolve();
      await turns();
      expect({ timedOut: timedOut.mock.calls.length, ended: ended.mock.calls.length }).toEqual({ timedOut: 1, ended: 1 });
      expect({ dirs: dirReads.count, opens: stats.opens }, 'neither queued a search').toEqual({ dirs: 0, opens: 0 });
    });

    it('when the locator rejects, or throws as it is called: not named, and nothing thrown', async () => {
      await writeTranscript(filler(2));
      await writeAgent(AGENT, linking());
      const locators: [string, NamedPathsOptions['transcript']][] = [
        ['rejects', () => Promise.reject(new Error('index closed'))],
        ['throws', () => {
          throw new Error('index closed');
        }],
      ];
      for (const [how, transcript] of locators) {
        const located = vi.fn();
        expect(await paths({ transcript }).namesInAgent(S, agent(), P, undefined, located), how).toBe(false);
        expect(located, how).toHaveBeenCalledTimes(1);
      }
      const located = vi.fn();
      expect(await paths().namesInAgent(S, agent(), P, undefined, located), 'the control').toBe('counted');
      expect(located).toHaveBeenCalledTimes(1);
    });

    it('at once when no locator call is made: a client already ended, a path past NAMED_PATH_MAX', async () => {
      await writeTranscript(filler(2));
      const long = `/work/out/${'d'.repeat(NAMED_PATH_MAX)}.md`;
      await writeAgent(AGENT, [...linking(), sidechain(linkTo(long))]);
      const locate = vi.fn(async () => file);
      const named = paths({ transcript: locate });
      for (const [why, path, signal] of [['ended', P, AbortSignal.abort()], ['too long', long, undefined]] as const) {
        const located = vi.fn();
        expect(await named.namesInAgent(S, agent(), path, signal, located), why).toBe(false);
        expect(located, why).toHaveBeenCalledTimes(1);
      }
      expect(locate).not.toHaveBeenCalled();
      expect(await named.namesInAgent(S, agent(), P), 'the control').toBe('counted');
    });
  });
});
