// The transcript index's differential suite (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, Design §9):
// files that broke the append-only assumption (acceptance 4), reads across and during a reload, and what a read reads
// (acceptance 2's bound on reads, for the sizing steps of index-pages.ts).
import { readdirSync, readFileSync } from 'node:fs';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import { eventBytes, eventUtf8Bytes, type WindowBudget } from '@shared/graph/history-window';
import type { AppSessionId, EventId, MessageUuid, SessionId } from '@shared/graph/ids';
import { TRANSCRIPT_FIXTURE_DIR } from '../../../test/support/fixtures';
import { assistantRow, changedRow, compared, durationRow, GEN_SESSION, sessionOf, coverIndexSources, expectedLost, indexPages, joinLines, linesIn, LONG, LONG_WINDOW, lostOf, reloadsOf, stamp, TestReader, until, userRow, withoutUuid, withAndWithoutCache } from '../../../test/support/index-differential';
import { SHADOW_BUDGETS, shadowFollow, walkAnswers } from '../../../test/support/index-shadow';
import { longTranscript, LONG_SESSION } from '../../../test/support/long-transcript';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { parseLine, type ReloadCause, type RowPlace } from './chain-follower';
import { Follow, type AnswerInfo } from './follow';
import { messageOf, placeAnswer, type HistoryPage, type HistoryRequest, type HistoryView } from './history-answer';
import { NOT_READY, type IndexPages } from './index-pages';

coverIndexSources('reloads');

// The follow's own reads of its index: its pages, and their placement view over every occurrence
const pagesOf = (follow: Follow): IndexPages => (follow as unknown as { indexed: { pagesOf(): IndexPages } }).indexed.pagesOf(); // the follow's own reads (follow-index.ts)
const viewOf = (follow: Follow): HistoryView => (pagesOf(follow) as unknown as { view(count: number): HistoryView }).view(follow.transcriptIndex!.occurrences);
// The occurrences whose sizes were measured
const measured = (follow: Follow): Set<number> => {
  const index = follow.transcriptIndex!;
  return new Set(Array.from({ length: index.occurrences }, (_, p) => p).filter((p) => index.sizesAt(p) !== undefined));
};
// B-6 for the lost: one measured before its loss keeps the sizes of the event the log delivered there; one never measured
// has none, and placement counts it 0. Answers how many of each.
function expectLostSizes(follow: Follow, before: ReadonlySet<number>, lost: readonly number[]): { kept: number; zero: number } {
  const index = follow.transcriptIndex!;
  const view = viewOf(follow);
  let kept = 0;
  for (const p of lost) {
    if (before.has(p)) {
      kept += 1;
      expect(index.sizesAt(p)).toEqual({ json: eventBytes(follow.log[p]!), utf8: eventUtf8Bytes(follow.log[p]!) });
    } else {
      expect(index.sizesAt(p)).toBeUndefined();
      expect([view.sizeOf(p), view.utf8SizeOf(p)]).toEqual([0, 0]);
    }
  }
  return { kept, zero: lost.length - kept };
}

