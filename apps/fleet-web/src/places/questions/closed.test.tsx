// @vitest-environment happy-dom
// A sheet's closed questions on the site (docs/doperpowers/specs/2026-12-31-hosted-page-whole-design.md, section 3), over a
// stand-in copy that holds a closed record only once it is asked for, as the page's does: a sheet with nothing open is
// listed folded and opens at its address, whichever of its sessions names it, and none of it counts as waiting.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { StoreIndexKind, StoreRead } from 'org-protocol';
import { CLOSED_KIND, closedId, closedRecord } from '@shared/sheet/closed-store';
import type { SheetClosedQuestion } from '@shared/sheet/closed';
import { questionBody } from '@shared/sheet/store';
import { pinModel } from '../../../../../src/renderer/src/sheet/test-support/pin';
import type { LiveCopy, MachineCopy } from '@shared/store-client/copy';
import type { Route } from '../../addresses';
import { ShellContext } from '../../shell/context';
import { waitingIn } from '../counts';
import { PlacesState } from '../state';
import { QuestionsPlace } from './QuestionsPlace';
import { sheetHeadAt } from './sheets';

afterEach(cleanup);

const M = 'm-0123456789abcdef';
const SHEET = '5eed0000-0000-4000-8000-000000000001';
const NOW_KEEPS = '5eed0000-0000-4000-8000-000000000002'; // the session its conversation goes on in
const AT = new Date(Date.now() - 86_400_000).toISOString();
const REF = 'a'.repeat(64);
const PASTED = 'b'.repeat(64);

function closedQuestion(n: number, answer: string): StoreRead {
  const id = `q${n}`;
  const question = `Which pier for sailing ${n}?`;
  const closed: SheetClosedQuestion = {
    id, how: 'answered', at: AT, kept: 'whole',
    question: { id, revision: 1, asker: 'main', question, options: [{ label: answer }, { label: 'Neither' }], multiSelect: false, askedAt: AT, callId: `call-${n}`, handle: id, references: [{ kind: 'text', path: 'docs/piers.md', abs: '/work/docs/piers.md', sha256: REF, bytes: 9, size: 9, mtimeMs: 1, startLine: 1, numLines: 1, totalLines: 1, changed: null }] },
    answer: { picks: [answer], text: 'It is nearer.', images: ['uploads/maws-a.png'], at: AT },
  };
  const line = { id, how: 'answered' as const, at: AT, question, receipt: answer };
  const record = closedRecord(
    { session: SHEET, keeper: NOW_KEEPS, keeperGen: 1, formerKeepers: [SHEET] },
    { line, closed, short: { id, how: 'answered', at: AT, kept: 'start', asker: 'main', question }, files: [{ sha256: PASTED, size: 3, type: 'image/png' }, { sha256: REF, size: 9, type: 'text/plain' }], pictures: [{ path: 'uploads/maws-a.png', sha256: PASTED, type: 'image/png' }] },
    { of: 'session', session: NOW_KEEPS, project: null, owners: ['a'.repeat(32) as never] },
  );
  return { ...record, digest: String(n).repeat(64).slice(0, 64) } as StoreRead;
}

function stand(all: StoreRead[], gone: ReadonlySet<string> = new Set(), open: StoreRead[] = [], late: ReadonlySet<string> = new Set()) {
  const listeners = new Set<() => void>();
  const asked = new Set<string>();
  const index = (name: string, ids: string[]) => ({ kind: name, form: 'whole', listed: AT, status: { on: true, readOnly: false, set: 4 }, private: 0, records: ids.map((id) => ({ id, digest: 'c'.repeat(64) })) }) as StoreIndexKind;
  const studio: MachineCopy = { ref: M, name: 'studio', store: true, indexed: true, heard: new Date().toISOString(), silent: false, kinds: [index('question', open.map((read) => read.envelope.id)), index(CLOSED_KIND, all.map((read) => read.envelope.id))], presses: [] };
  let machines = [studio];
  let held: StoreRead[] = [];
  const none: never[] = [];
  const copy = {
    machines: () => machines,
    rostered: () => true,
    read: () => true,
    pressed: () => true,
    records: (_m: string, kind: string) => (kind === CLOSED_KIND ? held : kind === 'question' ? open : none),
    ask: (_m: string, _kind: string, ids: readonly string[]) => {
      const fresh = ids.filter((id) => !asked.has(id) && !late.has(id));
      if (fresh.length === 0) return;
      for (const id of fresh) asked.add(id);
      queueMicrotask(() => {
        held = all.filter((read) => asked.has(read.envelope.id));
        machines = [{ ...studio }];
        for (const listener of [...listeners]) listener();
      });
    },
    presses: () => none,
    bytesUrl: (_m: string, kind: string, record: string, sha: string) => `/bytes/${kind}/${record}/${sha}`,
    feedDown: () => false,
    live: () => true,
    subscribe: (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener)),
  } as unknown as LiveCopy;
  const read: string[] = [];
  const places = new PlacesState({
    copy,
    acts: { press: async () => ({ sent: 'no', message: 'not in this suite' }), again: () => {}, cancelPress: async () => ({}) as never, upload: async () => REF as never },
    client: { fileBytes: async (_ref, sha) => (read.push(sha), gone.has(sha) ? Promise.reject(new Error('gone')) : new TextEncoder().encode('the piers')) },
    frameOrigin: 'https://frames.test',
  });
  const draw = (route: Route) =>
    render(
      <ShellContext.Provider value={{ copy, places, outline: { wide: false, open: false, toggle: () => {}, close: () => {} }, go: () => {} }}>
        <QuestionsPlace route={route} />
      </ShellContext.Provider>,
    );
  return { copy, places, draw, asked };
}

