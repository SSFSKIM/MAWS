// The question sheet's receipts from the raw rows to the drawn row (docs/doperpowers/plans/2026-11-23-question-sheet-c3-
// maws-app.md, M5's decisions and proofs; §I). The synthetic transcripts (test/fixtures/sheet/transcripts/) are made from
// the pin's own envelopes and on the carriers' recorded shapes (spikes/protocol-probe/fixtures/uxwave/u3-hookctx and
// u3-sminos-r1-terminal: a hook's context on a tool's result and on a prompt, a prompt the plugin submitted inside the
// engine's framing; spikes/protocol-probe/fixtures/qsheet/qsheet-t-block.ndjson for the envelope in a hook's context),
// with invented ids and words. Each goes through the file reader (`ChainFollower` over `backfill.ts`), and the plugin's
// prompt also as frames (its `.journal.jsonl`) through the live normaliser, then through the reducer and the derivation to the rows: a test
// that started at an event it built would pass with both producers still dropping the sheet's entry. It lives beside the
// other routes' test, whose graph is the renderer's.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { JsonObject } from 'desk-hub/protocol';
import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { SessionId } from '@shared/graph/ids';
import { parseJournalRow } from '@shared/wire/journal';
import { ChainFollower } from '../../../engine-host/fs/chain-follower';
import { TEST_FIXTURE_DIR } from '../../../../test/support/fixtures';
import { MemoryFileReader } from '../../../../test/support/memory-reader';
import { journalToEvents } from '../transcript/dev/journal';
import { rowsOf, withAllExpanded } from '../transcript/model/derive';
import { applyEvents, createState } from '../transcript/model/reduce';
import type { Row } from '../transcript/model/rows';
import { serializeRows } from '../transcript/model/serialize';

const SESSION = '5eed0000-0000-4000-8000-0000000000c3';
const TRANSCRIPTS = join(TEST_FIXTURE_DIR, 'sheet/transcripts');
const SNAPSHOTS = join(__dirname, '../../../../test/snapshots/transcript/sheet');
const text = (name: string) => readFileSync(join(TRANSCRIPTS, `${name}.jsonl`), 'utf8');
const rowsIn = (name: string): JsonObject[] => text(name).split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line) as JsonObject);

/** The file route: the chain follower over the file's bytes, as `session.events` answers for a session nobody holds. */
async function fromFile(name: string): Promise<SessionEvent[]> {
  const events: SessionEvent[] = [];
  const follower = new ChainFollower(new MemoryFileReader(text(name)), SESSION as SessionId, null, (e) => e.t === 'events' && events.push(...e.events), { holders: () => 0 });
  await follower.start();
  follower.stop();
  return events;
}

/**
 * The live route: the transcript's journal, the same rows as the frames a session MAWS runs exchanges (the shapes of
 * u3-sminos-r1-bridge's journal, seq 49 to 65): the person's prompt goes out and its turn starts, the engine's rows come
 * in, a turn's end is its result, and the plugin's prompt comes in as a replayed `user` frame of the turn it starts while
 * the session is idle. A hook's added context reaches the file and has no frame of its own on the live wire.
 */
const fromJournal = (name: string): SessionEvent[] => journalToEvents(rowsIn(`${name}.journal`).map(parseJournalRow));

const drawn = (events: SessionEvent[]): Row[] => rowsOf(withAllExpanded(applyEvents(createState(null, null), events)));
type SheetRowData = Extract<Row, { kind: 'sheet' }>;
const sheetRows = (rows: Row[]) => rows.filter((row): row is SheetRowData => row.kind === 'sheet');
/** Each sheet row's lines as they read: the id (or entry), and the receipt, the line's word, or the sentence. */
const readings = (rows: Row[]) =>
  sheetRows(rows).map((row) => row.lines.map((line) => `${line.id ?? line.entry} ${line.place === 'revised_below' ? 'Revised below' : line.outcome === null ? '…' : line.outcome.how === 'answered' ? `→ ${line.outcome.receipt}` : line.outcome.how}`));
const users = (rows: Row[]) => rows.flatMap((row) => (row.kind === 'user' ? [row.text.split('\n', 1)[0]] : []));
const answerNotices = (rows: Row[]) => rows.flatMap((row) => (row.kind === 'notice' && row.class === 'answer' ? [row.text] : []));

const ASKING = ['Set up the sign-in page for the ferry booking site.', 'Passkeys are in scope too, and leave the button colour to me.'];
const DELIVERED = [['q7 Revised below', 'q8 → Nothing waiting for you.', 'q9 dismissed', 'q10 withdrawn'], ['q7 → OAuth, Passkeys'], []];

describe('a delivery fills the receipts on each carrier, and draws no bubble', () => {
  for (const [name, prompts] of [['main-plugin-prompt', []], ['main-tool-context', ['Run the checks.']], ['main-prompt-context', ['Carry on with the page.']]] as const) {
    it(`${name}, by the file`, async () => {
      const rows = drawn(await fromFile(name));
      expect(readings(rows)).toEqual(DELIVERED);
      expect(users(rows)).toEqual([...ASKING, ...prompts]); // the envelope is no one's bubble
      expect(answerNotices(rows)).toEqual(['answered: q7, q8, q12; dismissed q9, q11']);
      await expect(`${serializeRows(sheetRows(rows))}\n`).toMatchFileSnapshot(join(SNAPSHOTS, 'delivered.md')); // one drawing, whichever carrier
    });
  }

  it('main-plugin-prompt, live: the plugin’s prompt as frames through the normaliser draws the same', () => {
    const rows = drawn(fromJournal('main-plugin-prompt'));
    expect(readings(rows)).toEqual(DELIVERED);
    expect(users(rows)).toEqual(ASKING);
    expect(answerNotices(rows)).toEqual(['answered: q7, q8, q12; dismissed q9, q11']);
  });

  it('before the delivery the lines are the questions; an envelope a person typed fills nothing and is their bubble', async () => {
    const rows = drawn(await fromFile('main-typed'));
    expect(readings(rows)).toEqual([['q7 Revised below', 'q8 …', 'q9 …', 'q10 withdrawn'], ['q7 …'], []]);
    expect(users(rows)).toEqual([...ASKING, '[sheet v1] The human answered questions on your sheet.']);
    expect(answerNotices(rows)).toEqual([]);
    const live = drawn(fromJournal('main-typed'));
    expect(readings(live)).toEqual(readings(rows));
  });
});
