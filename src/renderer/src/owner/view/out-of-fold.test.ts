// Board ticket 703: the to-human view (MAWS's mirror) draws a blocked call nobody approved in the newest turn that ended
// under its stretch's record line while the stretch is closed, at its place while it is open; a jump to it opens none.
import { consentMessage } from '@shared/engine/arrival';
import type { SessionEvent } from '@shared/graph/events';
import { describe, expect, it } from 'vitest';
import { rowsOf } from '../../transcript/model/derive';
import { applyEvents, createState, type TranscriptState } from '../../transcript/model/reduce';
import type { Row } from '../../transcript/model/rows';
import { builder, uuid, type Builder } from '../../transcript/model/test-events';
import { mirrorRows, stretchHolding, stretchesOf } from './mirror';

const OPENING = 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: ';
const engineText = (reason: string) => `${OPENING}${reason}. If you have other tasks that don't depend on this action, continue working on those.`;
const COMMAND = 'curl -s https://example.com';
const stateOf = (events: SessionEvent[]) => applyEvents(createState(null, null), events);
const withUi = (state: TranscriptState, ui: Partial<TranscriptState['ui']>): TranscriptState => ({ ...state, memo: new Map(), ui: { ...state.ui, ...ui, version: state.ui.version + 1, global: state.ui.global + 1 } });
const shape = (rows: readonly Row[]) => rows.filter((row) => row.kind !== 'time').map((row) => (row.kind === 'cell' ? `cell ${row.toolUseId}${row.outOfFold ? ` (${row.outOfFold})` : ''}` : row.kind));
function blockedTurn(b: Builder, u: string) {
  b.turn(u);
  b.toolUse('t1-ok', 'Bash', { command: 'ls' });
  b.result('t1-ok', 'a.txt');
  b.toolUse('t1', 'Bash', { command: COMMAND });
  b.result('t1', engineText('Fetches from the internet'), { isError: true, denial: 'automode-blocked' });
  b.text(`m-${u}`, 0, 'I could not fetch the page because the command was blocked. Want me to try another way?');
  b.end([u]);
}
const grant = (b: Builder, u: string) => {
  b.emit('turn.started', { userMessageUuid: uuid(u), origin: 'human' });
  b.emit('user.message', { messageUuid: uuid(u), content: consentMessage('command', COMMAND), isReplay: false, isSynthetic: false, origin: 'human', bash: null, arrival: [{ class: 'consent', kind: 'command', subject: COMMAND }] });
};

describe('the to-human view (the mirror)', () => {
  const report = (state: TranscriptState) => rowsOf(withUi(state, { noTurnFold: true }));
  const drawn = (rows: Row[], open: Set<string> = new Set()) => shape(mirrorRows(rows, { openStretches: open }));

  it('draws the blocked row under its stretch’s record line while the stretch is closed; opened, at its place once', () => {
    const b = builder();
    blockedTurn(b, 'u1');
    const rows = report(stateOf(b.events));
    expect(shape(rows)).toEqual(['user', 'cell t1-ok', 'cell t1 (place)', 'assistant_text', 'divider']);
    expect(drawn(rows)).toEqual(['user', 'record_fold', 'cell t1 (place)']); // the answer is no message: it is the record's
    const [stretch] = stretchesOf(rows);
    expect(drawn(rows, new Set([stretch.key]))).toEqual(['user', 'cell t1-ok', 'cell t1 (place)', 'assistant_text', 'record_fold', 'divider']);
  });

  it('a jump to it opens no stretch: it is in sight under the record line', () => {
    const b = builder();
    blockedTurn(b, 'u1');
    const rows = report(stateOf(b.events));
    expect(stretchHolding(rows, 'cell:t1' as never)).toBeNull();
    expect(stretchHolding(rows, 'cell:t1-ok' as never)).not.toBeNull();
  });

  it('once its grant is read the row is a member of its record like any other call', () => {
    const b = builder();
    blockedTurn(b, 'u1');
    grant(b, 'g1');
    const rows = report(stateOf(b.events));
    expect(drawn(rows).filter((row) => row.startsWith('cell'))).toEqual([]);
  });
});
