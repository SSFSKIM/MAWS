// @vitest-environment happy-dom
// A queued answer's card says the session is stopped only when the page knows it is (C3b's `live`, X5): the page's
// sessions say whether a process holds each one (`SheetSummary.live`), and the sheet on screen is given its session's.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SheetSummary } from '@shared/sheet/model';
import { SHEET_WORDS } from '../../../../src/renderer/src/sheet';
import { pinModel } from '../../../../src/renderer/src/sheet/test-support/pin';
import type { Api } from '../api';
import type { SheetStore, StoreState } from '../store';
import Workspace from './Workspace';

afterEach(cleanup);

const QUEUED = pinModel('stopped-queue', 'before')!;
const summary = (live: boolean | null): SheetSummary => ({ session: QUEUED.session, appSessionId: null, title: 'Printer proof layout', live, seq: 1, open: 1, queued: 1, pending: 0, hidden: 0, oldestAskedAt: null, unreadable: false });
const storeOf = (state: StoreState): SheetStore => ({ state: () => state, listed: () => true, subscribe: () => () => {}, opened() {}, ready() {}, changed() {}, show() {}, adopted() {}, reset() {}, stale() {} });
const outline = { wide: true, open: false, toggle: () => {}, close: () => {} };

async function drawn(live: boolean | null): Promise<string> {
  const store = storeOf({ sessions: [summary(live)], door: { known: true, available: true }, shown: { session: QUEUED.session, model: QUEUED, fresh: true, settled: false, baseline: null } });
  await act(async () => void render(<Workspace place={{ at: 'sheet', session: QUEUED.session }} store={store} api={{} as Api} connection="connected" outline={outline} navigate={() => {}} setBar={() => {}} />));
  return document.querySelector('[data-sheet-question="q1"]')!.textContent ?? '';
}

describe('a queued answer, by whether its session runs', () => {
  it('reads stopped on a session no process holds', async () => {
    expect(await drawn(false)).toContain(SHEET_WORDS.queuedStopped);
  });

  it('reads not yet picked up on a running session, and where the page does not know', async () => {
    expect(await drawn(true)).toContain(SHEET_WORDS.queued);
    cleanup();
    expect(await drawn(null)).toContain(SHEET_WORDS.queued);
    expect(document.body.textContent).not.toContain(SHEET_WORDS.queuedStopped);
  });
});
