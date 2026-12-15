// The transcript index's differential suite, M1b's share (docs/doperpowers/specs/2026-12-12-transcript-index-design.md,
// Design §9, acceptance 3): a follow under the shadow check answers every read from its log and from its index and throws
// on a difference, here over every recorded transcript (whole, and appended in seeded pieces), two readers, the framing,
// chain and outside-the-file cases and a reader that fails, each at three window budgets, the cache at zero (there is
// none before M2); and the shadow check itself. Its other files: reloads and reads (index-differential-reloads), the
// generator (index-differential-generator), the mapping's context (index-differential-mapping); their helpers are
// test/support/index-differential.ts. MAWS_INDEX_SWEEP=1 widens it: every probe transcript, and more generated runs.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import { collectCounts } from '@shared/perf/counters';
import { FIXTURE_DIR, TEST_FIXTURE_DIR, TRANSCRIPT_FIXTURE_DIR } from '../../../test/support/fixtures';
import { assistantRow, compared, coverIndexSources, durationRow, GEN_SESSION, joinLines, linesIn, LONG, LONG_WINDOW, sessionOf, shadowRun, SWEEP, TestReader, userRow, base, withAndWithoutCache } from '../../../test/support/index-differential';
import { seeded, SHADOW_BUDGETS, shadowFollow, walkAnswers } from '../../../test/support/index-shadow';
import { LONG_SESSION } from '../../../test/support/long-transcript';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { Follow, IndexShadowError } from './follow';

coverIndexSources('fixtures');

const jsonl = (dir: string): string[] => readdirSync(dir).filter((name) => name.endsWith('.jsonl')).sort().map((name) => join(dir, name));
const transcriptsIn = (dir: string): string[] => jsonl(dir).filter((file) => /"uuid":/.test(readFileSync(file, 'utf8').slice(0, 4096)));
const RECORDED = jsonl(TRANSCRIPT_FIXTURE_DIR);
const SYNTHETIC = [...transcriptsIn(TEST_FIXTURE_DIR), ...transcriptsIn(join(TEST_FIXTURE_DIR, 'sheet', 'transcripts'))];
// Every transcript the probes recorded (a file of records, not a journal of frames), under any pass's folder
function probeTranscripts(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...probeTranscripts(file));
    else if (entry.name.endsWith('.jsonl')) {
      const text = readFileSync(file, 'utf8');
      const first = text.slice(0, text.indexOf('\n') === -1 ? text.length : text.indexOf('\n')).replace(/^\0+/, '');
      let record: unknown;
      try {
        record = JSON.parse(first);
      } catch {
        continue;
      }
      if (typeof record === 'object' && record !== null && !('direction' in record) && !('seq' in record) && typeof (record as { type?: unknown }).type === 'string' && text.includes('"parentUuid":')) out.push(file);
    }
  }
  return out.sort();
}
const PROBES = probeTranscripts(FIXTURE_DIR);
// every probe transcript under the sweep; otherwise every one outside the UX wave's many, every twentieth of those (so
// the unit lane's run stays short), and the runs that hold shapes no other default case does (a terminal's cron fire,
// the bridge's wake and steer, MAWS's answer envelope beside the person's words, which the split cuts apart), found by
// the U-3 reading
const PROBE_CHOSEN = ['u3-terminal-cron-r1', 'u1c-t-esc-1', 'u3-sminos-r2-bridge', 'u3-sminos-r1-maws', 'u704-end-prompt-first-1'].map((name) => `/uxwave/${name}.transcript.jsonl`);
const PROBE_SAMPLE = SWEEP ? PROBES : PROBES.filter((file, i) => !file.includes('/uxwave/') || i % 20 === 0 || PROBE_CHOSEN.some((chosen) => file.endsWith(chosen)));
const short = (file: string) => file.slice(file.lastIndexOf('/', file.lastIndexOf('/') - 1) + 1);

