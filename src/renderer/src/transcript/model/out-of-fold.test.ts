// Board ticket 703 (the owner's ruling of 2026-11-15 on U1c's card 3, "Yes, in the newest turn"): a call auto mode
// blocked that nobody has approved stays in view in the newest turn that ended. While the turn's fold is closed it is
// drawn under the turn's line with its control; opened, the fold draws it at its place and only there; it returns into
// the fold once a grant for it is in the record (read or waiting), or once a newer turn has ended. The same from the
// wire and from the file (probe E's recording, u1c-e-1; probe B's u1c-b-1). The to-human view's drawing of it is tested
// beside the mirror (owner/view/out-of-fold.test.ts).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { consentMessage } from '@shared/engine/arrival';
import type { SessionEvent } from '@shared/graph/events';
import type { SessionId } from '@shared/graph/ids';
import { describe, expect, it } from 'vitest';
import { ChainFollower } from '../../../../engine-host/fs/chain-follower';
import { FIXTURE_DIR, loadUxwaveJournal } from '../../../../../test/support/fixtures';
import { MemoryFileReader } from '../../../../../test/support/memory-reader';
import { journalToEvents } from '../dev/journal';
import { restingRows, rowsOf } from './derive';
import { applyEvents, createState, type TranscriptState } from './reduce';
import type { Row } from './rows';
import { builder, uuid, type Builder } from './test-events';

const OPENING = 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: ';
const engineText = (reason: string) => `${OPENING}${reason}. If you have other tasks that don't depend on this action, continue working on those.`;
const COMMAND = 'curl -s https://example.com';

const stateOf = (events: SessionEvent[]) => applyEvents(createState(null, null), events);
const withUi = (state: TranscriptState, ui: Partial<TranscriptState['ui']>): TranscriptState => ({ ...state, memo: new Map(), ui: { ...state.ui, ...ui, version: state.ui.version + 1, global: state.ui.global + 1 } });
/** The rows in order: a cell by its call and where it stands out of the fold, every other row by its kind. */
const shape = (rows: readonly Row[]) => rows.filter((row) => row.kind !== 'time').map((row) => (row.kind === 'cell' ? `cell ${row.toolUseId}${row.outOfFold ? ` (${row.outOfFold})` : ''}` : row.kind));

// A turn: a command that ran, a command auto mode blocked, the agent's answer.
function blockedTurn(b: Builder, u: string, call = 't1', command = COMMAND) {
  b.turn(u);
  b.toolUse(`${call}-ok`, 'Bash', { command: 'ls' });
  b.result(`${call}-ok`, 'a.txt');
  b.toolUse(call, 'Bash', { command });
  b.result(call, engineText('Fetches from the internet'), { isError: true, denial: 'automode-blocked' });
  b.text(`m-${u}`, 0, 'I could not fetch the page because the command was blocked. Want me to try another way?');
  b.end([u]);
}
const grant = (b: Builder, u: string, command = COMMAND, started = true) => {
  if (started) b.emit('turn.started', { userMessageUuid: uuid(u), origin: 'human' });
  b.emit('user.message', { messageUuid: uuid(u), content: consentMessage('command', command), isReplay: false, isSynthetic: false, origin: 'human', bash: null, arrival: [{ class: 'consent', kind: 'command', subject: command }] });
};

