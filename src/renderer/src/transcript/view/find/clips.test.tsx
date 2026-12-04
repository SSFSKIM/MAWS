// UX wave U3b, landing 2 (M10; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decision 28,
// Interfaces §K's `revealMatch`): each fold that cuts what it holds names the disclosure that opens it, so the reveal opens
// it when the current match lies past its cut: a bubble's content (`bubble:<row id>`), a command's output
// (`line:<row id>`) and a call's label (`label:<cell id>`, which find alone opens, and which is then drawn whole).
import '../rows/Row';
import { act, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { MessageUuid } from '@shared/graph/ids';
import { useTranscriptStore } from '../../../stores/transcript';
import type { Row, RowId, TurnId } from '../../model/rows';
import { BASH_RESULT, builder } from '../../model/test-events';
import { Disclosures } from '../context';
import { renderRow, storeWith } from '../rows/test-support';
import { FIND_CLIP, FIND_PART } from './scope';

afterEach(() => {
  cleanup();
  for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
});

const hand = (id: string, fields: Record<string, unknown>) => ({ id: id as RowId, turnId: 't1' as TurnId, at: '2026-12-02T10:00:00.000Z', ...fields }) as unknown as Row;
const clipOf = (root: ParentNode, scope: string) => root.querySelector(`[${FIND_PART}="${scope}"]`)?.closest(`[${FIND_CLIP}]`)?.getAttribute(FIND_CLIP);

describe('the folds that cut, each naming its disclosure', () => {
  it('a bubble’s content: its text segments are under `bubble:<row id>`', () => {
    const view = renderRow(hand('u1', { kind: 'user', messageUuid: 'u-1' as MessageUuid, text: 'Look at the gauge', attachments: [], placeholders: [], lines: 1, editable: true, steer: false, dropped: false }));
    expect(clipOf(view.container, 'text:0')).toBe('bubble:u1');
    expect(view.container.querySelector(`[${FIND_CLIP}]`)!.classList.contains('transcript-user-content')).toBe(true);
  });

  it('a command’s output: under `line:<row id>`', () => {
    const view = renderRow(hand('c1', { kind: 'local_command', messageUuid: null, text: 'The gauge uses 12k tokens', run: { command: 'context', args: '' } }));
    expect(clipOf(view.container, 'output')).toBe('line:c1');
  });

  it('a call’s label: under `label:<cell id>`, and drawn whole while find holds it open', async () => {
    const b = builder();
    b.turn('u1', 'Look around');
    b.toolUse('t1', 'Bash', { command: 'pnpm vitest --filter web', description: 'Run the web tests' });
    b.result('t1', 'ok', { structured: BASH_RESULT('ok') });
    b.end(['u1']);
    const store = await storeWith(b.events);
    useTranscriptStore.getState().expandAll(store.key);
    const row = store.rows().find((r) => r.id === 'cell:t1' || (r.kind === 'group' && r.cells.some((cell) => cell.id === 'cell:t1')))!;
    const disclosures = new Disclosures();
    const view = renderRow(row, { storeKey: store.key, disclosures });
    const label = view.container.querySelector<HTMLElement>('.transcript-cell-label')!;
    expect(label.getAttribute(FIND_CLIP)).toBe('label:cell:t1');
    expect(label.hasAttribute('data-whole')).toBe(false);
    act(() => disclosures.open('label:cell:t1'));
    expect(label.hasAttribute('data-whole')).toBe(true);
  });
});
