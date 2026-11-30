// The question sheet's C5, M5 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, §Y, F23, F39; regression
// rows A9(d), A11, B6a, B6b; clauses A.b, A.g and A.t): MAWS's ring from the raw rows to the drawn rows, on both routes.
// Live: the wire sitting's recordings as MAWS's journal holds them (`ringJournal`), through the normaliser. From the
// file: transcripts derived from the same sitting's records (test/fixtures/sheet/transcripts/maws-ring*.jsonl; their
// PROVENANCE says how), through the chain follower over the backfill, as `session.events` answers for a session nobody
// holds. A filled ring is the sheet's line heading its turn, never a message of the person's: on the live route by the
// uuid MAWS journaled, naming no question; from the file by MAWS's entrypoint and the hook's context bound to it,
// naming its ids. A dropped ring draws nothing on either route, at any point of its playback.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { MessageUuid, SessionId } from '@shared/graph/ids';
import { SHEET_SENTENCE } from '@shared/maws/sheet-ring';
import { ChainFollower } from '../../../engine-host/fs/chain-follower';
import { Normalizer } from '../../../engine-host/normalizer';
import { TEST_FIXTURE_DIR } from '../../../../test/support/fixtures';
import { MemoryFileReader } from '../../../../test/support/memory-reader';
import { ringJournal } from '../../../../test/support/sheet-ring-journal';
import { turnId } from '../transcript/model/keys';
import { rowsOf, withAllExpanded } from '../transcript/model/derive';
import { applyEvents, createState, type TranscriptState } from '../transcript/model/reduce';
import type { Row } from '../transcript/model/rows';
import { serializeRows } from '../transcript/model/serialize';
import { journalToEvents } from '../transcript/dev/journal';

const TRANSCRIPTS = join(TEST_FIXTURE_DIR, 'sheet/transcripts');
const SNAPSHOTS = join(__dirname, '../../../../test/snapshots/transcript/sheet');
const W1_SESSION = 'd1a2047b-6e58-4177-9c66-8b1ba64ef301';
const W1_RING = '445d6be5-d2de-46a1-9ce8-d6f2ec9d8264' as MessageUuid;

async function fromFile(name: string, session = W1_SESSION): Promise<SessionEvent[]> {
  const events: SessionEvent[] = [];
  const follower = new ChainFollower(new MemoryFileReader(readFileSync(join(TRANSCRIPTS, `${name}.jsonl`), 'utf8')), session as SessionId, null, (e) => e.t === 'events' && events.push(...e.events), { holders: () => 0 });
  await follower.start();
  follower.stop();
  return events;
}

const drawnOf = (state: TranscriptState): Row[] => rowsOf(withAllExpanded(state));
const drawn = (events: SessionEvent[]): Row[] => drawnOf(applyEvents(createState(null, null), events));
const users = (rows: Row[]) => rows.flatMap((row) => (row.kind === 'user' ? [row.text] : []));
const notices = (rows: Row[]) => rows.flatMap((row) => (row.kind === 'notice' ? [row.text] : []));
/** The engine's notices (`notice.posted`), drawn as a notice-scoped error row. */
const warnings = (rows: Row[]) => rows.flatMap((row) => (row.kind === 'error' && row.scope === 'notice' ? [row.text] : []));
/** The kinds of a turn's rows, in order, its divider aside. */
const turnKinds = (rows: Row[], uuid: MessageUuid) => rows.filter((row) => row.turnId === turnId.ofMessage(uuid) && row.kind !== 'divider').map((row) => (row.kind === 'notice' ? `notice: ${row.text}` : row.kind));
const ringBubbles = (rows: Row[]) => users(rows).filter((text) => text.includes(SHEET_SENTENCE));
/** The drawing a snapshot holds: its time headings aside, which read the clock. */
const drawing = (rows: Row[]) => `${serializeRows(rows.filter((row) => row.kind !== 'time'))}\n`;

describe('a filled ring heads its turn with the sheet’s line, never a message of the person’s', () => {
  it('live, by the journal’s uuid: “Answers from your sheet”, naming no question (W1)', async () => {
    const { rows: journal, rings } = ringJournal('w1');
    const rows = drawn(journalToEvents(journal));
    expect(ringBubbles(rows)).toEqual([]);
    expect(users(rows)).toEqual(['QC5-ASK 1: ask your question.']);
    expect(turnKinds(rows, rings[0] as MessageUuid)[0]).toBe('notice: Answers from your sheet');
    await expect(drawing(rows)).toMatchFileSnapshot(join(SNAPSHOTS, 'ring-live.md'));
  });

  it('from the file, by MAWS’s entrypoint and the context bound through a `budget_usd` attachment: its ids (W1’s own transcript)', async () => {
    const rows = drawn(await fromFile('maws-ring'));
    expect(ringBubbles(rows)).toEqual([]);
    expect(users(rows)).toEqual(['QC5-ASK 1: ask your question.']);
    expect(turnKinds(rows, W1_RING)[0]).toBe('notice: answered: q1');
    expect(notices(rows)).toEqual(['answered: q1']); // the context itself is that one line, not a second
    await expect(drawing(rows)).toMatchFileSnapshot(join(SNAPSHOTS, 'ring-file.md'));
  });

  it('from the file, the context as the ring’s direct child: the same drawing', async () => {
    const rows = drawn(await fromFile('maws-ring-direct'));
    expect(ringBubbles(rows)).toEqual([]);
    await expect(drawing(rows)).toMatchFileSnapshot(join(SNAPSHOTS, 'ring-file.md'));
  });
});

