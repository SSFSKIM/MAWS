// Board ticket 703: the transcript's blocked calls, folded turns included, as the card column lists them and the
// transcript's rows read them. Built from the reducer's events, so a closed turn folds as the store folds it.
import type { EventId } from '@shared/graph/ids';
import { lightOf } from '@shared/graph/light-event';
import { consentMessage } from '@shared/engine/arrival';
import type { SessionEvent } from '@shared/graph/events';
import type { MessageUuid } from '@shared/graph/ids';
import { describe, expect, it } from 'vitest';
import { blockedStates, hiddenTurnsOf } from './blocked';
import { blockedCallsOf } from './blocked-list';
import { rowsOf, withAllExpanded } from './derive';
import { applyEvents, createState, type TranscriptState } from './reduce';
import type { Row } from './rows';
import { builder, type Builder } from './test-events';

const OPENING = 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: ';
const engineText = (reason: string) => `${OPENING}${reason}. If you have other tasks that don't depend on this action, continue working on those.`;
const STAND_IN = 'The server-side auto mode classifier judged this action dangerous (it gave no explanation)';

function blockedTurn(b: Builder, u: string, calls: { id: string; command: string; reason?: string; input?: Record<string, unknown> }[]): void {
  b.turn(u);
  for (const call of calls) {
    b.toolUse(call.id, 'Bash', { command: call.command, ...call.input });
    b.result(call.id, engineText(call.reason ?? STAND_IN), { isError: true, denial: 'automode-blocked' });
  }
  b.text(`msg-${u}`, 0, 'Blocked.');
  b.end([u]);
}
function grant(b: Builder, u: string, subject: string, ends = true): void {
  b.emit('turn.started', { userMessageUuid: u as MessageUuid, origin: 'human' });
  b.emit('user.message', { messageUuid: u as MessageUuid, content: consentMessage('command', subject), isReplay: false, isSynthetic: false, origin: 'human', bash: null, arrival: [{ class: 'consent', kind: 'command', subject }] });
  if (ends) b.end([u]);
}
const entryOf = (events: SessionEvent[]) => {
  const state = applyEvents(createState(null, null), events);
  return { state, rows: rowsOf(state) };
};
const cellsIn = (rows: readonly Row[]) => rows.flatMap((row) => (row.kind === 'cell' ? [row.id] : row.kind === 'group' ? row.cells.map((cell) => cell.id) : []));
const listed = (entry: { state: TranscriptState; rows: Row[] }) => blockedCallsOf(entry).unapproved.map((block) => `${block.cell} ${block.call.subject} ${block.grant}${block.again ? ' again' : ''}`);