withAndWithoutCache('a file that broke the append-only assumption is reloaded, never mixed (acceptance 4)', () => {
  // a follow of `bytes` asked every answer, or only its newest window (which sizes that window and the turn before it)
  // `reads`: the case is about what a page reads (B-8's check, a read cut short, a read across a reload), so it runs with no
  // page cache: one at its cap would serve the page unread, as the log serves the old content until a read fails
  // `causes`: each reload's cause as the follow reports it outside a wake (§10's `wakes` rebuild), from the walk's end on
  let causes: ReloadCause[] = [];
  const startOn = async (bytes: Buffer, reader: TestReader | MemoryFileReader = new MemoryFileReader(bytes), asked: 'every' | 'newest' = 'every', reads = false) => {
    const follow = shadowFollow(reader, { sessionId: LONG_SESSION, window: LONG_WINDOW, onRebuild: (reload) => causes.push(reload.cause), ...(reads && { cache: undefined }) });
    await follow.started;
    if (asked === 'every') await walkAnswers(follow);
    else await follow.snapshot();
    causes = [];
    return follow;
  };

  it.each(['every', 'newest'] as const)('a replaced file with a row removed and a row changed: the lost set and its sizes exactly, and every answer after compared under its rule (%s answer asked before)', async (asked) => {
    const result = await compared(async () => {
      const reader = new MemoryFileReader(LONG);
      const follow = await startOn(LONG, reader, asked);
      const before = follow.log.length;
      const sized = measured(follow);
      const reloads = reloadsOf(follow);
      const rewritten = changedRow(withoutUuid(LONG, ['a4']), 'a6', 'reply 6', 'REPLY 6');
      reader.replace(rewritten);
      await follow.poke();
      expect(follow.state).toBe('following');
      expect(reloadsOf(follow)).toBe(reloads + 1);
      expect(causes).toEqual(['replaced']);
      const lost = expectedLost(follow, before, LONG, rewritten);
      expect(lost.length).toBeGreaterThan(0);
      expect(lostOf(follow)).toEqual(lost);
      expect(follow.indexReport()!.lost).toBe(lost.length);
      const sizes = expectLostSizes(follow, sized, lost);
      // asked every answer, every lost occurrence was measured; asked the newest window, the old rows' were not
      expect(asked === 'every' ? sizes.zero : sizes.kept).toBe(0);
      await walkAnswers(follow);
      const shown = await indexPages(follow);
      const lostIds = new Set(lost.map((p) => follow.transcriptIndex!.idAt(p)));
      expect(shown.filter((event) => lostIds.has(event.id))).toEqual([]);
      expect(JSON.stringify(shown)).not.toContain('REPLY 6');
      follow.stop();
    });
    expect(result).toMatchObject({ diffs: 0, notReady: 0 });
    expect(result.checks).toBeGreaterThan(0);
  });

  it('a shrunk file: a reload, the rows past the cut lost', async () => {
    const result = await compared(async () => {
      const reader = new MemoryFileReader(LONG);
      const follow = await startOn(LONG, reader);
      const before = follow.log.length;
      const sized = measured(follow);
      const lines = linesIn(LONG);
      const cut = joinLines(lines.slice(0, Math.floor(lines.length * 0.6)));
      const reloads = reloadsOf(follow);
      reader.truncate(cut.length);
      await follow.poke();
      expect(follow.state).toBe('following');
      expect(reloadsOf(follow)).toBe(reloads + 1);
      expect(causes).toEqual(['shrunk']);
      const lost = expectedLost(follow, before, LONG, cut);
      expect(lostOf(follow)).toEqual(lost);
      expect(follow.transcriptIndex!.lost).toBeGreaterThan(0);
      expect(expectLostSizes(follow, sized, lost).zero).toBe(0);
      await walkAnswers(follow);
      follow.stop();
    });
    expect(result).toMatchObject({ diffs: 0, notReady: 0 });
  });

  it('a row rewritten under the same inode, the file no smaller: no stat sees it; the page that reads it fails B-8 and reloads', async () => {
    const result = await compared(async () => {
      const reader = new MemoryFileReader(LONG);
      const follow = await startOn(LONG, reader, 'every', true);
      const before = follow.log.length;
      const sized = measured(follow);
      const rewritten = changedRow(LONG, 'u16', 'prompt 16', 'PROMPT 16'); // the newest turn's prompt
      expect(rewritten.length).toBe(LONG.length);
      const reloads = reloadsOf(follow);
      reader.rewrite(rewritten);
      await follow.poke(); // the same inode and size: nothing is read
      expect(follow.transcriptIndex!.lost).toBe(0);
      expect(reloadsOf(follow)).toBe(reloads);
      expect(await follow.indexSnapshot()).toBeNull(); // the newest window names u16: not ready, and the follower syncs
      await follow.poke(); // after the reload the failure queued
      expect(follow.state).toBe('following');
      expect(reloadsOf(follow)).toBe(reloads + 1);
      expect(causes).toEqual(['changed']); // B-8 failed with the epoch unmoved
      const lost = expectedLost(follow, before, LONG, rewritten);
      expect(lostOf(follow)).toEqual(lost);
      expect(follow.transcriptIndex!.lost).toBeGreaterThan(0);
      expect(expectLostSizes(follow, sized, lost).zero).toBe(0);
      const shown = await indexPages(follow);
      expect(JSON.stringify(shown)).not.toContain('PROMPT 16');
      await walkAnswers(follow);
      follow.stop();
    });
    expect(result).toMatchObject({ diffs: 0, notReady: 0 });
  });

  it('rows removed under the same inode, the file no smaller (a line of no row in their place): the page that reads them fails B-8 and reloads', async () => {
    const result = await compared(async () => {
      const reader = new MemoryFileReader(LONG);
      const follow = await startOn(LONG, reader, 'every', true);
      const before = follow.log.length;
      const sized = measured(follow);
      // the newest turn's reply and its end gone, each line's bytes now a record of no known type and no uuid
      const pad = (line: Buffer) => {
        const shell = JSON.stringify({ type: 'mystery-pad', pad: '' });
        return `${shell.slice(0, -2)}${'x'.repeat(line.length - shell.length)}"}`;
      };
      const rewritten = joinLines(linesIn(LONG).map((line) => (['a16', 'd16'].includes(parseLine(line)?.uuid as string) ? pad(line) : line)));
      expect(rewritten.length).toBe(LONG.length);
      const reloads = reloadsOf(follow);
      reader.rewrite(rewritten);
      await follow.poke(); // the same inode and size: nothing is read
      expect(reloadsOf(follow)).toBe(reloads);
      expect(await follow.indexSnapshot()).toBeNull(); // the newest window names a16: its row fails, and the follower syncs
      await follow.poke();
      expect(follow.state).toBe('following');
      expect(reloadsOf(follow)).toBe(reloads + 1);
      expect(causes).toEqual(['changed']);
      const lost = expectedLost(follow, before, LONG, rewritten);
      expect(lost.map((p) => follow.transcriptIndex!.sourceOf(p))).toEqual(expect.arrayContaining(['a16', 'd16']));
      expect(lostOf(follow)).toEqual(lost);
      expect(expectLostSizes(follow, sized, lost).zero).toBe(0);
      const lostIds = new Set(lost.map((p) => follow.transcriptIndex!.idAt(p)));
      expect((await indexPages(follow)).filter((event) => lostIds.has(event.id))).toEqual([]);
      await walkAnswers(follow);
      follow.stop();
    });
    expect(result).toMatchObject({ diffs: 0, notReady: 0 });
  });

  it('a read cut short: no value taken from it, a reload, and nothing lost (the rows are as they were)', async () => {
    const result = await compared(async () => {
      const reader = new TestReader(LONG);
      const follow = await startOn(LONG, reader, 'every', true);
      const reloads = reloadsOf(follow);
      reader.cut();
      expect(await follow.indexSnapshot()).toBeNull();
      await follow.poke();
      expect(follow.state).toBe('following');
      expect(reloadsOf(follow)).toBe(reloads + 1);
      expect(causes).toEqual(['changed']); // a page's read cut short fails B-8, as a changed row does
      expect(follow.transcriptIndex!.lost).toBe(0);
      await walkAnswers(follow);
      follow.stop();
    });
    expect(result).toMatchObject({ diffs: 0, notReady: 0 });
  });

  it("the follower's own read cut short: the sync reloads, its cause `interrupted`, and nothing is lost", async () => {
    const result = await compared(async () => {
      const lines = linesIn(LONG);
      const head = joinLines(lines.slice(0, lines.length - 10));
      const reader = new TestReader(head);
      const follow = await startOn(head, reader, 'every', true);
      const reloads = reloadsOf(follow);
      reader.inner.append(joinLines(lines.slice(lines.length - 10)));
      reader.cut(); // the catch-up's read of the appended bytes comes back empty
      await follow.poke();
      expect(follow.state).toBe('following');
      expect(reloadsOf(follow)).toBe(reloads + 1);
      expect(causes).toEqual(['interrupted']);
      expect(follow.transcriptIndex!.lost).toBe(0);
      await walkAnswers(follow);
      follow.stop();
    });
    expect(result).toMatchObject({ diffs: 0, notReady: 0 });
  });

  it('two page reads failing on one change queue one reload, not two (invalidate with the epoch they saw)', async () => {
    const result = await compared(async () => {
      const reader = new MemoryFileReader(LONG);
      const follow = await startOn(LONG, reader, 'every', true);
      const reloads = reloadsOf(follow);
      reader.rewrite(changedRow(LONG, 'u16', 'prompt 16', 'PROMPT 16'));
      const [first, second] = await Promise.all([follow.indexSnapshot(), follow.indexSnapshot()]); // both read u16's row
      expect([first, second]).toEqual([null, null]);
      await follow.poke();
      expect(reloadsOf(follow)).toBe(reloads + 1);
      expect(causes).toEqual(['changed']);
      await walkAnswers(follow);
      follow.stop();
    });
    expect(result).toMatchObject({ diffs: 0, notReady: 0 });
  });

  it('a page read across a reload is read once more against the new rows, and compared', async () => {
    const result = await compared(async () => {
      const reader = new TestReader(LONG);
      const follow = await startOn(LONG, reader, 'every', true);
      // the same rows at other offsets: a silent record removed near the start shifts every row after it
      const lines = linesIn(LONG);
      const silent = lines.findIndex((line) => line.toString('utf8').startsWith('{"type":"file-history-snapshot"'));
      const shifted = joinLines(lines.filter((_, i) => i !== silent));
      reader.hold();
      const asked = follow.snapshot({ before: follow.log[Math.floor(follow.log.length / 2)]!.id });
      await until(() => reader.waiting > 0);
      reader.inner.replace(shifted);
      reader.open();
      await follow.poke(); // the reload swaps the rows while the page's read waits
      reader.release(); // which then reads the new file at the old rows' offsets: they fail, the epoch has moved
      await asked;
      expect(follow.state).toBe('following');
      expect(follow.transcriptIndex!.lost).toBe(0);
      await walkAnswers(follow);
      follow.stop();
    });
    expect(result).toMatchObject({ diffs: 0, notReady: 0 });
  });

  // the panel's scalpel-3#4: a row read the file refused is judged by the epoch after it, as one that failed its check
  // is: a reload that swapped the rows meanwhile (and is through) has it placed again at the same cut, the one retry
  it('a page read the file refuses after a reload swapped the rows is read once more against the new rows, and compared', async () => {
    const result = await compared(async () => {
      const reader = new TestReader(LONG);
      const follow = await startOn(LONG, reader, 'every', true);
      const lines = linesIn(LONG);
      const silent = lines.findIndex((line) => line.toString('utf8').startsWith('{"type":"file-history-snapshot"'));
      const shifted = joinLines(lines.filter((_, i) => i !== silent));
      const before = follow.log[Math.floor(follow.log.length / 2)]!.id;
      // a read under the shadow (both answers compared), then the index's alone; the file swapped each time
      for (const [ask, next] of [[() => follow.snapshot({ before }), shifted], [() => follow.indexSnapshot({ before }), LONG]] as const) {
        reader.hold();
        const asked = ask();
        await until(() => reader.waiting > 0);
        reader.inner.replace(next);
        reader.open();
        await follow.poke(); // the reload swaps the rows and is through
        expect(follow.state).toBe('following');
        reader.releaseFailing(); // then the page's read, begun on the old rows, is refused
        expect(await asked).not.toBeNull();
      }
      await walkAnswers(follow);
      follow.stop();
    });
    expect(result).toMatchObject({ diffs: 0, notReady: 0 });
  });

  it('a page read across two reloads is not ready: the epoch moved again during its one retry', async () => {
    const reader = new TestReader(LONG);
    const follow = await startOn(LONG, reader, 'every', true);
    const lines = linesIn(LONG);
    const silent = lines.map((line, i) => (line.toString('utf8').startsWith('{"type":"file-history-snapshot"') ? i : -1)).filter((i) => i >= 0);
    const shifted = (n: number) => joinLines(lines.filter((_, i) => !silent.slice(0, n).includes(i)));
    reader.hold();
    const asked = follow.indexSnapshot({ before: follow.log[Math.floor(follow.log.length / 2)]!.id });
    await until(() => reader.waiting > 0);
    for (const n of [1, 2]) {
      reader.inner.replace(shifted(n));
      reader.open();
      await follow.poke(); // a reload swaps the rows
      reader.hold();
      reader.release(); // the page's read meets the new rows' bytes at the old offsets, and is read again, held
      reader.hold();
      if (n === 1) await until(() => reader.waiting > 0);
    }
    reader.release();
    expect(await asked).toBeNull();
    expect(follow.transcriptIndex!.lost).toBe(0);
    await walkAnswers(follow);
    follow.stop();
  });

  it('an answer cut before an id was delivered again places the id where it stood at the cut', async () => {
    const follow = shadowFollow(new MemoryFileReader(LONG), { sessionId: LONG_SESSION, window: LONG_WINDOW });
    await follow.started;
    const progress = (n: number) => ({ id: 'workflow:task-1:progress' as EventId, sessionId: LONG_SESSION, at: stamp(n), seq: null, agentId: null, parentToolUseId: null, kind: 'workflow.progress', taskId: 'task-1', workflowName: null, progress: { step: n } }) as unknown as SessionEvent;
    follow.deliver([progress(1)]);
    const cut = follow.log.length;
    follow.deliver([progress(2)]); // the same id again, past the cut
    const index = follow.transcriptIndex!;
    const pages = pagesOf(follow); // the follow's own reads
    const seam = pages.seam([], cut);
    expect(seam).toBe(`history-seam:${follow.log[cut - 1]!.id}`);
    const page = await pages.answer({ before: seam as EventId, maxBytes: 100_000 }, cut, { budget: LONG_WINDOW, sessionId: LONG_SESSION, complete: true, backfilled: true });
    expect(page).not.toBe(NOT_READY);
    expect(index.position('workflow:task-1:progress')).toBe(cut);
    follow.stop();
  });

  // IX-27: a read asked while a reload runs waits for it, as long as a read waits for a first read (SNAPSHOT_WAIT_MS)
  it('a read asked while a reload runs past the wait is not ready, counted apart, and compared when asked again', async () => {
    const reader = new TestReader(LONG);
    const follow = await startOn(LONG, reader);
    const result = await compared(async () => {
      reader.hold();
      reader.inner.replace(withoutUuid(LONG, ['a2']));
      const reloading = follow.poke();
      await until(() => follow.state === 'reloading' && reader.waiting > 0);
      await follow.snapshot();
      await follow.seamCursor([]);
      reader.release();
      await reloading;
      await follow.snapshot();
      await follow.seamCursor([]);
    }, { reloading: true });
    expect(result).toEqual({ checks: 2, diffs: 0, notReady: 2 });
    follow.stop();
  }, 20_000);

  it('a read asked while a reload runs shorter than the wait waits for it, and is compared at the cut after it', async () => {
    const reader = new TestReader(LONG);
    const follow = await startOn(LONG, reader);
    const result = await compared(async () => {
      reader.hold();
      reader.inner.replace(withoutUuid(LONG, ['a2']));
      const reloading = follow.poke();
      await until(() => follow.state === 'reloading' && reader.waiting > 0);
      const page = follow.snapshot();
      const seam = follow.seamCursor([]);
      await new Promise((resolve) => setTimeout(resolve, 50));
      reader.release();
      await reloading;
      expect((await page).complete).toBe(true);
      await seam;
    });
    expect(result).toEqual({ checks: 2, diffs: 0, notReady: 0 });
    follow.stop();
  });

  // the panel's scalpel-3#1: the launch journal is sampled again once a reload a seam waited out is through, and the seam
  // placed over both samples against the rows it brought; a first message the launch streamed while the reload brought it
  // onto disk is then the seam's, never history again
  it('a seam that waits out a reload places itself over the journal sampled after it', async () => {
    const turns = (n: number) => Buffer.from(`${longTranscript(n).join('\n')}\n`);
    const reader = new TestReader(turns(6));
    const follow = new Follow({ appSessionId: 'app-seam' as AppSessionId, agent: null, emit: () => true, quiet: true, index: true, reader, sessionId: LONG_SESSION, window: LONG_WINDOW });
    try {
      await follow.started;
      reader.hold();
      reader.inner.replace(turns(7)); // the launch's first message, u7, written as the file is replaced
      const reloading = follow.poke();
      await until(() => follow.state === 'reloading' && reader.waiting > 0);
      let sampled = 0;
      const seam = follow.seamCursor([], undefined, async () => ((sampled += 1), ['u7' as MessageUuid]));
      await new Promise((resolve) => setTimeout(resolve, 20));
      reader.release();
      await reloading;
      const placed = await seam;
      expect(sampled).toBe(1);
      expect(placed).toBe(await follow.seamCursor(['u7' as MessageUuid]));
      expect(placed).not.toBe(await follow.seamCursor([])); // u7 left out of history
    } finally {
      follow.stop();
    }
  });

  // the panel's scalpel-1#1: a record that rejoins the chain is re-read by its range and checked as a page's row is (B-8),
  // its length and fingerprint as well as its uuid; one rewritten in place under its uuid since it was read takes the
  // interrupted path, and the reload delivers it from the fresh read, so nothing is encoded against another line's row
  it('an off-chain row rewritten in place under its uuid, then rejoined by a continuation: its new delivery is from the fresh read, never lost', async () => {
    const record = (uuid: string, parent: string | null, n: number, text: string) => JSON.stringify({ type: 'user', uuid, parentUuid: parent, sessionId: LONG_SESSION, cwd: '/d', timestamp: stamp(n), message: { role: 'user', content: text } });
    const result = await compared(async () => {
      const reader = new MemoryFileReader(joinLines([record('u1', null, 1, 'one'), record('u2', 'u1', 2, 'aaaa'), record('u3', 'u1', 3, 'three')]));
      const follow = await startOn(Buffer.alloc(0), reader);
      expect(follow.log.filter((event) => event.kind === 'boundary.retraction').length).toBe(1); // u3 took u2 off the chain
      reader.rewrite(joinLines([record('u1', null, 1, 'one'), record('u2', 'u1', 2, 'bbbb'), record('u3', 'u1', 3, 'three'), record('u4', 'u2', 4, 'four')]));
      await follow.poke();
      expect(follow.state).toBe('following');
      expect(causes).toEqual(['interrupted']);
      await walkAnswers(follow);
      // u2's first delivery is lost with its old bytes (B-9); its second, from the fresh read, is not
      const index = follow.transcriptIndex!;
      const lostIds = follow.log.flatMap((event, p) => (index.lostAt(p) ? [event.id] : []));
      expect(lostIds).toEqual(['u2', 'u2#1']);
      expect(causes).toEqual(['interrupted']); // and no page read failed B-8 after it
      const texts = (await follow.snapshot()).events.flatMap((event) => (event.kind === 'user.message' ? [event.content] : []));
      expect(texts).toContain('bbbb');
      follow.stop();
    });
    expect(result).toMatchObject({ diffs: 0, notReady: 0 });
  });

  // the confirming review's R2: the interrupted pass read past the rejoined record and its continuation without delivering
  // them, so the reload it owes is owed until one reconciles, through a retry that fails or finds no file between
  it.each(['a stat that throws', 'no file'] as const)('a rejoin whose re-read failed its check, then %s on the retry: the next poke still reloads and delivers the continuation', async (between) => {
    const record = (uuid: string, parent: string | null, n: number, text: string) => JSON.stringify({ type: 'user', uuid, parentUuid: parent, sessionId: LONG_SESSION, cwd: '/d', timestamp: stamp(n), message: { role: 'user', content: text } });
    const result = await compared(async () => {
      const inner = new MemoryFileReader(joinLines([record('u1', null, 1, 'one'), record('u2', 'u1', 2, 'aaaa'), record('u3', 'u1', 3, 'three')]));
      let stats = 0;
      let failFrom = Infinity; // the stats from this one on fail
      const reader = {
        get path() {
          return inner.path;
        },
        stat: async () => {
          if ((stats += 1) >= failFrom) {
            if (between === 'no file') return null;
            throw new Error('a stat that fails');
          }
          return inner.stat();
        },
        read: (offset: number, length: number) => inner.read(offset, length),
      };
      const follow = await startOn(Buffer.alloc(0), reader as unknown as MemoryFileReader);
      inner.rewrite(joinLines([record('u1', null, 1, 'one'), record('u2', 'u1', 2, 'bbbb'), record('u3', 'u1', 3, 'three'), record('u4', 'u2', 4, 'four')]));
      failFrom = stats + 2; // the poke's first stat passes; its retry's does not
      await follow.poke();
      expect(follow.log.some((event) => event.id.startsWith('u4'))).toBe(false);
      failFrom = Infinity;
      await follow.poke();
      expect(causes).toEqual(['interrupted']);
      expect(follow.log.some((event) => event.id.startsWith('u4'))).toBe(true);
      await walkAnswers(follow);
      follow.stop();
    });
    expect(result).toMatchObject({ diffs: 0 });
  });

  // the panel's scalpel-3#2: a page before a cursor whose every event a reload lost, with older history left, would be a
  // complete page with no events and a cursor, which the renderer's pager reads as still reading and refuses. Under the
  // rule for the lost it is the next window back that keeps events, with that window's cursor, on the index and the
  // oracle alike
  it('a window whose every row is gone after a reload: the page before its cursor is the next window back with events', async () => {
    const result = await compared(async () => {
      const reader = new MemoryFileReader(LONG);
      const follow = await startOn(LONG, reader);
      const index = follow.transcriptIndex!;
      // the newest page whose events all name rows, with older history before it
      let page = await follow.snapshot();
      let cursor: EventId | null = null;
      let rows: string[] = [];
      while (page.earlier !== undefined && cursor === null) {
        const before = page.earlier;
        page = await follow.snapshot({ before });
        const sources = page.events.map((event) => index.sourceOf(index.position(event.id)!));
        if (page.earlier !== undefined && page.events.length > 0 && sources.every((uuid) => uuid !== null)) {
          cursor = before;
          rows = [...new Set(sources as string[])];
        }
      }
      expect(cursor).not.toBeNull();
      reader.replace(withoutUuid(LONG, rows));
      await follow.poke();
      expect(follow.state).toBe('following');
      await follow.snapshot({ before: cursor! }); // the log's, which still holds them, against the index's under the rule
      const after = (await follow.indexSnapshot({ before: cursor! }))!;
      expect(after.events.length).toBeGreaterThan(0); // never a complete empty page with a cursor
      expect(after.events.every((event) => !rows.includes(index.sourceOf(index.position(event.id)!) ?? ''))).toBe(true);
      await walkAnswers(follow);
      follow.stop();
    });
    expect(result).toMatchObject({ diffs: 0 });
  });

  // the panel's scalpel-3#1: a page whose rows were read from the old file (a handle opened before a replacement) passes
  // B-8, but a reload ran meanwhile and lost some of its occurrences. The read is placed again at the same count against
  // the rows as they are now, and no size is kept for an occurrence first measured after its loss (B-6)
  it('a page read on an old handle across a replacement: placed again at its count, and no first size kept for the lost', async () => {
    let holding = false;
    const held: Array<() => void> = [];
    const inner = new MemoryFileReader(LONG);
    const reader = {
      get path() {
        return inner.path;
      },
      stat: () => inner.stat(),
      read: async (offset: number, length: number) => {
        const bytes = await inner.read(offset, length); // the old file's bytes, as an open handle on it reads them
        if (holding) await new Promise<void>((resolve) => held.push(resolve));
        return bytes;
      },
    };
    const follow = await startOn(LONG, reader as unknown as MemoryFileReader, 'newest', true);
    const index = follow.transcriptIndex!;
    const at = Math.floor(follow.log.length * 0.6);
    const request = { before: follow.log[at]!.id };
    const lostRow = index.sourceOf(at - 1)!; // in the window before the cursor, its size not measured yet
    expect(index.sizesAt(at - 1)).toBeUndefined();
    const measuredBefore = measured(follow);
    holding = true;
    const asked = follow.indexSnapshot(request);
    await until(() => held.length > 0);
    inner.replace(withoutUuid(LONG, [lostRow]));
    holding = false;
    await follow.poke(); // the reload loses the row's occurrences while the page's read is held
    expect(index.lostAt(at - 1)).toBe(true);
    for (const resolve of held.splice(0)) resolve();
    const page = await asked;
    for (let p = 0; p < index.occurrences; p++) if (index.lostAt(p) && !measuredBefore.has(p)) expect(index.sizesAt(p)).toBeUndefined();
    expect(page).toEqual(await follow.indexSnapshot(request)); // as asked now, at the same count
    follow.stop();
  });

  // the confirming review's R1: the walk past lost windows goes by position, strictly back, never by a cursor's lookup.
  // A record whose uuid is another's `#1` id (S-16's duplicate ids) puts one id at two positions: an all-lost window
  // that starts at the first would name, as its `earlier`, the cursor it was asked before, and a walk by cursor repeats
  it('a lost window that starts at an id the log holds twice: the walk goes back by position and ends', async () => {
    const record = (uuid: string, parent: string | null, n: number, text: string) => JSON.stringify({ type: 'user', uuid, parentUuid: parent, sessionId: LONG_SESSION, cwd: '/d', timestamp: stamp(n), message: { role: 'user', content: text } });
    const big = (c: string) => c.repeat(LONG_WINDOW.hard + 1024); // fills the hard window alone
    const lines = (text: string) => joinLines([record('u1', null, 1, 'one'), record('u2', 'u1', 2, 'two'), record('x', 'u2', 3, text), record('x#1', 'x', 4, 'after'), record('u5', 'x#1', 5, 'five')]);
    const reader = new MemoryFileReader(lines(big('a')));
    const follow = new Follow({ appSessionId: 'app-dup' as AppSessionId, agent: null, emit: () => true, quiet: true, index: true, reader, sessionId: LONG_SESSION, window: LONG_WINDOW });
    await follow.started;
    const index = follow.transcriptIndex!;
    const cursor = 'x#1' as EventId;
    expect((await follow.snapshot({ before: cursor })).events.map((event) => event.id)).toEqual(['x#1']); // x's message alone: its id is the cursor's
    reader.replace(lines(big('b'))); // x's row changed: its occurrences lost at the reload
    await follow.poke();
    expect(index.lost).toBeGreaterThan(0);
    let placements = 0;
    const fields = index.fields.bind(index);
    index.fields = (p) => {
      if ((placements += 1) > 100_000) throw new Error('the walk past lost windows does not end');
      return fields(p);
    };
    const page = await follow.snapshot({ before: cursor });
    expect(page.events.length).toBeGreaterThan(0);
    expect(page.events.every((event) => !index.lostAt(index.position(event.id)!))).toBe(true);
    follow.stop();
  });

  // the panel's gap-sweep#1: a page whose rows were read while its follow was stopped (a rebind, a release) is not served
  it('a page whose read was held while its follow was stopped is not served', async () => {
    const reader = new TestReader(LONG);
    const follow = new Follow({ appSessionId: 'app-stopped' as AppSessionId, agent: null, emit: () => true, quiet: true, index: true, reader, sessionId: LONG_SESSION, window: LONG_WINDOW });
    await follow.started;
    const newest = await follow.snapshot();
    const request = { before: newest.earlier! };
    expect((await follow.snapshot(request)).events.length).toBeGreaterThan(0); // its sizes measured: the next read is its rows' alone
    reader.hold();
    const asked = follow.snapshot(request);
    await until(() => reader.waiting > 0);
    follow.stop();
    reader.release();
    expect(await asked).toEqual({ events: [], complete: false, earlier: request.before });
  });
});