describe('the sentence without MAWS’s evidence is a person’s message (A9(d), B6a; A.t)', () => {
  it('under MAWS’s entrypoint with no context bound: the plain sentence (a transcript from before this child) and the ring’s own text that entered bare', async () => {
    const rows = drawn(await fromFile('maws-ring-unbound'));
    expect(ringBubbles(rows)).toEqual(['The human answered questions on your sheet.', 'The human answered questions on your sheet.⁠']);
    expect(notices(rows)).toEqual([]);
  });

  it('in a terminal session: the ring’s own text typed alone, and typed while an answer was ready, the tool’s envelope attached (B6a): both theirs, the second with the delivery’s line beside it', async () => {
    const rows = drawn(await fromFile('maws-ring-terminal'));
    expect(ringBubbles(rows)).toEqual(['The human answered questions on your sheet.⁠', 'The human answered questions on your sheet.⁠']);
    expect(notices(rows)).toEqual(['answered: q1']);
    expect(turnKinds(rows, W1_RING).slice(0, 2)).toEqual(['user', 'notice: answered: q1']);
  });

  it('live, the ring’s own text that MAWS journaled no `sheet_ring` row for: the person’s', () => {
    const { rows: journal } = ringJournal('w1');
    const rows = drawn(journalToEvents(journal.filter((row) => !(row.direction === 'meta' && (row.frame as { event?: unknown }).event === 'sheet_ring'))));
    expect(ringBubbles(rows)).toEqual(['The human answered questions on your sheet.⁠']);
  });
});

describe('a dropped ring draws nothing (A11, B6b; A.g)', () => {
  it('live (W2), at every row of its playback: no row of it, no notice, no turn; the person’s message after is drawn as theirs', () => {
    const { rows: journal, rings } = ringJournal('w2');
    const normalizer = new Normalizer({ appSessionId: 'replay' as never, launchId: 'journal', sessionId: null });
    let state = createState(null, null);
    const spans = rings.map((ring) => {
      const from = journal.find((row) => row.direction === 'meta' && (row.frame as { messageUuid?: unknown }).messageUuid === ring)!.seq;
      const to = journal.find((row) => (row.frame as { command_uuid?: unknown; state?: unknown }).command_uuid === ring && (row.frame as { state?: unknown }).state === 'completed')!.seq;
      return { from, to };
    });
    let before: string | null = null;
    for (const row of journal) {
      state = applyEvents(state, normalizer.push(row));
      const span = spans.find((s) => row.seq >= s.from && row.seq <= s.to);
      if (span === undefined) continue;
      const now = serializeRows(drawnOf(state));
      if (row.seq === span.from) before = now;
      expect(now, `row ${row.seq}`).toBe(before);
    }
    const rows = drawnOf(state);
    expect(ringBubbles(rows)).toEqual([]);
    expect(warnings(rows)).toEqual([]);
    expect(notices(rows)).toEqual([]); // the dismissal rode the person's prompt as the tool's context, which is in the file alone (B5)
    expect(users(rows)).toEqual(['QC5-ASK 1: ask your question.', 'QC5-HELLO: say hello.']);
    expect(state.order).toHaveLength(2);
  });

  it('from the session’s own transcript (W2’s), an unrelated warning beside the drops’: that one is drawn, the drops’ are not (B6b)', async () => {
    const events = await fromFile('maws-ring-dropped', '35886128-0a06-4ef0-b139-27dbe49b4d83');
    const rows = drawn(events);
    expect(warnings(rows)).toEqual(['Prompt dropped by a hook: the review gate held it']);
    expect(notices(rows)).toEqual(['answered: dismissed q1']); // the dismissal, on the person's prompt
    expect(ringBubbles(rows)).toEqual([]);
    expect(users(rows)).toEqual(['QC5-ASK 1: ask your question.', 'QC5-HELLO: say hello.']);
    expect(events.filter((e) => e.kind === 'turn.started')).toHaveLength(2);
  });
});