it('lists a sheet with nothing open under a fold, reads one record of it once unfolded, and counts none of it as waiting', async () => {
  const at = stand([closedQuestion(2, 'Pier 2'), closedQuestion(3, 'Pier 3')]);
  at.draw({ at: 'questions', machine: null });
  expect(screen.getByText('No session has open questions')).toBeTruthy();
  expect(at.asked.size).toBe(0);
  fireEvent.click(screen.getByRole('button', { name: /closed in the last 14 days \(1\)/ }));
  await waitFor(() => expect(document.querySelector(`[data-closed-sheet="${SHEET}"] time`)).toBeTruthy());
  expect(document.querySelector('[data-closed-sheet]')!.textContent).toContain('2 questions');
  expect([...at.asked]).toEqual([closedId(SHEET, 'q3')]);
  expect(waitingIn(at.copy, at.copy.machines())).toEqual({ questions: 0, tasks: 0 });
});

it('opens it at the address of the session its conversation goes on in, each question read back whole with its answer’s picture, and says where the older ones are', async () => {
  const at = stand([closedQuestion(2, 'Pier 2'), closedQuestion(3, 'Pier 3')]);
  at.draw({ at: 'sheet', machine: M, id: NOW_KEEPS, question: null });
  fireEvent.click(await screen.findByRole('button', { name: 'Previous questions (2)' }));
  expect(screen.getByText('Older ones are on studio.')).toBeTruthy(); // q1 closed before the hub's fourteen days
  fireEvent.click(await screen.findByRole('button', { name: /q2.*Pier 2/ }));
  await waitFor(() => expect(document.querySelector('[data-sheet-previous-card="q2"]')!.textContent).toContain('It is nearer.'));
  await waitFor(() => expect(document.querySelector('[data-sheet-answer-image]')?.getAttribute('src')).toBe(`data:image/png;base64,${btoa('the piers')}`));
  expect(sheetHeadAt(at.copy, at.copy.machines()[0]!, NOW_KEEPS)).toMatchObject({ open: 0 });
});

it('leaves a question readable whose picture cannot be had', async () => {
  const at = stand([closedQuestion(1, 'Pier 1')], new Set([PASTED]));
  at.draw({ at: 'sheet', machine: M, id: SHEET, question: null });
  fireEvent.click(await screen.findByRole('button', { name: 'Previous questions (1)' }));
  fireEvent.click(await screen.findByRole('button', { name: /q1.*Pier 1/ }));
  await waitFor(() => expect(document.querySelector('[data-sheet-previous-card="q1"]')!.textContent).toContain('No longer available'));
  expect(document.querySelector('[data-sheet-previous-card="q1"]')!.textContent).toContain('It is nearer.');
  expect(screen.queryByText(/Older ones are on/)).toBeNull();
});

it('says a sheet the site has nothing of is on its Mac', async () => {
  const at = stand([closedQuestion(1, 'Pier 1')]);
  at.draw({ at: 'sheet', machine: M, id: '5eed0000-0000-4000-8000-000000000009', question: null });
  expect((await screen.findByTestId('no-sheet')).textContent).toContain('on studio alone');
});

it('opens a sheet with nothing open at its own address, though its session keeps an open one now, and links that one', async () => {
  const OTHER = '5eed0000-0000-4000-8000-000000000003';
  const model = { ...pinModel('answer-applied', 'before')!, session: OTHER };
  const open = { envelope: { v: 1, kind: 'question', id: OTHER, whose: { of: 'session', session: SHEET, project: null, owners: ['a'.repeat(32)] }, lapses: null, bytes: [] }, body: questionBody(model, SHEET, Object.fromEntries(model.open.map((q) => [q.id, 'a'.repeat(64)]))), digest: 'c'.repeat(64) } as unknown as StoreRead;
  const at = stand([closedQuestion(1, 'Pier 1')], new Set(), [open]);
  at.draw({ at: 'sheet', machine: M, id: SHEET, question: null });
  expect(await screen.findByRole('button', { name: 'Previous questions (1)' })).toBeTruthy();
  expect(document.querySelector('[data-sheet-others] a')?.getAttribute('href')).toContain(OTHER);
});

it('does not pass off a part of the previous questions as all of them, when the hub does not send the rest', async () => {
  const at = stand([closedQuestion(1, 'Pier 1'), closedQuestion(2, 'Pier 2')], new Set(), [], new Set([closedId(SHEET, 'q1')]));
  at.draw({ at: 'sheet', machine: M, id: SHEET, question: null });
  const line = await screen.findByRole('button', { name: 'Previous questions (2)' });
  vi.useFakeTimers();
  try {
    fireEvent.click(line);
    await act(() => vi.advanceTimersByTimeAsync(21_000));
  } finally {
    vi.useRealTimers();
  }
  expect(screen.getByText('The previous questions could not be read.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
});