withAndWithoutCache('the index answers as the log does (the differential suite, M1b)', () => {
  it.each([...RECORDED, ...SYNTHETIC, ...PROBE_SAMPLE].map((file) => [short(file), file]))('%s, whole, at three window budgets', async (_name, file) => {
    const bytes = readFileSync(file);
    for (const window of SHADOW_BUDGETS) {
      const result = await compared(async () => {
        const follow = shadowFollow(new MemoryFileReader(bytes), { sessionId: sessionOf(bytes), window });
        await follow.started;
        expect(follow.state).toBe('following');
        await walkAnswers(follow);
        follow.stop();
      });
      expect(result.diffs).toBe(0);
      expect(result.checks).toBeGreaterThan(0);
    }
  });

  it.each(RECORDED.map((file) => [short(file), file]))('%s, appended in seeded pieces, compared as it grows', async (_name, file) => {
    const bytes = readFileSync(file);
    const random = seeded(bytes.length);
    const window = SHADOW_BUDGETS[0]!;
    const result = await compared(async () => {
      const reader = new MemoryFileReader(bytes.subarray(0, Math.floor(bytes.length * random() * 0.5)));
      const follow = shadowFollow(reader, { sessionId: sessionOf(bytes), window });
      await follow.started;
      let at = reader.size;
      let walks = 0;
      while (at < bytes.length) {
        const piece = 1 + Math.floor(random() * Math.min(bytes.length / 4, 40_000));
        reader.append(bytes.subarray(at, Math.min(bytes.length, at + piece)));
        at += piece;
        await follow.poke();
        if (random() < 0.3 || at >= bytes.length) {
          walks += 1;
          await walkAnswers(follow, { cursors: 30, pages: 20 });
        }
      }
      expect(walks).toBeGreaterThan(0);
      follow.stop();
    });
    expect(result.diffs).toBe(0);
    expect(result.checks).toBeGreaterThan(0);
  });
});

withAndWithoutCache('readers', () => {
  it('two clients paging one follow at once', async () => {
    const result = await compared(async () => {
      const follow = shadowFollow(new MemoryFileReader(LONG), { sessionId: LONG_SESSION, window: LONG_WINDOW });
      await follow.started;
      await Promise.all([walkAnswers(follow), walkAnswers(follow, { cursors: 40 })]);
      follow.stop();
    });
    expect(result.diffs).toBe(0);
    expect(result.checks).toBeGreaterThan(100);
  });
});

withAndWithoutCache('framing', () => {
  const unicode = (n: number) => `prompt ${n}: é 漢字 🙂 ${'ü'.repeat(40)}`;
  const turns = (count: number, from = 1, parent: string | null = null): string[] => {
    const lines: string[] = [];
    for (let n = from; n < from + count; n++) {
      lines.push(userRow(`u${n}`, parent, n * 3, unicode(n)), assistantRow(`a${n}`, `u${n}`, n * 3 + 1, [{ type: 'text', text: `reply ${n} ✓` }]), durationRow(`d${n}`, `a${n}`, n * 3 + 2));
      parent = `d${n}`;
    }
    return lines;
  };

  it('a UTF-8 character split across two reads, at every byte of one, and a torn last line completed later', async () => {
    const bytes = joinLines(turns(6));
    const split = bytes.indexOf(Buffer.from('🙂'), bytes.length / 2);
    const result = await compared(async () => {
      for (let cut = split; cut <= split + 4; cut++) {
        const reader = new MemoryFileReader(bytes.subarray(0, cut));
        const follow = shadowFollow(reader, { sessionId: GEN_SESSION, window: SHADOW_BUDGETS[0] });
        await follow.started;
        await walkAnswers(follow, { cursors: 10 }); // the torn line not read yet
        reader.append(bytes.subarray(cut));
        await follow.poke();
        await walkAnswers(follow, { cursors: 20 });
        follow.stop();
      }
    });
    expect(result.diffs).toBe(0);
    expect(result.checks).toBeGreaterThan(0);
  });

  it('leading NULs before lines: the row and its fingerprint include them', async () => {
    const lines = turns(5).map((line, i) => (i % 2 === 0 ? `\0\0\0${line}` : line));
    expect((await shadowRun(joinLines(lines))).diffs).toBe(0);
  });

  it('a uuid long enough that a bounded page\'s envelope passes its reserve, and a tool use id long and past Latin-1', async () => {
    const long = `u-${'l'.repeat(700)}`;
    const tool = `toolu_${'漢'.repeat(80)}`;
    const lines = [...turns(3), userRow(long, 'd3', 50, 'a prompt under a long uuid'), assistantRow('a-long', long, 51, [{ type: 'tool_use', id: tool, name: 'Read', input: { path: '/work/x', ratio: 0.25 } }]), userRow('r-long', 'a-long', 52, [{ type: 'tool_result', tool_use_id: tool, content: 'read' }]), ...turns(3, 4, 'r-long')];
    const result = await compared(async () => {
      const follow = shadowFollow(new MemoryFileReader(joinLines(lines)), { sessionId: GEN_SESSION, window: SHADOW_BUDGETS[1] });
      await follow.started;
      await walkAnswers(follow, { cursors: 200 });
      // bounded pages before every cursor at many bounds: some window then starts at the long uuid's turn, near full
      for (const event of follow.log) for (let maxBytes = 900; maxBytes < 6000; maxBytes += 97) await follow.snapshot({ before: event.id, maxBytes });
      follow.stop();
    });
    expect(result.diffs).toBe(0);
    expect(result.checks).toBeGreaterThan(0);
  });

  it('an event alone past the hard cap, and a line past the 8 MiB deferral read sealed later', async () => {
    const big = 'x'.repeat(9 * 1024 * 1024);
    const lines = [...turns(2), userRow('u-big', 'd2', 100, `big ${big}`), assistantRow('a-big', 'u-big', 101, [{ type: 'text', text: 'ok' }]), ...turns(2, 3, 'a-big')];
    const bytes = joinLines(lines);
    const bigAt = bytes.indexOf(Buffer.from('big x'));
    const result = await compared(async () => {
      const reader = new TestReader(bytes.subarray(0, bigAt + 8.5 * 1024 * 1024)); // the line torn past the deferral
      const follow = shadowFollow(reader, { sessionId: GEN_SESSION, window: SHADOW_BUDGETS[1] });
      await follow.started;
      reader.inner.append(bytes.subarray(reader.inner.size));
      reader.cut(2); // the sealed line's own read, after the chunk that seals it, meets another file: a reload reads it whole
      await follow.poke();
      expect(follow.log.some((event) => event.id === 'u-big')).toBe(true);
      await walkAnswers(follow, { cursors: 6, pages: 6 });
      follow.stop();
    });
    expect(result.diffs).toBe(0);
    expect(result.checks).toBeGreaterThan(0);
  });
});

