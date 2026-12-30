// Shared setup for the row component tests: real rows from the model (events through the store), rendered inside a
// transcript context with spy actions. Not a test file itself.
import type { SessionEvent } from '@shared/graph/events';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeAll, vi } from 'vitest';
import { at } from '../../../../../../test/support/machine';
import { useTranscriptStore } from '../../../stores/transcript';
import type { SheetSessionKnown } from '../../../stores/sheet';
import type { Row, RowId } from '../../model/rows';
import { chunksSettled } from '../../lazy';
import type { TranscriptSource } from '../../source/types';
import { Disclosures, NO_ACTIONS, TranscriptProvider, type AnswerActionsSource, type EditAboveSource, type RewindInterface, type TranscriptActions } from '../context';
import { RowView } from './Row';

// `Row` is in the cycle lazy.tsx tells of: an import of it can answer while it is still evaluating
beforeAll(() => chunksSettled);

let keys = 0;

// A store key hydrated with `events`, and a push for later batches.
export async function storeWith(events: SessionEvent[]) {
  const key = at(`test-${++keys}`); // P5 O6 M4: a transcript's store key is its session's address, whose machine a row's file actions name
  let listener: ((batch: SessionEvent[]) => void) | null = null;
  const source: TranscriptSource = {
    subscribe(l) {
      listener = l;
      return () => (listener = null);
    },
    snapshot: () => Promise.resolve(events),
  };
  await useTranscriptStore.getState().attach(key, source);
  return {
    key,
    rows: () => useTranscriptStore.getState().rows(key),
    push: (batch: SessionEvent[]) => listener?.(batch),
  };
}

export function spyActions(): TranscriptActions {
  return {
    openSubagent: vi.fn(), openFullLog: vi.fn(), reviewChanges: vi.fn(), openFile: vi.fn(), openExternal: vi.fn(), editAndResubmit: vi.fn(), editPrompt: vi.fn(),
    loadSpill: NO_ACTIONS.loadSpill,
    openAsk: vi.fn(), openDelivered: vi.fn(async () => null), revealDelivered: vi.fn(async () => null), // E1
    openSideThread: vi.fn(), // E3
    openSheet: vi.fn(), // the question sheet's C3 M4
    openTaskBoard: vi.fn(), // the Task Board's B3 M3
    replyToPeer: vi.fn(async () => {}), peerReplies: NO_ACTIONS.peerReplies, // E7
    openArtifact: vi.fn(), // E2; P3-L M6b
    // E4d start
    openBrowserUrl: vi.fn(),
    // E4d end
    // E4c start
    openBrowserTab: vi.fn(),
    // E4c end
  };
}

export function renderRow(
  row: Row,
  options: {
    storeKey?: string; actions?: TranscriptActions; rewind?: RewindInterface; renderRequest?: (slot: Extract<Row, { kind: 'request_slot' }>) => ReactNode; sessionDirectory?: string;
    sessionCwd?: string; // UX wave U8c-2: the agent's folder while the session is in its launch folder
    disclosures?: Disclosures; // shared across renders to stand for one transcript whose rows remount
    variant?: 'session' | 'child';
    answerActions?: AnswerActionsSource; // UX wave U3b: the mount's placement of the answers' action rows
    editAbove?: EditAboveSource; // UX wave U3b, landing 2: the mount's Edit rule above a compaction
    keepInPlace?: (rowId: RowId, ms: number) => void; // board ticket 789: the mounted list's anchor
    sheetSession?: SheetSessionKnown; // the question sheet's C6.2: what the app's panes say of the session for its sheet
    acts?: 'answers' | 'none'; // Peers M3: a peer's mount
  } = {},
) {
  const actions = options.actions ?? spyActions();
  const value = {
    storeKey: options.storeKey ?? '', variant: options.variant ?? ('session' as const), actions, rewind: options.rewind ?? null, renderRequest: options.renderRequest ?? null,
    disclosures: options.disclosures ?? new Disclosures(), idPrefix: 't', sessionDirectory: options.sessionDirectory ?? null,
    ...(options.sessionCwd !== undefined && { sessionCwd: options.sessionCwd }),
    ...(options.answerActions !== undefined && { answerActions: options.answerActions }),
    ...(options.editAbove !== undefined && { editAbove: options.editAbove }),
    ...(options.keepInPlace !== undefined && { keepInPlace: options.keepInPlace }),
    ...(options.sheetSession !== undefined && { sheetSession: options.sheetSession }),
    ...(options.acts !== undefined && { acts: options.acts }),
  };
  const view = render(
    <TranscriptProvider value={value}>
      <RowView row={row} />
    </TranscriptProvider>,
  );
  return {
    ...view,
    actions,
    rerenderRow: (next: Row) =>
      view.rerender(
        <TranscriptProvider value={value}>
          <RowView row={next} />
        </TranscriptProvider>,
      ),
  };
}

export const rowOf = <K extends Row['kind']>(rows: Row[], kind: K) => rows.find((row) => row.kind === kind) as Extract<Row, { kind: K }>;