withAndWithoutCache('what a read reads (acceptance 2: no read begins below the lowest row its placement names)', () => {
  // The positions placement names for `request`, placed over the log as the log's own answer is: each it sizes, shows or
  // carries as cron history
  function named(follow: Follow, request: HistoryRequest, budget: WindowBudget, sessionId: SessionId): Set<number> {
    const log = follow.log;
    const positions = new Map(log.map((event, p) => [event.id, p]));
    const firstOf = (uuids: ReadonlySet<MessageUuid>) => log.findIndex((event) => uuids.has(messageOf(event)!));
    const names = new Set<number>();
    const sized = (p: number, size: number) => (names.add(p), size);
    const view: HistoryView = {
      events: { length: log.length, at: (p) => log[p] },
      position: (id) => positions.get(id),
      firstMessage: (uuid) => firstOf(new Set([uuid])),
      firstOfAny: firstOf,
      sizeOf: (p) => sized(p, eventBytes(log[p]!)),
      utf8SizeOf: (p) => sized(p, eventUtf8Bytes(log[p]!)),
    };
    const placed = placeAnswer(view, request, { budget, sessionId, complete: true });
    for (const p of [...placed.shown, ...placed.crons]) names.add(p);
    return names;
  }

  const LONGER = Buffer.from(`${longTranscript(60, { cronAt: 7, rewindTo: 40, compactAt: 50 }).join('\n')}\n`);
  const cases = [
    ...[LONG_WINDOW, ...SHADOW_BUDGETS].map((budget) => [`a long session at ${budget.soft}/${budget.hard}`, LONGER, budget] as const),
    ...readdirSync(TRANSCRIPT_FIXTURE_DIR).filter((name) => name.endsWith('.jsonl')).sort().map((name) => [name, readFileSync(join(TRANSCRIPT_FIXTURE_DIR, name)), SHADOW_BUDGETS[0]!] as const),
  ];
  it.each(cases)('%s: pages, bounded pages, a seek and first events, every read beginning and ending at a row the placement names', async (_name, bytes, budget) => {
    const reader = new MemoryFileReader(bytes);
    // the shadow keeps the log the oracle's placement is read over; the reads counted are the index's alone (indexSnapshot)
    const follow = new Follow({ appSessionId: 'app-reads' as AppSessionId, agent: null, emit: () => true, quiet: true, index: true, shadow: 'throw', reader, sessionId: sessionOf(bytes), window: budget });
    await follow.started;
    const follower = (follow as unknown as { follower: { rowOf(uuid: MessageUuid): RowPlace | undefined } }).follower;
    const index = follow.transcriptIndex!;
    // a request's reads, against the rows of what its placement names
    const ask = async (request: HistoryRequest): Promise<HistoryPage> => {
      const rows = [...named(follow, request, budget, sessionOf(bytes))].flatMap((p) => {
        const uuid = index.sourceOf(p);
        return uuid === null ? [] : [follower.rowOf(uuid)!];
      });
      const starts = new Set(rows.map((row) => row.offset));
      const ends = new Set(rows.map((row) => row.offset + row.length));
      const from = reader.ranges.length;
      const page = await follow.indexSnapshot(request);
      expect(page).not.toBeNull();
      const reads = reader.ranges.slice(from);
      for (const read of reads) {
        expect(starts.has(read.offset)).toBe(true);
        expect(ends.has(read.offset + read.length)).toBe(true);
      }
      expect(reads.length).toBeLessThanOrEqual(8); // a step's rows in few reads (here, one to five an answer)
      return page!;
    };
    let page = await ask({});
    for (let n = 0; page.earlier !== undefined && n < 8; n++) page = await ask({ before: page.earlier });
    const ids = follow.log.map((event) => event.id);
    const sought = follow.log.map(messageOf).filter((uuid) => uuid !== null)[3] ?? null;
    for (const before of [ids[Math.floor(ids.length / 2)]!, ids[Math.floor(ids.length / 5)]!]) {
      await ask({ before, maxBytes: 3000 });
      await ask({ before, seek: sought });
    }
    await ask({ maxBytes: 5000 });
    await ask({ limit: 40 });
    await ask({ limit: 40, maxBytes: 4000 });
    follow.stop();
  });

  // Acceptance 2's second bullet, after a wake: the next older pages read only the rows their placement names (the page,
  // the turn before it, a rewind's target), as awake, and no occurrence is sized twice: the turn one page sized before
  // itself is not sized again by the page after
  it('after a wake, each older page reads only what its placement names, and no occurrence is sized twice', async () => {
    const all = longTranscript(60, { cronAt: 7, rewindTo: 40, compactAt: 50 });
    const reader = new MemoryFileReader(Buffer.from(`${all.slice(0, 55 * 5).join('\n')}\n`));
    const budget = SHADOW_BUDGETS[0]!;
    const follow = new Follow({ appSessionId: 'app-reads' as AppSessionId, agent: null, emit: () => true, quiet: true, index: true, shadow: 'throw', reader, sessionId: LONG_SESSION, window: budget });
    await follow.started;
    const follower = (follow as unknown as { follower: { rowOf(uuid: MessageUuid): RowPlace | undefined } }).follower;
    const index = follow.transcriptIndex!;
    expect(await follow.indexSnapshot({})).not.toBeNull();
    expect(follow.sleep()).toBe(true);
    reader.append(`${all.slice(55 * 5).join('\n')}\n`);
    await follow.wake();
    expect(follow.rest).toBe('awake');
    let page = (await follow.indexSnapshot({}))!; // the window moved on by the appended turns
    const sizedAt: number[] = [];
    const keep = index.keepSizes.bind(index);
    index.keepSizes = (p, json, utf8) => (sizedAt.push(p), keep(p, json, utf8));
    for (let n = 0; page.earlier !== undefined && n < 6; n++) {
      const request = { before: page.earlier };
      const rows = [...named(follow, request, budget, LONG_SESSION)].flatMap((p) => {
        const uuid = index.sourceOf(p);
        return uuid === null ? [] : [follower.rowOf(uuid)!];
      });
      const starts = new Set(rows.map((row) => row.offset));
      const ends = new Set(rows.map((row) => row.offset + row.length));
      const from = reader.ranges.length;
      page = (await follow.indexSnapshot(request))!;
      expect(page).not.toBeNull();
      for (const read of reader.ranges.slice(from)) {
        expect(starts.has(read.offset)).toBe(true);
        expect(ends.has(read.offset + read.length)).toBe(true);
      }
    }
    expect(sizedAt.length).toBeGreaterThan(0);
    expect(new Set(sizedAt).size).toBe(sizedAt.length); // none sized twice
    follow.stop();
  });
});

