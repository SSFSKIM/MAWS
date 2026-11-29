// Board ticket 703: the transcript's blocked calls, folded turns included, as the card column lists them and the
// transcript's rows read them. Built from the reducer's events, so a closed turn folds as the store folds it.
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

  it('each state is the one the rule gives over every row drawn open, the transcript’s reading of the row', () => {
    const b = builder();
    blockedTurn(b, 'u1', [{ id: 't1', command: 'make deploy' }]);
    grant(b, 'u2', 'make deploy');
    blockedTurn(b, 'u3', [{ id: 't3', command: 'make deploy' }, { id: 't4', command: 'make publish' }]);
    const entry = entryOf(b.events);
    const open = rowsOf(withAllExpanded(entry.state));
    const rule = blockedStates(open, hiddenTurnsOf(entry.state));
    expect(new Map(blockedCallsOf(entry).states)).toEqual(new Map(rule));
    expect(listed(entry), 'the approved block leaves; the retry blocked again stays').toEqual(['cell:t4 make publish none', 'cell:t3 make deploy none again']);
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

  it('a turn opened by the reader reads as it is drawn, and a transcript with no block gives the one empty answer', () => {
    const b = builder();
    blockedTurn(b, 'u1', [{ id: 't1', command: 'make a' }]);
    const folded = entryOf(b.events);
    const ui = { ...folded.state.ui, expandedTurns: new Set(folded.state.order) };
    const state = { ...folded.state, ui: { ...ui, version: ui.version + 1, global: ui.global + 1 } };
    const opened = { state, rows: rowsOf(state) };
    expect(cellsIn(opened.rows)).toContain('cell:t1');
    expect(listed(opened)).toEqual(listed(folded));
    const plain = builder();
    plain.turn('u1');
    plain.end(['u1']);
    expect(blockedCallsOf(entryOf(plain.events))).toBe(blockedCallsOf(undefined));
  });

  it('the same rows give the same answer, so a selector over it settles', () => {
    const b = builder();
    blockedTurn(b, 'u1', [{ id: 't1', command: 'make a' }]);
    const entry = entryOf(b.events);
    expect(blockedCallsOf(entry)).toBe(blockedCallsOf({ ...entry }));
  });
});
