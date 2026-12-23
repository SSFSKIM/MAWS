// The transcript index's differential suite on production's path (docs/doperpowers/specs/2026-12-12-transcript-index-design.md,
// acceptance 3): a history follow as the service builds one, which holds no log and answers every read from its index
// (`indexAnswer`), against an oracle that builds no index and answers from its log (test support's `oracleFollow`, B-14), over the same
// bytes and the same schedule: a first read, appends, a sleep with more appended, its wake. Every answer, page and seam,
// is compared as JSON text, a refusal by its message. The shadow check compares inside one follow; this compares two
// follows, so the path a shipped follow takes is the one compared. Synthetic content and the repository's fixtures.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { AppSessionId, MessageUuid } from '@shared/graph/ids';
import { TRANSCRIPT_FIXTURE_DIR } from '../../../test/support/fixtures';
import { coverIndexSources, joinLines, linesIn, LONG_WINDOW, sessionOf, withAndWithoutCache } from '../../../test/support/index-differential';
import { SHADOW_BUDGETS, walkAnswers } from '../../../test/support/index-shadow';
import { longTranscript } from '../../../test/support/long-transcript';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { oracleFollow } from '../../../test/support/oracle-follow';
import { Follow, QuietFollow } from './follow';
import type { HistoryRequest } from './history-answer';
import { PageCache } from './page-cache';
import { PAGE_CACHE_BYTES } from './service';

coverIndexSources('production');

type Outcome = { value: string } | { refused: string; error: unknown };
const outcome = async (call: () => Promise<unknown>): Promise<Outcome> => {
  try {
    return { value: JSON.stringify(await call()) };
  } catch (error) {
    return { refused: error instanceof Error ? error.message : String(error), error };
  }
};
const said = (o: Outcome) => ('value' in o ? { value: o.value } : { refused: o.refused });

// The oracle and the follow under test asked alike: walkAnswers is given this pair, which reads the oracle's log for its
// cursors and asks both; a difference is kept, the oracle's answer returned
function paired(subject: Follow, oracle: Follow) {
  const diffs: string[] = [];
  let checks = 0;
  const judge = async (what: string, ask: (follow: Follow) => Promise<unknown>) => {
    const [want, got] = [await outcome(() => ask(oracle)), await outcome(() => ask(subject))];
    checks += 1;
    if (JSON.stringify(said(want)) !== JSON.stringify(said(got)) && diffs.length < 5) diffs.push(`${what}: log ${JSON.stringify(said(want)).slice(0, 300)} / index ${JSON.stringify(said(got)).slice(0, 300)}`);
    if ('refused' in want) throw want.error; // as the oracle refused it (walkAnswers passes an unknown cursor's)
    return JSON.parse(want.value) as unknown;
  };
  const pair = {
    get log() {
      return oracle.log;
    },
    get transcriptIndex() {
      return subject.transcriptIndex;
    },
    snapshot: (request: HistoryRequest = {}) => judge(`snapshot ${JSON.stringify(request)}`, (follow) => follow.snapshot(request)),
    seamCursor: (journal: readonly MessageUuid[]) => judge(`seam ${JSON.stringify(journal)}`, (follow) => follow.seamCursor(journal)),
  };
  return { pair: pair as unknown as Follow, diffs, checks: () => checks };
}

const LONGER = Buffer.from(`${longTranscript(60, { cronAt: 7, rewindTo: 40, compactAt: 50 }).join('\n')}\n`);
const cases = [
  ['a long session', LONGER, LONG_WINDOW],
  ['a long session at the smallest budget', LONGER, SHADOW_BUDGETS[0]!],
  ...readdirSync(TRANSCRIPT_FIXTURE_DIR).filter((name) => name.endsWith('.jsonl')).sort().map((name) => [name, readFileSync(join(TRANSCRIPT_FIXTURE_DIR, name)), SHADOW_BUDGETS[0]!] as const),
] as const;

withAndWithoutCache('production\'s index-only history follow against a follow with no index (acceptance 3)', () => {
  it.each(cases)('%s: a first read, appends, a sleep with more appended and its wake, every answer the log\'s', async (_name, bytes, budget) => {
    const lines = linesIn(bytes);
    const cuts = [Math.ceil(lines.length * 0.5), Math.ceil(lines.length * 0.8), lines.length];
    const part = (from: number, to: number) => joinLines(lines.slice(from, to));
    const sessionId = sessionOf(bytes);
    const ours = new MemoryFileReader(part(0, cuts[0]!));
    const theirs = new MemoryFileReader(part(0, cuts[0]!));
    const subject = new QuietFollow({ appSessionId: 'app-production' as AppSessionId, agent: null, emit: () => true, index: true, cache: new PageCache(PAGE_CACHE_BYTES), reader: ours, sessionId, window: budget });
    const oracle = oracleFollow({ appSessionId: 'app-oracle' as AppSessionId, agent: null, emit: () => true, quiet: true, reader: theirs, sessionId, window: budget });
    await Promise.all([subject.started, oracle.started]);
    expect(subject.log).toEqual([]); // the path that ships: no log kept
    const { pair, diffs, checks } = paired(subject, oracle);
    const walk = () => walkAnswers(pair, { cursors: 40, pages: 20 });
    await walk();
    const append = async (from: number, to: number) => {
      ours.append(part(from, to));
      theirs.append(part(from, to));
    };
    await append(cuts[0]!, cuts[1]!);
    await Promise.all([subject.poke(), oracle.poke()]);
    await walk();
    expect(subject.sleep()).toBe(true);
    await append(cuts[1]!, cuts[2]!);
    await subject.wake();
    await oracle.poke();
    expect(subject.rest).toBe('awake');
    await walk();
    expect(diffs).toEqual([]);
    expect(checks()).toBeGreaterThan(20);
    subject.stop();
    oracle.stop();
  });
});