withAndWithoutCache('the chain', () => {
  it('a long session with crons, a terminal rewind and a compaction, at three budgets', async () => {
    expect((await shadowRun(LONG, { sessionId: LONG_SESSION })).diffs).toBe(0);
  });

  it('gaps, sidechains, progress rows and lines of no known type', async () => {
    const lines = [
      userRow('u1', null, 1, 'first'),
      assistantRow('a1', 'u1', 2, [{ type: 'text', text: 'one' }]),
      JSON.stringify({ ...base('p1', 'a1', 3), type: 'progress', data: { type: 'hook_progress' } }),
      userRow('u2', 'p1', 4, 'second, parented through a progress row'),
      assistantRow('s1', 'u2', 5, [{ type: 'text', text: 'a sidechain' }], { isSidechain: true, agentId: 'agent-1' }),
      JSON.stringify({ type: 'mystery-record', note: 'no uuid' }),
      assistantRow('a2', 'u2', 6, [{ type: 'text', text: 'two' }]),
      userRow('u3', 'missing-parent', 7, 'a gap before me'),
      assistantRow('a3', 'u3', 8, [{ type: 'text', text: 'three' }]),
    ];
    expect((await shadowRun(joinLines(lines))).diffs).toBe(0);
  });

  it('branch flips that deliver records a second and a third time, an anchored rewind, and a held branch with its re-fold', async () => {
    let pinned = true;
    const own = (record: Record<string, unknown>) => record.entrypoint === 'sdk-ts';
    const head = [userRow('u1', null, 1, 'one'), assistantRow('a1', 'u1', 2, [{ type: 'text', text: 'r1' }]), userRow('u2', 'a1', 3, 'two'), assistantRow('a2', 'u2', 4, [{ type: 'text', text: 'r2' }])];
    const steps = [
      [userRow('x2', 'a1', 5, 'a foreign sibling', { entrypoint: 'cli' })], // held while the session is contested
      'refold',
      [userRow('u3', 'a2', 6, 'back on u2'), assistantRow('a3', 'u3', 7, [{ type: 'text', text: 'r3' }])], // u2, a2 again (@2)
      [assistantRow('y2', 'x2', 8, [{ type: 'text', text: 'on x2' }], { entrypoint: 'cli' })], // x2 again
      [userRow('u4', 'a3', 9, 'back again')], // u2, a2, u3, a3 a third time
      [JSON.stringify({ type: 'last-prompt', leafUuid: 'a1', rewound: true, lastPrompt: '' }), userRow('u5', 'a1', 10, 'after the rewind')],
    ] as const;
    const result = await compared(async () => {
      const reader = new MemoryFileReader(joinLines(head));
      const causes: string[] = [];
      const follow = shadowFollow(reader, { sessionId: GEN_SESSION, window: SHADOW_BUDGETS[0], isOwnRecord: own, pinned: () => pinned, holders: () => 1, onRebuild: (reload) => causes.push(reload.cause) });
      await follow.started;
      for (const step of steps) {
        if (step === 'refold') {
          pinned = false;
          await follow.refold();
          expect(causes).toEqual(['refold']); // the held branch folded in: a reload named for it (§10)
        } else {
          reader.append(joinLines([...step]));
          await follow.poke();
        }
        await walkAnswers(follow, { cursors: 40 });
      }
      expect(follow.log.some((event) => event.id.endsWith('@3'))).toBe(true);
      expect(follow.log.some((event) => event.kind === 'notice.posted')).toBe(true);
      follow.stop();
    });
    expect(result.diffs).toBe(0);
    expect(result.checks).toBeGreaterThan(0);
  });
});

