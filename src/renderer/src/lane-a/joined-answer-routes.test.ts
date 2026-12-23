// Ticket 704 (docs/doperpowers/plans/2026-11-15-envelope-split.md, M2; Acceptance 3, 4 and 8): where the
// engine joined MAWS's answer envelope and the person's prompt into one user message, the producers tell it as the
// person's message and, directly after it under the same uuid, one message per envelope, on every route. The probes'
// recordings are drawn as arrival-routes.test.ts draws one: from the engine's file through the chain follower, from the
// same rows through the reader of another machine's rows (`freshSource`), and from the journal through the engine
// host's normaliser. The cases no recording holds are made by hand in the recorded form, and say so. It lives beside the
// reader of another machine's rows: it reads the composer's recall and Edit's prefill, whose graph is the renderer's.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { JsonObject } from 'desk-hub/protocol';
import { describe, expect, it } from 'vitest';
import type { Anchor } from '@shared/anchor/anchor';
import { anchoredMessage } from '@shared/anchor/message';
import type { SessionEvent } from '@shared/graph/events';
import type { SessionId } from '@shared/graph/ids';
import { askSteerText, parseAskSteer } from '@shared/maws/ask';
import type { AskQuestion } from '@shared/maws/tools';
import { TranscriptRecordSchema } from '@shared/wire/transcript';
import { createBackfillContext, recordToEvents } from '../../../engine-host/fs/backfill';
import { ChainFollower } from '../../../engine-host/fs/chain-follower';
import { FIXTURE_DIR, loadUxwaveJournal } from '../../../../test/support/fixtures';
import { MemoryFileReader } from '../../../../test/support/memory-reader';
import { PROBE_JOINS, U4B_JOINS, recordedJoin, type Content } from '../../../../test/support/recorded-joins';
import { recallEntries, recallText } from '../composer/editor/history';
import { rowPrefill } from '../composer/edit-prefill';
import { journalToEvents } from '../transcript/dev/journal';
import { turnActivity } from '../transcript/model/activity';
import { rowsOf, withAllExpanded } from '../transcript/model/derive';
import { applyEvents, createState, type TranscriptState } from '../transcript/model/reduce';
import type { Row } from '../transcript/model/rows';
import { copiedUserText } from '../transcript/model/user-text';
import { freshSource, subagentLookupOf } from './plane-transcript';
import { Chain } from './test-support/chain-rows';

type UserRow = Extract<Row, { kind: 'user' }>;
type AskRow = Extract<Row, { kind: 'ask' }>;
type UserEvent = Extract<SessionEvent, { kind: 'user.message' }>;

const recorded = (name: string): string => readFileSync(join(FIXTURE_DIR, 'uxwave', `${name}.transcript.jsonl`), 'utf8');
const rowsIn = (text: string): JsonObject[] => text.split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line) as JsonObject);
/** The recording's own session id. */
const sessionOf = (text: string): string => rowsIn(text).map((row) => row.sessionId).find((id): id is string => typeof id === 'string')!;

/** The file route: the chain follower over the file's bytes, as `session.events` answers for a session nobody holds. */
async function fromFile(text: string): Promise<SessionEvent[]> {
  const events: SessionEvent[] = [];
  const follower = new ChainFollower(new MemoryFileReader(text), sessionOf(text) as SessionId, null, (e) => e.t === 'events' && events.push(...e.events), { holders: () => 0 });
  await follower.start();
  follower.stop();
  return events;
}
/** The remote route: the same rows, each with its uuid, through the reader of another machine's rows. */
const fromRows = (text: string): Promise<SessionEvent[]> => freshSource(rowsIn(text).filter((row) => typeof row.uuid === 'string'), sessionOf(text), subagentLookupOf([])).snapshot();
/** The live route: the journal through the engine host's normaliser, as a session MAWS runs reaches the window. */
const fromJournal = (name: string): SessionEvent[] => journalToEvents(loadUxwaveJournal(name));