describe('a blocked call nobody approved, in the newest turn that ended', () => {
  it('stands under the turn’s line while the fold is closed, once; opened, the fold draws it at its place and nowhere else', () => {
    const b = builder();
    blockedTurn(b, 'u1');
    const state = stateOf(b.events);
    expect(shape(rowsOf(state))).toEqual(['user', 'assistant_text', 'divider', 'cell t1 (line)']);
    const turn = state.order[0];
    expect(shape(rowsOf(withUi(state, { expandedTurns: new Set([turn]) })))).toEqual(['user', 'cell t1-ok', 'cell t1 (place)', 'assistant_text', 'divider']);
  });

  it('the turn’s line still counts it, and its count’s link finds the row in the list', () => {
    const b = builder();
    blockedTurn(b, 'u1');
    const rows = rowsOf(stateOf(b.events));
    const line = rows.find((row): row is Extract<Row, { kind: 'divider' }> => row.kind === 'divider')!;
    expect(line.autoDenied).toBe(1);
    expect(rows.some((row) => row.id === line.firstDeniedCell)).toBe(true);
  });

  it('stays while a newer turn runs, and returns into its fold once a newer turn has ended', () => {
    const b = builder();
    blockedTurn(b, 'u1');
    b.turn('u2', 'Try another way');
    b.text('m-u2', 0, 'Trying');
    expect(shape(rowsOf(stateOf(b.events)))).toEqual(['user', 'assistant_text', 'divider', 'cell t1 (line)', 'user', 'assistant_text', 'divider']);
    b.end(['u2']);
    expect(shape(rowsOf(stateOf(b.events))).filter((row) => row.startsWith('cell'))).toEqual([]);
  });

  it('a newer turn’s own block stands, the older one’s is folded', () => {
    const b = builder();
    blockedTurn(b, 'u1', 't1');
    blockedTurn(b, 'u2', 't2', 'curl -s https://example.org');
    expect(shape(rowsOf(stateOf(b.events))).filter((row) => row.startsWith('cell'))).toEqual(['cell t2 (line)']);
  });

  it('returns into the fold once its grant is read, and while its grant waits; a dropped grant leaves it standing', () => {
    const read = builder();
    blockedTurn(read, 'u1');
    grant(read, 'g1');
    expect(shape(rowsOf(stateOf(read.events))).filter((row) => row.startsWith('cell'))).toEqual([]);

    const waiting = builder();
    blockedTurn(waiting, 'u1');
    grant(waiting, 'g1', COMMAND, false); // written, the engine has not started it
    expect(shape(rowsOf(stateOf(waiting.events))).filter((row) => row.startsWith('cell'))).toEqual([]);

    const other = builder();
    blockedTurn(other, 'u1');
    grant(other, 'g1', 'curl -s https://example.org', false); // a grant for another command
    expect(shape(rowsOf(stateOf(other.events))).filter((row) => row.startsWith('cell'))).toEqual(['cell t1 (line)']);
  });

  it('a call auto mode blocked that no grant can name (an execution flag set) stays in its fold', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: COMMAND, run_in_background: true });
    b.result('t1', engineText('Fetches from the internet'), { isError: true, denial: 'automode-blocked' });
    b.text('m1', 0, 'Blocked.');
    b.end(['u1']);
    expect(shape(rowsOf(stateOf(b.events)))).toEqual(['user', 'assistant_text', 'divider']);
  });

  it('a call denied by a rule stays in its fold', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: COMMAND });
    b.result('t1', 'Refused by a rule.', { isError: true, denial: 'permission-rule' });
    b.text('m1', 0, 'Denied.');
    b.end(['u1']);
    expect(shape(rowsOf(stateOf(b.events)))).toEqual(['user', 'assistant_text', 'divider']);
  });
});