withAndWithoutCache('a reader that fails', () => {
  it('a stat that throws reports the error, at the start, on a poke and on a re-fold, and the follow answers as it stands', async () => {
    const result = await compared(async () => {
      const reader = new TestReader(LONG);
      reader.failStats(1);
      const follow = shadowFollow(reader, { sessionId: LONG_SESSION, window: LONG_WINDOW });
      await follow.started;
      expect(follow.state).toBe('error');
      await walkAnswers(follow, { cursors: 5 });
      await follow.poke();
      expect(follow.state).toBe('following');
      for (const step of [() => follow.poke(), () => follow.refold()]) {
        reader.failStats(1);
        await step();
        expect(follow.state).toBe('error');
        await walkAnswers(follow, { cursors: 10 });
        await follow.poke();
      }
      follow.stop();
    });
    expect(result.diffs).toBe(0);
    expect(result.checks).toBeGreaterThan(0);
  });

  it('every attempt of a sync interrupted: nothing delivered from them, and the next poke reads it through', async () => {
    const result = await compared(async () => {
      const lines = linesIn(LONG);
      const reader = new TestReader(joinLines(lines.slice(0, 20)));
      const follow = shadowFollow(reader, { sessionId: LONG_SESSION, window: LONG_WINDOW });
      await follow.started;
      reader.inner.append(joinLines(lines.slice(20)));
      const before = follow.log.length;
      reader.cut(1, 3); // the read, then each reload's read, as SYNC_ATTEMPTS allows
      await follow.poke();
      expect(follow.log.length).toBe(before);
      await walkAnswers(follow, { cursors: 20 });
      await follow.poke();
      expect(follow.log.length).toBeGreaterThan(before);
      await walkAnswers(follow);
      follow.stop();
    });
    expect(result.diffs).toBe(0);
    expect(result.checks).toBeGreaterThan(0);
  });
});

withAndWithoutCache('outside the file', () => {
  it('the supplied exit, and its re-arming by a holder that came and went, in both orders', async () => {
    for (const order of ['came-then-wrote', 'wrote-then-came'] as const) {
      let holders = 0;
      const lines = [userRow('u1', null, 1, 'one'), assistantRow('a1', 'u1', 2, [{ type: 'text', text: 'r1' }]), durationRow('d1', 'a1', 3)];
      const result = await compared(async () => {
        const reader = new MemoryFileReader(joinLines(lines));
        const follow = shadowFollow(reader, { sessionId: GEN_SESSION, window: SHADOW_BUDGETS[0], holders: () => holders });
        await follow.started; // no holder: the exit is supplied
        await walkAnswers(follow);
        const more = joinLines([userRow('u2', 'd1', 4, 'two'), assistantRow('a2', 'u2', 5, [{ type: 'text', text: 'r2' }])]);
        holders = 1;
        if (order === 'came-then-wrote') {
          await follow.poke(); // a live holder arms the next exit
          reader.append(more);
          await follow.poke();
        } else {
          reader.append(more);
          await follow.poke();
          await follow.poke();
        }
        await walkAnswers(follow);
        holders = 0;
        await follow.refold(); // it went: the exit is supplied again
        await walkAnswers(follow);
        expect(follow.log.filter((event) => event.kind === 'process.exited').length).toBe(2);
        follow.stop();
      });
      expect(result.diffs).toBe(0);
    }
  });
});