const stateOf = (events: SessionEvent[]): TranscriptState => applyEvents(createState(null, null), events);
const drawn = (state: TranscriptState): Row[] => rowsOf(withAllExpanded(state));
const users = (rows: Row[]) => rows.filter((row): row is UserRow => row.kind === 'user');
const asks = (rows: Row[]) => rows.filter((row): row is AskRow => row.kind === 'ask');
const messages = (events: SessionEvent[]) => events.filter((event): event is UserEvent => event.kind === 'user.message');
const textOf = (content: Content) => (typeof content === 'string' ? content : content.flatMap((block) => (block.type === 'text' ? [String(block.text)] : [])).join('\n\n'));
const holdsEnvelope = (text: string) => text.includes('[MAWS ask') || text.includes('```json');
// the prompt as its row draws it: its text, and the image beside it where it carried one (probe 3)
const promptText = (prompt: Content) => textOf(prompt);
const attachmentKinds = (prompt: Content) => (typeof prompt === 'string' ? [] : prompt.flatMap((block) => (block.type === 'text' ? [] : ['image'])));

// ---------------------------------------------------------------------------------------------------------------------
// The person's row and the capsule on each road (Acceptance 3 and 4)

const ROADS = ['journal', 'file', 'rows'] as const;
type Road = (typeof ROADS)[number];
async function eventsOn(name: string, road: Road): Promise<SessionEvent[]> {
  if (road === 'journal') return fromJournal(name);
  return road === 'file' ? fromFile(recorded(name)) : fromRows(recorded(name));
}
const summary = (rows: Row[]) => ({
  users: users(rows).map((row) => [row.messageUuid, row.text, row.attachments.map((attachment) => attachment.kind)]),
  asks: asks(rows).map((row) => [row.askId, row.state, row.answers]),
});