// The panel's scalpel-1#4: a row of many small events spans several sizing steps (each estimates every sibling by the
// whole row), and each step read the row again. A row's verified parse is kept for the answer while the rows' reading
// stands, so a row is read at most once an answer (the page cache at zero: nothing else keeps it)
it('a row of many small events is read once an answer, however many sizing steps it spans', async () => {
  const lines: string[] = [];
  let parent: string | null = null;
  let n = 0;
  for (let turn = 1; turn <= 8; turn++) {
    const u = `u${turn}`;
    const a = `a${turn}`;
    lines.push(userRow(u, parent, (n += 1), `prompt ${turn}`));
    const tools = Array.from({ length: 10 }, (_, i) => ({ type: 'tool_use', id: `toolu_${turn}_${i}`, name: 'Read', input: { path: `/work/f${turn}-${i}` } }));
    lines.push(assistantRow(a, u, (n += 1), [{ type: 'text', text: `reply ${turn}` }, ...tools], { pad: 'p'.repeat(6_000) })); // a large row, small events
    lines.push(durationRow(`d${turn}`, a, (n += 1)));
    parent = `d${turn}`;
  }
  const reader = new MemoryFileReader(joinLines(lines));
  const follow = new Follow({ appSessionId: 'app-row-once' as AppSessionId, agent: null, emit: () => true, quiet: true, index: true, shadow: 'throw', reader, sessionId: GEN_SESSION, window: LONG_WINDOW });
  await follow.started;
  const follower = (follow as unknown as { follower: { rowOf(uuid: MessageUuid): RowPlace | undefined } }).follower;
  const rows = Array.from({ length: 8 }, (_, i) => follower.rowOf(`a${i + 1}` as MessageUuid)!);
  let page = (await follow.indexSnapshot({}))!;
  for (let k = 0; page.earlier !== undefined && k < 8; k++) {
    const from = reader.ranges.length;
    page = (await follow.indexSnapshot({ before: page.earlier }))!;
    expect(page).not.toBeNull();
    const reads = reader.ranges.slice(from);
    for (const row of rows) expect(reads.filter((read) => read.offset <= row.offset && read.offset + read.length >= row.offset + row.length).length).toBeLessThanOrEqual(1);
  }
  follow.stop();
});