withAndWithoutCache('the shadow check itself', () => {
  const MARKED = 'PRIVATE-MARKER-7f3a';
  const marked = joinLines([userRow('u1', null, 1, `a prompt with ${MARKED} in it`), assistantRow('a1', 'u1', 2, [{ type: 'text', text: `${MARKED} again` }]), durationRow('d1', 'a1', 3), userRow('u2', 'd1', 4, 'two'), assistantRow('a2', 'u2', 5, [{ type: 'text', text: 'r2' }])]);
  // the index made to rebuild one occurrence other than it was delivered
  const corrupt = (follow: Follow, id: string) => {
    const index = follow.transcriptIndex!;
    const decode = index.decode.bind(index);
    const at = index.position(id)!;
    index.decode = (p, record) => {
      const event = decode(p, record);
      return p === at ? ({ ...event, at: '2000-01-01T00:00:00.000Z' } as SessionEvent) : event;
    };
  };

  it('throws on a difference in a unit test, naming the read and the event by fixed labels (its position and kind), never an id or the text', async () => {
    const follow = shadowFollow(new MemoryFileReader(marked), { cache: undefined, sessionId: GEN_SESSION });
    await follow.started;
    corrupt(follow, 'u1#1');
    const failure = await follow.snapshot().then(() => null, (error: unknown) => error);
    expect(failure).toBeInstanceOf(IndexShadowError);
    expect((failure as Error).message).toContain('newest window');
    expect((failure as Error).message).toMatch(/\(events \d+: user\.message against user\.message\)/);
    expect((failure as Error).message).not.toContain('u1#1'); // an id a row's uuid makes (the confirming review's R8)
    expect((failure as Error).message).not.toContain(MARKED);
    follow.stop();
  });

  it('in a test launch counts the difference, logs fixed labels only, and serves the log', async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((line: string) => void lines.push(line));
    try {
      const counts = collectCounts();
      const follow = shadowFollow(new MemoryFileReader(marked), { cache: undefined, sessionId: GEN_SESSION, shadow: 'count' });
      await follow.started;
      const served = await follow.snapshot();
      corrupt(follow, 'a1');
      expect(await follow.snapshot()).toEqual(served);
      expect(await follow.seamCursor([])).not.toBeNull();
      const got = counts();
      expect(got['fs.index.shadowChecks']?.n).toBe(3);
      expect(got['fs.index.shadowDiff']?.n).toBe(1);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/\(events \d+: assistant\.block\.complete against assistant\.block\.complete\)/);
      expect(lines.join('\n')).not.toContain(MARKED);
      follow.stop();
    } finally {
      spy.mockRestore();
    }
  });

  it('a history follow whose re-pointing at a reload throws lets its index go and asks to be read again (IX-18 from M2): one line, counted, not ready meanwhile', async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((line: string) => void lines.push(line));
    try {
      const counts = collectCounts();
      const reader = new MemoryFileReader(marked);
      let lost = 0;
      const follow = new Follow({ appSessionId: 'app-shadow' as AppSessionId, agent: null, emit: () => true, quiet: true, index: true, reader, sessionId: GEN_SESSION, onIndexLost: () => void (lost += 1) });
      await follow.started;
      expect(follow.log).toEqual([]); // M2: a history follow holds its index and no log
      follow.transcriptIndex!.reloaded = () => {
        throw new Error('transcript index: a test failure at a reload');
      };
      reader.replace(joinLines([userRow('u1', null, 1, `another prompt ${MARKED}`)]));
      await follow.poke();
      await Promise.resolve();
      expect(follow.state).toBe('following');
      expect(follow.transcriptIndex).toBeNull();
      expect(counts()['fs.index.dropped']?.n).toBe(1);
      expect(lines).toEqual(['[fs] transcript index let go taking an event: Error']); // its class, never its text (B-17)
      expect(lost).toBe(1); // its owner stops it and reads it again (service.test.ts)
      expect(await follow.snapshot()).toEqual({ events: [], complete: false }); // B-12 until then
      follow.stop();
    } finally {
      spy.mockRestore();
    }
  });

  it('in a test launch counts a follow whose index was let go: each read after it checked and differing', async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((line: string) => void lines.push(line));
    try {
      const counts = collectCounts();
      const reader = new MemoryFileReader(marked);
      const follow = shadowFollow(reader, { sessionId: GEN_SESSION, shadow: 'count' });
      await follow.started;
      const index = follow.transcriptIndex!;
      index.add = () => {
        throw new Error('transcript index: a test failure for user.message u3');
      };
      reader.append(joinLines([userRow('u3', 'a2', 6, `three ${MARKED}`)]));
      await follow.poke();
      expect(follow.transcriptIndex).toBeNull();
      await follow.snapshot();
      await follow.seamCursor([]);
      const got = counts();
      expect(got['fs.index.dropped']?.n).toBe(1);
      expect(got['fs.index.shadowChecks']?.n).toBe(2);
      expect(got['fs.index.shadowDiff']?.n).toBe(3); // the drop, then each read
      expect(lines.join('\n')).not.toContain(MARKED);
      follow.stop();
    } finally {
      spy.mockRestore();
    }
  });
});