describe('the blocked calls of a transcript, folded turns included (board ticket 703)', () => {
  it('two blocks in two ended turns, both folded: both listed newest first, with their turns and the classifier’s reason where it gave one', () => {
    const b = builder();
    blockedTurn(b, 'u1', [{ id: 't1', command: 'curl -s https://example.com', reason: 'Downloads from the network into the repository' }]);
    blockedTurn(b, 'u2', [{ id: 't2', command: 'rm -rf build' }]);
    const entry = entryOf(b.events);
    expect(cellsIn(entry.rows), 'both turns folded: their calls are not in the store’s rows').toEqual([]);
    expect(listed(entry)).toEqual(['cell:t2 rm -rf build none', 'cell:t1 curl -s https://example.com none']);
    const [newer, older] = blockedCallsOf(entry).unapproved;
    expect([newer!.turnId, older!.turnId]).toEqual(['turn:u2', 'turn:u1']);
    expect([newer!.reason, older!.reason]).toEqual([null, 'Downloads from the network into the repository']);
  });

  it('a row leaves once a grant for it is read, the grant’s turn started whether or not it has ended', () => {
    const b = builder();
    blockedTurn(b, 'u1', [{ id: 't1', command: 'make a' }]);
    blockedTurn(b, 'u2', [{ id: 't2', command: 'make b' }]);
    expect(listed(entryOf(b.events))).toHaveLength(2);
    grant(b, 'u3', 'make a');
    expect(listed(entryOf(b.events))).toEqual(['cell:t2 make b none']);
    grant(b, 'u4', 'make b', false); // its turn started, not ended
    expect(listed(entryOf(b.events))).toEqual([]);
  });

  it('a grant whose own turn is blocked again and folded: the grant, that turn’s prompt, still approves the first block', () => {
    const b = builder();
    blockedTurn(b, 'u1', [{ id: 't1', command: 'make deploy' }]);
    grant(b, 'u2', 'make deploy', false);
    b.toolUse('t2', 'Bash', { command: 'make deploy' });
    b.result('t2', engineText(STAND_IN), { isError: true, denial: 'automode-blocked' });
    b.end(['u2']);
    const entry = entryOf(b.events);
    expect(cellsIn(entry.rows), 'both turns folded').toEqual([]);
    expect(listed(entry)).toEqual(['cell:t2 make deploy none again']);
    expect(new Map(blockedCallsOf(entry).states)).toEqual(new Map(blockedStates(rowsOf(withAllExpanded(entry.state)), hiddenTurnsOf(entry.state))));
  });

  it('a block with no name (an execution flag set) is in neither answer: there is no grant to send for it', () => {
    const b = builder();
    blockedTurn(b, 'u1', [{ id: 't1', command: 'make watch', input: { run_in_background: true } }, { id: 't2', command: 'make once' }]);
    const entry = entryOf(b.events);
    expect(listed(entry)).toEqual(['cell:t2 make once none']);
    expect([...blockedCallsOf(entry).states.keys()]).toEqual(['cell:t2']);
  });
});

// RW10 G13: a launch held from a place on, what is older of it there as witnesses, never drawn
describe('the blocked calls of a launch that isn’t all here', () => {
  const placed = (events: SessionEvent[]) => events.map((event, i) => ({ ...event, seq: i + 1, id: `app:l:${i + 1}:0` as EventId }) as SessionEvent);
  const heldFrom = (events: SessionEvent[], seq: number) => {
    const state = applyEvents(createState(null, null, { launchId: 'l', seq, idx: 0 }), events);
    return { state, rows: rowsOf(state) };
  };
  it('lists one whose turn is only witnessed as the whole launch does', () => {
    const b = builder();
    blockedTurn(b, 'u1', [{ id: 't1', command: 'make a' }]);
    const first = b.events.length;
    blockedTurn(b, 'u2', [{ id: 't2', command: 'make b' }]);
    const events = placed(b.events);
    const entry = heldFrom(events, first + 1);
    expect(entry.rows.some((row) => row.turnId === 'turn:u1')).toBe(false);
    expect(listed(entry)).toEqual(listed(entryOf(events)));
    expect(listed(entry)).toHaveLength(2);
  });
  it('says which call isn’t here whole, a grant that begins as it does no answer to whether it was approved', () => {
    const b = builder();
    const command = `make ${'a very long target '.repeat(200)}`;
    blockedTurn(b, 'u1', [{ id: 't1', command }]);
    const first = b.events.length;
    b.turn('u2');
    const cut = (events: SessionEvent[]) => heldFrom(placed(events).map((event) => (event.kind === 'tool.use' ? (lightOf(event) as SessionEvent) : event)), first + 1);
    const [block] = blockedCallsOf(cut(b.events)).unapproved;
    expect(block!.cut).toBe(placed(b.events).find(({ kind }) => kind === 'tool.use')!.id);
    expect(command.startsWith(block!.call.subject) && block!.call.subject.length < command.length).toBe(true);
    b.end(['u2']);
    grant(b, 'u3', `${command.slice(0, -2)}x `);
    expect(blockedCallsOf(cut(b.events)).unapproved.map(({ cell, cut: event }) => [cell, event])).toEqual([[block!.cell, block!.cut]]);
    expect(listed(heldFrom(placed(b.events), first + 1)), 'once it is whole').toHaveLength(1);
    grant(b, 'u4', command);
    expect(listed(heldFrom(placed(b.events), first + 1))).toEqual([]);
  });
});