// The confirming review's R7: a row read for an answer is parsed once (scalpel-1#4), but the whole parse is not kept to
// the answer's end: what its events need of it is taken when it is read, and the rest of the record (here, metadata no
// event reads) can go before the answer's next read. Each read after an answer's first finds every record parsed for its
// earlier reads collectable
it("an answer's earlier rows' parses are not held through its later reads", async () => {
  setFlagsFromString('--expose_gc');
  const gc = runInNewContext('gc') as () => void;
  const lines: string[] = [];
  let parent: string | null = null;
  let n = 0;
  for (let turn = 1; turn <= 8; turn++) {
    const u = `u${turn}`;
    const a = `a${turn}`;
    lines.push(userRow(u, parent, (n += 1), `prompt ${turn}`));
    const tools = Array.from({ length: 10 }, (_, i) => ({ type: 'tool_use', id: `toolu_${turn}_${i}`, name: 'Read', input: { path: `/work/f${turn}-${i}` } }));
    lines.push(assistantRow(a, u, (n += 1), [{ type: 'text', text: `reply ${turn}` }, ...tools], { pad: 'p'.repeat(6_000) })); // metadata no event reads
    lines.push(durationRow(`d${turn}`, a, (n += 1)));
    parent = `d${turn}`;
  }
  const memory = new MemoryFileReader(joinLines(lines));
  let parsed: Array<WeakRef<object>> = [];
  let alive = 0;
  let reads = 0;
  const reader = {
    path: memory.path,
    stat: () => memory.stat(),
    read: async (offset: number, length: number) => {
      if (reads++ > 0 && parsed.length > 0) {
        await new Promise((resolve) => setImmediate(resolve)); // a WeakRef's target is kept to the end of the job that made it
        gc();
        alive = Math.max(alive, parsed.filter((ref) => ref.deref() !== undefined).length);
      }
      return memory.read(offset, length);
    },
  };
  const follow = new Follow({ appSessionId: 'app-parse-life' as AppSessionId, agent: null, emit: () => true, quiet: true, index: true, reader, sessionId: GEN_SESSION, window: LONG_WINDOW });
  await follow.started;
  const index = follow.transcriptIndex!;
  const decode = index.decode.bind(index);
  index.decode = (p, record) => {
    if (record !== null && !parsed.some((ref) => ref.deref() === record)) parsed.push(new WeakRef(record));
    return decode(p, record);
  };
  let page = (await follow.indexSnapshot({}))!;
  let answers = 0;
  for (let k = 0; page.earlier !== undefined && k < 8; k++) {
    parsed = [];
    reads = 0;
    page = (await follow.indexSnapshot({ before: page.earlier }))!;
    expect(page).not.toBeNull();
    if (reads > 1) answers += 1;
  }
  expect(answers).toBeGreaterThan(0); // some answers read more than once (several sizing steps)
  expect(alive).toBe(0);
  follow.stop();
});

