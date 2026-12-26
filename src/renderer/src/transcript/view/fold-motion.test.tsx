// Board ticket 850: the folds whose body is rows of the list open and close through the one disclosure motion
// (`ui/disclosure.tsx`, whose own test proves the motion and its absence under reduced motion): the to-human view's
// stretch and a rewound branch's reveal, whose rows stay until the close has run and whose store changes only then. And
// a bounded preview, which moves between its bound and its whole and stays drawn (a local command's output is one too).
// Layout is stubbed (`test-support/motion-layout.ts`). Every text is invented.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTranscriptStore } from '../../stores/transcript';
import { advance, closing, opening, restoreMotionLayout, stubMotionLayout, type MotionStart } from '../../test-support/motion-layout';
import { mirrorRows } from '../../owner/view/mirror';
import { rowsOf } from '../model/derive';
import { applyEvents, createState, withUi } from '../model/reduce';
import type { Row } from '../model/rows';
import { BASH_RESULT, builder, uuid } from '../model/test-events';
import type { TranscriptSource } from '../source/types';
import { Disclosures, NO_ACTIONS, TranscriptProvider, type TranscriptContextValue } from './context';
import { WorkMotion } from './motion';
import { RowView } from './rows/Row';
import { renderRow, storeWith } from './rows/test-support';

let starts: MotionStart[] = [];
beforeEach(() => {
  starts = stubMotionLayout();
});
afterEach(() => {
  cleanup();
  restoreMotionLayout();
});

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

it('a bounded preview, a long message’s Show more, opens from its bound over 300 ms, and Show less closes to it over 150 ms', () => {
  const text = Array.from({ length: 30 }, (_, i) => `Line ${i} of a long message.`).join('\n\n');
  const user: Row = { id: 'user:1' as never, turnId: null, at: '2026-11-23T10:00:00.000Z', kind: 'user', messageUuid: null, text, attachments: [], placeholders: [], lines: 59, editable: false, steer: false, dropped: false };
  const content = () => document.querySelector<HTMLElement>('[data-user-content]')!;
  renderRow(user);
  press('Show more');
  expect(starts.at(-1)).toMatchObject({ height: '48px', opacity: '' });
  expect(opening(content())).toBe(true);
  expect(content().style.height).toBe('120px');
  advance(300);
  press('Show less');
  expect(starts.at(-1)).toMatchObject({ height: '120px' });
  expect(closing(content())).toBe(true);
  expect(content().style.height).toBe('48px');
  advance(150);
  expect(content().getAttribute('style')).toBeNull();
  expect(screen.getByRole('button', { name: 'Show more' })).not.toBeNull(); // measured again once at rest
});