describe('probe E’s recording, from the wire and from the file (u1c-e-1)', () => {
  const SESSION = '0f0e0d0c-0000-4000-8000-00000000c0de' as SessionId;
  const fromFile = async (name: string): Promise<SessionEvent[]> => {
    const events: SessionEvent[] = [];
    const follower = new ChainFollower(new MemoryFileReader(readFileSync(join(FIXTURE_DIR, 'uxwave', `${name}.transcript.jsonl`))), SESSION, null, (e) => e.t === 'events' && events.push(...e.events), { holders: () => 0 });
    await follower.start();
    follower.stop();
    return events;
  };
  const isGrant = (event: SessionEvent) => event.kind === 'user.message' && typeof event.content === 'string' && event.content.startsWith('Permission granted');
  const standing = (events: SessionEvent[]) => rowsOf(stateOf(events)).flatMap((row) => (row.kind === 'cell' && row.outOfFold !== undefined ? [`${row.label} (${row.outOfFold})`] : []));

  it('before the grant the blocked row stands under its turn’s line; with the grant read it is folded; the same on both routes', async () => {
    const routes = { live: journalToEvents(loadUxwaveJournal('u1c-e-1')), file: await fromFile('u1c-e-1') };
    const before = Object.entries(routes).map(([route, events]) => [route, standing(events.slice(0, events.findIndex(isGrant)))]);
    expect(before[0][1]).toHaveLength(1);
    expect(before[0][1][0]).toMatch(/^Auto mode blocked: `curl .*\(line\)$/);
    expect(before[1]).toEqual(['file', before[0][1]]);
    for (const [route, events] of Object.entries(routes)) expect(standing(events), `${route}, whole`).toEqual([]);
  });
});

// The medium review of d99055aae..961b6f263, its findings 1, 2, 3 and 5.
describe('the review’s cases', () => {
  const SESSION = '0f0e0d0c-0000-4000-8000-00000000c0de' as SessionId;
  const fromFile = async (name: string): Promise<SessionEvent[]> => {
    const events: SessionEvent[] = [];
    const follower = new ChainFollower(new MemoryFileReader(readFileSync(join(FIXTURE_DIR, 'uxwave', `${name}.transcript.jsonl`))), SESSION, null, (e) => e.t === 'events' && events.push(...e.events), { holders: () => 0 });
    await follower.start();
    follower.stop();
    return events;
  };
  const cells = (rows: readonly Row[]) => shape(rows).filter((row) => row.startsWith('cell'));

  // (1) A grant the engine read at a step of the same turn stands after its call there: it is matched with the call at
  // its place, so the folded turn draws nothing under its line (u1c-b-1: the grant steered in, the retry ran)
  it('a grant read in the blocked call’s own turn approves it: folded, nothing stands under the line (u1c-b-1, wire and file)', async () => {
    for (const [route, events] of Object.entries({ live: journalToEvents(loadUxwaveJournal('u1c-b-1')), file: await fromFile('u1c-b-1') })) {
      const rows = rowsOf(stateOf(events));
      expect(rows.filter((row) => row.kind === 'cell' && row.outOfFold !== undefined), route).toEqual([]);
    }
  });

  it('a grant steered into the same turn after the block: nothing stands under the line', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: COMMAND });
    b.result('t1', engineText('Fetches from the internet'), { isError: true, denial: 'automode-blocked' });
    b.emit('user.message', { messageUuid: uuid('g1'), content: consentMessage('command', COMMAND), isReplay: false, isSynthetic: false, origin: 'human', bash: null, arrival: [{ class: 'consent', kind: 'command', subject: COMMAND }] });
    b.emit('command.lifecycle', { commandUuid: uuid('g1'), state: 'started' });
    b.toolUse('t2', 'Bash', { command: COMMAND });
    b.result('t2', 'ok');
    b.text('m1', 0, 'Fetched.');
    b.end(['u1', 'g1']);
    expect(cells(rowsOf(stateOf(b.events)))).toEqual([]);
  });

  // (2) A grant withdrawn before the engine started it closes its turn with no work: that turn never ended
  it('a dropped grant’s turn is no newer turn that ended: the block stands while it waits, and after it is withdrawn', () => {
    const b = builder();
    blockedTurn(b, 'u1');
    grant(b, 'g1', COMMAND, false);
    expect(cells(rowsOf(stateOf(b.events))), 'waiting').toEqual([]);
    b.emit('command.lifecycle', { commandUuid: uuid('g1'), state: 'cancelled' });
    expect(cells(rowsOf(stateOf(b.events))), 'withdrawn').toEqual(['cell t1 (line)']);
  });

  // (3) A host that knows the newest turn ended before its record does (a terminal session's bridge): the drawing closes
  // it (`restingRows`), and its block is the one that stands, the older turn's folded
  it('a turn drawn closed by the host’s word is the newest that ended', () => {
    const b = builder();
    blockedTurn(b, 'u1', 't1');
    b.turn('u2');
    b.toolUse('t2', 'Bash', { command: 'curl -s https://example.org' });
    b.result('t2', engineText('Fetches from the internet'), { isError: true, denial: 'automode-blocked' });
    b.text('m-u2', 0, 'Blocked again.');
    const state = stateOf(b.events);
    const stored = rowsOf(state);
    expect(cells(stored), 'the store: the turn runs').toEqual(['cell t1 (line)', 'cell t2']);
    expect(cells(restingRows(state, stored)), 'drawn at rest').toEqual(['cell t2 (place)']);
  });

  // (5) A replayed call an earlier, opened turn already draws (the same row id) leaves the newest turn's other blocks
  // their place under its line, and is not drawn twice
  it('the newest turn’s blocks are placed call by call: a row id an earlier turn draws is not added again, the others are', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: COMMAND });
    b.result('t1', engineText('Fetches from the internet'), { isError: true, denial: 'automode-blocked' });
    b.end(['u1']);
    b.turn('u2');
    b.toolUse('t1', 'Bash', { command: COMMAND }); // the same call, replayed
    b.result('t1', engineText('Fetches from the internet'), { isError: true, denial: 'automode-blocked' });
    b.toolUse('t2', 'Bash', { command: 'curl -s https://example.org' });
    b.result('t2', engineText('Fetches from the internet'), { isError: true, denial: 'automode-blocked' });
    b.text('m-u2', 0, 'Both blocked.');
    b.end(['u2']);
    const state = stateOf(b.events);
    const opened = withUi(state, { expandedTurns: new Set([state.order[0]]) });
    const rows = rowsOf(opened);
    expect(shape(rows)).toEqual(['user', 'cell t1', 'divider', 'user', 'assistant_text', 'divider', 'cell t2 (line)']);
  });

  // The second review's finding 2: a newer turn the host's word closes but the drawing shows nothing of (an engine turn
  // with no work) retires no block: the older turn's block stays under its line
  it('a turn drawn closed that draws nothing leaves the older turn’s block standing', () => {
    const b = builder();
    blockedTurn(b, 'u1');
    b.emit('turn.started', { userMessageUuid: null, origin: 'engine' });
    const state = stateOf(b.events);
    const stored = rowsOf(state);
    expect(cells(stored), 'the store').toEqual(['cell t1 (line)']);
    expect(cells(restingRows(state, stored)), 'drawn at rest').toEqual(['cell t1 (line)']);
  });
});