// Wave C's review: a row of many events whose every event a page asks for at once (its sizes measured by an earlier
// answer, the cache off) walks its run of siblings once, not once for each event it holds
it("a row whose many events one page asks for at once walks its siblings' run once", async () => {
  const tools = Array.from({ length: 60 }, (_, i) => ({ type: 'tool_use', id: `toolu_${i}`, name: 'Read', input: { path: `/work/f${i}` } }));
  const lines = [userRow('u1', null, 1, 'prompt 1'), assistantRow('a1', 'u1', 2, [{ type: 'text', text: 'reply 1' }, ...tools]), durationRow('d1', 'a1', 3)];
  const reader = new MemoryFileReader(joinLines(lines));
  const follow = new Follow({ appSessionId: 'app-run-once' as AppSessionId, agent: null, emit: () => true, quiet: true, index: true, reader, sessionId: GEN_SESSION, window: { soft: 1 << 20, hard: 1 << 22 } });
  await follow.started;
  const index = follow.transcriptIndex!;
  const first = (await follow.indexSnapshot({}))!; // measures every size
  let walked = 0;
  const rowRun = index.rowRun.bind(index);
  index.rowRun = (p, count) => {
    const [start, end] = rowRun(p, count);
    walked += end - start;
    return [start, end];
  };
  const again = (await follow.indexSnapshot({}))!; // every event of the row asked for in one step
  expect(JSON.stringify(again)).toBe(JSON.stringify(first));
  expect(again.events.filter((event) => event.kind === 'tool.use')).toHaveLength(60);
  expect(walked).toBeLessThanOrEqual(index.occurrences); // the row's run once, not once an event
  follow.stop();
});