// The rows a fold adds to the list or takes from it: each mounts through the motion, as a turn's work area does.
describe('a fold whose body is rows of the list', () => {
  // The rows that mount within 300 ms of the press grow in, a window read off the real clock: held still here, or a slow
  // machine mounts them after it.
  beforeEach(() => void vi.spyOn(performance, 'now').mockReturnValue(1000));

  // A list of rows through `RowView`, as `Transcript` draws them, with one motion for the mount.
  function List({ storeKey, rows }: { storeKey: string; rows: readonly Row[] }) {
    const [motion] = useState(() => new WorkMotion());
    const [context] = useState<TranscriptContextValue>(() => ({ storeKey, variant: 'session', actions: NO_ACTIONS, rewind: null, renderRequest: null, disclosures: new Disclosures(), idPrefix: 't', motion }));
    return <TranscriptProvider value={context}>{rows.map((row) => <RowView key={row.id} row={row} />)}</TranscriptProvider>;
  }
  function KeyRows({ storeKey }: { storeKey: string }) {
    const rows = useTranscriptStore((state) => state.entries[storeKey]?.rows) ?? [];
    return <List storeKey={storeKey} rows={rows} />;
  }
  const flush = () => act(async () => {});
  const wrapper = (kind: string) => document.querySelectorAll<HTMLElement>(`.transcript-row[data-kind="${kind}"]`);

  describe('a rewound branch, revealed and hidden by its boundary', () => {
    async function rewound() {
      const b = builder();
      b.turn('u1', 'First');
      b.text('m1', 0, 'One');
      b.end(['u1']);
      b.turn('u2', 'Second');
      b.text('m2', 0, 'Two');
      b.end(['u2']);
      b.emit('boundary.rewind', { targetMessageUuid: uuid('u2'), precedingAssistantUuid: uuid('m1-u0'), prefillText: 'Second' });
      const store = await storeWith(b.events);
      render(<KeyRows storeKey={store.key} />);
      await flush();
      return store;
    }
    const branch = () => [...document.querySelectorAll<HTMLElement>('.transcript-row[data-muted]')];

    it('revealed, its rows grow in over 300 ms; hidden, they close over 150 ms before the store hides them; a second press takes the hide back', async () => {
      await rewound();
      expect(branch()).toHaveLength(0);
      press('Show');
      await flush();
      expect(branch().length).toBeGreaterThan(0);
      for (const row of branch()) expect(opening(row), row.dataset.kind).toBe(true);
      expect(opening(wrapper('boundary')[0]!)).toBe(false);
      advance(300);
      press('Hide');
      for (const row of branch()) expect(closing(row)).toBe(true);
      advance(80);
      press('Show'); // taken back mid-close
      advance(300);
      expect(branch().length).toBeGreaterThan(0);
      press('Hide');
      advance(149);
      expect(branch().length).toBeGreaterThan(0);
      advance(1);
      await flush();
      expect(branch()).toHaveLength(0);
    });
  });

  describe('a stretch of the to-human view, opened and folded by its record line', () => {
    const KEY = 'motion-stretch';
    afterEach(() => useTranscriptStore.getState().drop(KEY));
    // `head`: a mixed reply (a message and words of its own) that heads the stretch, in sight whether it is open or not
    function viewRows(head?: string): Row[] {
      const b = builder();
      b.turn('u0', 'Set it up');
      b.text('m0', 0, '<message>Ready.</message>');
      b.end(['u0']);
      b.turn('u1', 'Check the files');
      if (head !== undefined) b.text('h1', 0, head);
      b.toolUse('t1', 'Bash', { command: 'ls' });
      b.result('t1', 'ok', { structured: BASH_RESULT('ok') });
      b.toolUse('t2', 'Bash', { command: 'pwd' });
      b.result('t2', 'ok', { structured: BASH_RESULT('ok') });
      b.text('m1', 0, '<message>Both are there.</message>');
      b.end(['u1']);
      const state = applyEvents(createState(null, null), b.events);
      return rowsOf(withUi(state, { ...state.ui, ownerLane: true, noTurnFold: true, version: state.ui.version + 1, global: state.ui.global + 1 }));
    }
    function Mounted({ rows }: { rows: Row[] }) {
      useLayoutEffect(() => useTranscriptStore.getState().mountView(KEY, () => ({ rows, liveMarked: '' })), [rows]);
      const openStretches = useTranscriptStore((state) => state.entries[KEY]?.state.ui.openStretches);
      return <List storeKey={KEY} rows={mirrorRows(rows, { openStretches })} />;
    }
    async function mounted(head?: string) {
      const source: TranscriptSource = { key: KEY, subscribe: () => () => {}, snapshot: () => Promise.resolve([]) };
      await useTranscriptStore.getState().attach(KEY, source);
      const rows = viewRows(head);
      render(<Mounted rows={rows} />);
    }
    const line = (open: boolean) => document.querySelector<HTMLButtonElement>(`.owner-record-fold${open ? '[data-open]' : ':not([data-open])'} > button`);
    const recordLine = (open: boolean) => line(open)?.closest<HTMLElement>('.transcript-row') ?? null;
    const work = () => [...wrapper('group'), ...wrapper('cell')];

    it('folded, its rows and its fold line close over 150 ms before the store folds it; a second press takes the fold back', async () => {
      await mounted();
      await act(async () => {
        fireEvent.click(line(false)!);
      });
      advance(300);
      fireEvent.click(line(true)!);
      for (const row of work()) expect(closing(row)).toBe(true);
      expect(closing(recordLine(true))).toBe(true);
      expect(line(true)!.getAttribute('aria-expanded')).toBe('false');
      advance(80);
      fireEvent.click(line(true)!); // taken back
      advance(300);
      expect(work().length).toBeGreaterThan(0);
      expect(line(true)!.getAttribute('aria-expanded')).toBe('true');
      fireEvent.click(line(true)!);
      advance(149);
      expect(work().length).toBeGreaterThan(0);
      advance(1);
      expect(work()).toHaveLength(0);
      expect(line(false)).not.toBeNull();
    });

    // The review of 2026-11-23: a mixed head stays in sight in both states (closed, only its message), so the fold moves
    // only the rows it adds and takes away.
    it('a mixed reply that heads the stretch does not move, opened or folded', async () => {
      await mounted('Looking at the tree first. <message>Starting on the files.</message>');
      const head = () => [...wrapper('assistant_text')].find((row) => row.textContent?.includes('Starting on the files.'))!;
      expect(head()).toBeDefined();
      await act(async () => {
        fireEvent.click(line(false)!);
      });
      expect(work().every((row) => opening(row))).toBe(true);
      expect(head().style.transition).toBe('');
      advance(300);
      fireEvent.click(line(true)!);
      expect(work().every((row) => closing(row))).toBe(true);
      expect(head().style.transition).toBe('');
      advance(150);
      expect(work()).toHaveLength(0);
      expect(head().style.transition).toBe('');
      expect(head().textContent).toContain('Starting on the files.');
    });

    // The review of 2026-11-23: the fold hands focus to the closed line only while the reader left it on the pressed line
    // (or nowhere); focus they moved elsewhere during the close stays there.
    it('folded, it hands focus to the closed line only where the reader left focus on the pressed line', async () => {
      await mounted();
      await act(async () => {
        fireEvent.click(line(false)!);
      });
      advance(300);
      line(true)!.focus();
      fireEvent.click(line(true)!);
      advance(150);
      expect(document.activeElement).toBe(line(false));

      await act(async () => {
        fireEvent.click(line(false)!);
      });
      advance(300);
      const elsewhere = document.body.appendChild(document.createElement('input'));
      line(true)!.focus();
      fireEvent.click(line(true)!);
      elsewhere.focus(); // the reader moved on before the close had run
      advance(150);
      expect(line(false)).not.toBeNull();
      expect(document.activeElement).toBe(elsewhere);
      elsewhere.remove();
    });
  });
});
