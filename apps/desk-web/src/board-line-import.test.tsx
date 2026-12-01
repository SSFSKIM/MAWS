// @vitest-environment happy-dom
// A task's line as a surface with no board of its machine draws it (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-
// app.md Q12; M3's Proves): through MAWS's `src/renderer/src/attention/BoardLine` alone, in the desk's own test project,
// which bundles MAWS's renderer modules as they stand. Under the transcript actions' default, which opens no board, the
// line reads the same and offers no Open; where the actions open one, it does, for this machine's task alone.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AttentionItem } from '@shared/graph/attention';
import type { MachineRef } from '@shared/machine/ref';
import { BoardLine } from '../../../src/renderer/src/attention/BoardLine';
import { TranscriptActionsProvider } from '../../../src/renderer/src/transcript/view/context';

afterEach(cleanup);

const HERE = 'DeskMachineRef00000000' as MachineRef;
const THERE = 'OtherMachineRef0000000' as MachineRef;
const task = (machine: MachineRef): AttentionItem => ({
  id: `${machine}/board:t9` as AttentionItem['id'], appSessionId: `${machine}/app-desk-1` as AttentionItem['appSessionId'], sessionId: null, kind: 'async_input',
  request: { requestId: 't9' as never, toolUseId: null, taskId: null, agentId: null },
  summary: 'Pay the printer’s proof invoice', createdAt: '2026-11-29T10:00:00.000Z', state: 'pending', stateChangedAt: '2026-11-29T10:00:00.000Z', expiresAt: null,
});

describe('a task’s line in the desk', () => {
  it('reads the task’s id and title and offers no Open under the transcript actions’ default', () => {
    render(<BoardLine item={task(HERE)} local={HERE} />);
    expect(document.querySelector('[data-board-line]')!.textContent).toBe('t9Pay the printer’s proof invoice');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('offers Open where the actions open a board, for this machine’s task and not another’s', () => {
    const opened: string[] = [];
    const { unmount } = render(
      <TranscriptActionsProvider actions={{ openTaskBoard: (id) => void opened.push(id) }}>
        <BoardLine item={task(HERE)} local={HERE} />
        <BoardLine item={task(THERE)} local={HERE} />
      </TranscriptActionsProvider>,
    );
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Open t9 on the task board' }));
    expect(opened).toEqual(['t9']);
    unmount();
  });
});