// The panel's scalpel-4#2: a page's rows are read in few reads, joined across the skipped records between them, but what a
// page reads of those gaps is bounded by what it wants: a window of small rows each between large skipped records (an
// API request's record) reads its rows, not the records around them
it("a page of small rows between large skipped records reads its rows, not the gaps' bytes", async () => {
  const gap = JSON.stringify({ type: 'api-request', data: 'g'.repeat(48 * 1024) });
  const lines: string[] = [];
  let parent: string | null = null;
  let n = 0;
  for (let turn = 1; turn <= 30; turn++) {
    const u = `u${turn}`;
    const a = `a${turn}`;
    lines.push(userRow(u, parent, (n += 1), `prompt ${turn}`), gap);
    lines.push(assistantRow(a, u, (n += 1), [{ type: 'text', text: `reply ${turn}` }]), gap);
    lines.push(durationRow(`d${turn}`, a, (n += 1)), gap);
    parent = `d${turn}`;
  }
  const reader = new MemoryFileReader(joinLines(lines));
  const follow = new Follow({ appSessionId: 'app-sparse' as AppSessionId, agent: null, emit: () => true, quiet: true, index: true, reader, sessionId: GEN_SESSION, window: LONG_WINDOW });
  await follow.started;
  const follower = (follow as unknown as { follower: { rowOf(uuid: MessageUuid): RowPlace | undefined } }).follower;
  const rowBytes = Array.from({ length: 30 }, (_, i) => [`u${i + 1}`, `a${i + 1}`, `d${i + 1}`].reduce((sum, uuid) => sum + follower.rowOf(uuid as MessageUuid)!.length, 0)).reduce((a, b) => a + b, 0);
  let before: EventId | undefined;
  for (let k = 0; k < 4; k++) {
    const info: AnswerInfo = { bytesRead: 0, from: 'index', waited: false };
    const page = await follow.snapshot(before === undefined ? {} : { before }, info);
    expect(page.events.length).toBeGreaterThan(0);
    // at most the rows it wants and as many bytes of gaps again, or one READ_GAP: here under the bytes of every row in the
    // transcript twice over and that gap, where joining every pair of its rows took 48 KiB a row
    expect(info.bytesRead).toBeLessThanOrEqual(2 * rowBytes + 64 * 1024);
    before = page.earlier;
    if (before === undefined) break;
  }
  follow.stop();
});