describe('the person’s row and the capsule, drawn from each road (Acceptance 3 and 4)', () => {
  describe.each([...PROBE_JOINS, ...U4B_JOINS])('%s, from the journal', (name) => {
    const { joined, envelopes, prompt } = recordedJoin(name);

    it('one user row for the joined message, under the last-written uuid, its text exactly the prompt; Copy, Edit’s prefill and the up-arrow’s entry the same', () => {
      const state = stateOf(fromJournal(name));
      const own = users(drawn(state)).filter((row) => row.messageUuid === joined.uuid);
      if (prompt === null) {
        expect(own).toEqual([]); // envelopes alone, each answered here: no bubble
        return;
      }
      expect(own).toHaveLength(1);
      const [row] = own;
      expect(row!.text).toBe(promptText(prompt));
      expect(row!.attachments.map((attachment) => attachment.kind)).toEqual(attachmentKinds(prompt));
      expect(copiedUserText(row!)).toBe(promptText(prompt));
      expect(rowPrefill(row!).text).toBe(promptText(prompt));
      // u704-rewind-1's joined message was rewound (probe 2): its turn is not among the turn activity's, so the recall
      // passes it over (M1's discovery)
      if (name !== 'u704-rewind-1') expect(recallEntries(drawn(state), turnActivity(state), []).map(recallText)).toContain(promptText(prompt));
    });

    if (name.startsWith('u704-')) {
      it('with the recorded call, each ask’s capsule reads answered with its envelope’s answers', () => {
        const drawnAsks = asks(drawn(stateOf(fromJournal(name))));
        for (const envelope of envelopes) {
          const steer = parseAskSteer(envelope)!;
          expect(drawnAsks.find((row) => row.askId === steer.askId)).toMatchObject({ state: 'answered', answers: steer.result.answers });
        }
      });
    }
  });

  it.each(PROBE_JOINS)('%s: the three roads draw the same user rows and capsules', async (name) => {
    const [journal, file, rows] = await Promise.all(ROADS.map(async (road) => summary(drawn(stateOf(await eventsOn(name, road))))));
    expect(rows).toEqual(file);
    expect(journal).toEqual(file);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// A rewind to a joined message, and a join that carries an anchored comment (Acceptance 8)

describe('a rewind to the joined message (u704-rewind-1, probe 2): the prefill is the person’s words and the tooltip holds no envelope (Acceptance 8)', () => {
  const { prompt } = recordedJoin('u704-rewind-1');
  const boundaries = (rows: Row[]) => rows.filter((row): row is Extract<Row, { kind: 'boundary' }> => row.kind === 'boundary' && row.boundaryKind === 'rewind');

  it('live: the boundary’s prefill, from the engine’s answer (seq 771), is the prompt, and so is its tooltip', () => {
    const events = fromJournal('u704-rewind-1');
    expect(events.filter((event) => event.kind === 'boundary.rewind').map((event) => event.prefillText)).toEqual([prompt]);
    expect(boundaries(drawn(stateOf(events))).map((row) => row.detail)).toEqual([prompt]);
  });

  // board ticket 740: the anchor's one-line text is the session's latest prompt, not the rewound one's; the file's route
  // passes none and the tooltip is the rewound row's own words, whole, as on the live route
  it('from the file: the tooltip is the rewound row’s words, the prompt whole; the anchor’s one-line text plays no part', async () => {
    const events = await fromFile(recorded('u704-rewind-1'));
    expect(events.filter((event) => event.kind === 'boundary.rewind').map((event) => event.prefillText)).toEqual([null]);
    expect(boundaries(drawn(stateOf(events))).map((row) => row.detail)).toEqual([prompt]);
  });
});

describe('made by hand in the recorded form: an anchored comment joined with an envelope (Acceptance 8)', () => {
  const ANCHOR: Anchor = { kind: 'file-line', locator: '/work/src/grid.ts#L12', label: 'grid.ts:12', path: '/work/src/grid.ts', line: 12 };

  it('u704-end-prompt-first-1 with its prompt member written by the anchor’s own writer: the row keeps its anchor and its frame, and the envelope answers its ask', async () => {
    const { joined, envelopes } = recordedJoin('u704-end-prompt-first-1');
    const comment = anchoredMessage({ anchor: ANCHOR, text: 'Why is this column so wide?', destination: 'main', screenshot: false });
    // the engine's one line for the join, prompt first, its content the members with one newline between
    const lines = recorded('u704-end-prompt-first-1')
      .split('\n')
      .map((line) => {
        if (line.trim() === '') return line;
        const row = JSON.parse(line) as JsonObject & { message?: { content?: unknown } };
        return row.uuid === joined.uuid && row.type === 'user' ? JSON.stringify({ ...row, message: { ...row.message, content: `${comment}\n${envelopes[0]!}` } }) : line;
      });
    const rows = drawn(stateOf(await fromFile(lines.join('\n'))));
    const own = users(rows).filter((row) => row.messageUuid === joined.uuid);
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ text: 'Why is this column so wide?', anchor: ANCHOR, anchorFrame: { destination: 'main', screenshot: false } });
    const steer = parseAskSteer(envelopes[0]!)!;
    expect(asks(rows).find((row) => row.askId === steer.askId)).toMatchObject({ state: 'answered', answers: steer.result.answers });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// A literal envelope in a prompt of human origin, wherever it was typed (decision 5): made by hand

const LAYOUT: AskQuestion = { id: 'q1', question: 'Which layout should the page use?', header: 'Layout', modality: 'choice', options: [{ label: 'Grid' }, { label: 'List' }] };
const ASK_ID = 'toolu_01HandMadeAskForTicket704';
const ENVELOPE = askSteerText(ASK_ID, [LAYOUT], [{ id: 'q1', question: LAYOUT.question, status: 'answered', value: ['Grid'] }]);
const WORDS = 'Use the grid, and keep the header.';

/** A turn of a prompt typed at a terminal, staging (by hand) MAWS's non-blocking ask's call and its result where `ask`. */
function typedTurn(c: Chain, ask: boolean): void {
  c.row('user', { origin: { kind: 'human' }, promptSource: 'typed', entrypoint: 'cli', promptId: 'p1', message: { role: 'user', content: 'Ask me which layout to use, then wait twelve seconds.' } });
  if (!ask) return;
  const call = c.assistant([{ type: 'tool_use', id: ASK_ID, name: 'mcp__maws__ask', input: { blocking: false, questions: [LAYOUT] } }]);
  const result = JSON.stringify({ status: 'asked', askId: ASK_ID });
  c.row('user', { message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: ASK_ID, content: [{ type: 'text', text: result }] }] }, sourceToolAssistantUUID: call.uuid, toolUseResult: [{ type: 'text', text: result }] }, call);
}

function outcomes(rows: Row[], ask: boolean) {
  expect(users(rows).some((row) => holdsEnvelope(row.text))).toBe(false);
  // board ticket 711: the envelope's block names the pick by its place; the ask's row reads it back to the label
  if (ask) expect(asks(rows).map((row) => [row.askId, row.state, row.answers])).toEqual([[ASK_ID, 'answered', [{ id: 'q1', question: '', status: 'answered', value: ['Grid'] }]]]);
  else expect(asks(rows)).toEqual([]);
}

describe('made by hand: a terminal’s queued prompt that holds a literal envelope (decision 5; Acceptance 8)', () => {
  // the recorded shape of w1-terminal-queued.jsonl line 26 (a `queued_command` attachment, origin human, `entrypoint: "cli"`)
  const QUEUED = '5e7c0de0-0000-4000-8000-000000000704';
  function session(ask: boolean): SessionEvent[] {
    const c = new Chain('d7040001');
    typedTurn(c, ask);
    const call = c.call('toolu_01HandMadeWait');
    c.row('attachment', { attachment: { type: 'queued_command', prompt: `${WORDS}\n${ENVELOPE}`, source_uuid: QUEUED, commandMode: 'prompt', origin: { kind: 'human' }, timestamp: '2026-10-18T10:00:05.000Z', humanTurn: true }, userType: 'external', entrypoint: 'cli' });
    c.result('toolu_01HandMadeWait', call);
    c.answer('The grid it is.');
    c.end();
    const ctx = createBackfillContext({ sessionId: 'sess-chain' as SessionId, agent: null });
    return c.rows.flatMap((row) => recordToEvents(TranscriptRecordSchema.parse(row), ctx));
  }

  it.each([true, false])('through recordToEvents and the model, with the ask’s call in the session (staged by hand): %s. The person’s row holds the words alone; the envelope answers its ask where the session holds it, and nothing of it is drawn where it does not', (ask) => {
    const events = session(ask);
    expect(messages(events).filter((event) => event.messageUuid === QUEUED).map((event) => event.content)).toEqual([WORDS, ENVELOPE]);
    const rows = drawn(stateOf(events));
    expect(users(rows).filter((row) => row.messageUuid === QUEUED).map((row) => row.text)).toEqual([WORDS]);
    outcomes(rows, ask);
  });
});

describe('made by hand: an undone input that holds a literal envelope, through the reader of another machine’s rows (decision 5; Acceptance 8)', () => {
  async function session(ask: boolean) {
    const c = new Chain('d7040002');
    typedTurn(c, ask);
    c.answer('Asked.');
    c.end();
    // the machine marks it off the chain, and the session never read it
    const lost = c.prompt(`${WORDS}\n${ENVELOPE}`);
    const events = await freshSource(c.rows, 'sess-chain', subagentLookupOf([]), null, new Set([lost.uuid as string])).snapshot();
    return { events, lost: lost.uuid as string };
  }

  it.each([true, false])('with the ask’s call in the session (staged by hand): %s. The row drawn “Not read” holds the words alone, and the envelope is read to the same two outcomes', async (ask) => {
    const { events, lost } = await session(ask);
    const own = events.filter((event) => event.id === lost || event.id.startsWith(`${lost}#`));
    expect(own.map((event) => [event.kind, event.kind === 'user.message' ? event.content : event.kind === 'command.lifecycle' ? event.state : null])).toEqual([
      ['user.message', WORDS],
      ['user.message', ENVELOPE],
      ['command.lifecycle', 'discarded'],
    ]);
    const rows = drawn(stateOf(events));
    expect(users(rows).filter((row) => row.messageUuid === lost).map((row) => [row.text, row.dropped])).toEqual([[WORDS, true]]);
    outcomes(rows, ask);
  });
});
