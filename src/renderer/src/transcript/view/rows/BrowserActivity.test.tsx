// E13 (the in-app browser spec of 2026-10-08, "Action rows"; acceptance 10): what an agent did in the in-app browser
// through cua_repl, on screen. Each activity is a persistent row of its own kind: directly under its `js` call's cell
// while the call runs, live as main reports it, and still in view at the call's place once the turn folds (M3 fix
// wave); one with no call to stand under is a row at its time. obs23: a `js` call in a run has its activity after the
// run's line while the run is closed, and under the call inside the run once it is opened. A transcript that mounts lists what main kept, so a
// reload or a re-mount shows the rows again. Page text is plain.
import type { AppSessionId } from '@shared/graph/ids';
import type { BrowserActivity } from '@shared/browser/activity';
import type { SessionEvent } from '@shared/graph/events';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeClient, type FakeClient } from '../../../../../../test/support/fake-client';
import { at } from '../../../../../../test/support/machine';
import { useTranscriptStore } from '../../../stores/transcript';
import { installFakeMain, ok } from '../../../test-support/code';
import { browserActivityOf, connectBrowserActivity, resetBrowserActivity } from '../../../tools/browser/agent/activity';
import { browserActivityRow } from '../../model/browser-activity';
import { builder } from '../../model/test-events';
import type { TranscriptSource } from '../../source/types';
import { Transcript } from '../Transcript';
import { renderRow } from './test-support';

const TAB = 'b_000000000001';
const JS = 'mcp__plugin_cua_cua_repl__js';
// the page's session ids, addresses (P5 O6 M2); main's list answers and is asked with the bare 'App-listed'
const ATTACHED = at('App-attached' as AppSessionId);
const OTHER = at('App-other' as AppSessionId);
const LISTED = at('App-listed' as AppSessionId);
const APP_A = at('App-A' as AppSessionId);
const STANDALONE = at('App-standalone' as AppSessionId);

let fake: FakeClient;
let disconnect: () => void;
const send = (appSessionId: string, at: string, activity: BrowserActivity) =>
  act(() => fake.event('browser.agent.activity', { appSessionId, tabId: TAB, at, activity }));
const later = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();
const lines = (root: ParentNode) => [...root.querySelectorAll('[data-browser-activity]')].map((line) => line.textContent);
// The list's rows in order: a cell by its id, an activity row by its line, any other row by its kind.
const shape = (root: HTMLElement) =>
  [...root.querySelectorAll('[data-kind]')].map((row) => {
    const kind = row.getAttribute('data-kind');
    if (kind === 'cell') return row.querySelector('[data-cell-id]')?.getAttribute('data-cell-id') ?? 'cell';
    if (kind === 'browser_activity') return `act:${lines(row)[0]}`;
    return kind ?? '';
  });
const activityRows = (root: HTMLElement) => shape(root).filter((row) => row.startsWith('act:'));

// happy-dom has no layout: give the scroller a viewport and every row a height so the virtualiser mounts rows.
const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      if (this.hasAttribute('data-transcript-scroller')) return 4000;
      if (this.hasAttribute('data-index')) return 40;
      return 0;
    },
  });
});
afterAll(() => Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight));
beforeEach(() => {
  resetBrowserActivity();
  fake = fakeClient({});
  disconnect = connectBrowserActivity(fake.client);
});
afterEach(() => {
  cleanup();
  disconnect();
  resetBrowserActivity();
  delete (window as { maws?: unknown }).maws;
});

// An open turn: a Read, then a cua_repl js call still running.
function runningTurn() {
  const b = builder('2026-10-08T10:00:00.000Z');
  b.turn('u1');
  b.toolUse('r1', 'Read', { file_path: '/tmp/a' });
  b.result('r1', 'a');
  b.toolUse('j1', JS, { code: "const t = await cua.createBrowserTab(b.browserId, 'http://127.0.0.1:17391/')" });
  return { b, started: b.events.at(-1)!.at };
}

// A session transcript over a source the test pushes later batches to.
async function mount(key: string, events: SessionEvent[], props: { browserActivity?: boolean } = {}) {
  let push: (batch: SessionEvent[]) => void = () => {};
  const source: TranscriptSource = {
    key,
    subscribe(listener) {
      push = listener;
      return () => (push = () => {});
    },
    snapshot: () => Promise.resolve([...events]),
  };
  const view = render(<Transcript source={source} variant="session" {...props} />);
  await waitFor(() => expect(useTranscriptStore.getState().entries[key]?.phase).toBe('live'));
  return { view, push: (batch: SessionEvent[]) => act(() => push(batch)) };
}

const ACTIONS: BrowserActivity[] = [
  { kind: 'navigated', url: 'http://127.0.0.1:17391/features.html', title: '' },
  { kind: 'clicked', x: 10, y: 20, label: 'button Submit' },
  { kind: 'typed', chars: 1 },
  { kind: 'screenshot' },
  { kind: 'download', filename: 'cua-report.pdf', state: 'complete' },
];
const ACTION_ROWS = ['act:Navigated to 127.0.0.1:17391', 'act:Clicked button Submit', 'act:Typed 1 character', 'act:Screenshot', 'act:Downloaded cua-report.pdf'];

describe('the rows of a js call', () => {
  it('sit directly under the running call, live, and stay in view at its place when the turn folds', async () => {
    const { b, started } = runningTurn();
    const { view, push } = await mount(ATTACHED, b.events);
    send(ATTACHED, later(started, 10), ACTIONS[0]);
    send(ATTACHED, later(started, 20), ACTIONS[1]);
    send(OTHER, later(started, 25), { kind: 'screenshot' }); // another session's: not here
    await waitFor(() => expect(activityRows(view.container)).toEqual(ACTION_ROWS.slice(0, 2)));
    ACTIONS.slice(2).forEach((activity, i) => send(ATTACHED, later(started, 30 + i * 10), activity));
    await waitFor(() => expect(activityRows(view.container)).toEqual(ACTION_ROWS));
    // obs23: the js call is a step of its run with the Read; the run is closed, its activity follows its line
    const open = shape(view.container);
    const run = open.indexOf('group');
    expect(run).toBeGreaterThan(-1);
    expect(open.slice(run + 1, run + 1 + ACTION_ROWS.length)).toEqual(ACTION_ROWS);
    // opened, the run draws the activity under the call, and the list no longer does
    act(() => (view.container.querySelector('[data-kind="group"] .transcript-run-line') as HTMLButtonElement).click());
    await waitFor(() => expect(activityRows(view.container)).toEqual([]));
    const body = view.container.querySelector('[data-kind="group"]')!;
    const drawn = [...body.querySelectorAll('[data-cell-id], [data-browser-activity]')].map((node) => node.getAttribute('data-cell-id') ?? `act:${node.textContent}`);
    expect(drawn).toEqual(['cell:r1', 'cell:j1', ...ACTION_ROWS]);
    act(() => (view.container.querySelector('[data-kind="group"] .transcript-run-line') as HTMLButtonElement).click());

    // the call returns, the agent answers, the turn ends and folds under the following reader
    const from = b.events.length;
    b.result('j1', 'ok');
    b.text('m1', 0, 'Done.');
    b.end(['u1']);
    push(b.events.slice(from));
    await waitFor(() => expect(shape(view.container)).not.toContain('cell:j1'));
    const folded = shape(view.container);
    expect(activityRows(view.container)).toEqual(ACTION_ROWS);
    expect(folded.indexOf(ACTION_ROWS.at(-1)!)).toBeLessThan(folded.indexOf('assistant_text')); // the call's place, before the answer
    expect(folded.indexOf('assistant_text')).toBeLessThan(folded.indexOf('divider')); // the turn's line ends the turn (board ticket 789)
    expect(view.container.querySelector('[data-kind="divider"]')!.textContent).toMatch(/ · Read a, used /); // the folded js call is still a part of the turn's caption (UX wave U2)
  });

  it('come back from main’s list when the transcript mounts again, as after a reload', async () => {
    const { b, started } = runningTurn();
    const kept = ACTIONS.map((activity, i) => ({ appSessionId: 'App-listed', tabId: TAB, at: later(started, 10 + i * 10), activity }));
    const main = installFakeMain((name) => (name === 'browser.agent.activities.list' ? ok({ activities: kept }) : ok()));
    const first = await mount(LISTED, b.events);
    await waitFor(() => expect(activityRows(first.view.container)).toEqual(ACTION_ROWS));
    expect(main.callsOf('browser.agent.activities.list')).toEqual([{ appSessionId: 'App-listed' }]);
    // a reload: the window's stores are empty and the transcript mounts afresh
    cleanup();
    resetBrowserActivity();
    useTranscriptStore.getState().drop(LISTED);
    expect(browserActivityOf(LISTED)).toEqual([]);
    const second = await mount(LISTED, b.events);
    await waitFor(() => expect(activityRows(second.view.container)).toEqual(ACTION_ROWS));
    expect(main.callsOf('browser.agent.activities.list')).toHaveLength(2);
  });

  // P5 O6 M6 (e2e:desk-web): the desk mounts this transcript over its own `desk:<project>:<session>` keys and has no
  // MAWS bridge. It turns the activity off at its mount, so its keys never reach the addressing; MAWS's own mounts still
  // refuse a bare id there.
  it('are not asked for where the host has no MAWS browser (the desk): its keys never reach the addressing', async () => {
    const main = installFakeMain(() => ok({ activities: [] }));
    const errors = vi.spyOn(console, 'error');
    try {
      await mount('desk:6f1c0a8e:ac0d9312', runningTurn().b.events, { browserActivity: false });
      await act(async () => {});
      expect(main.callsOf('browser.agent.activities.list')).toEqual([]);
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
  });

  it('are still refused on MAWS’s path for a key that is no address', async () => {
    const main = installFakeMain(() => ok({ activities: [] }));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await mount('App-bare', runningTurn().b.events);
      await waitFor(() => expect(errors).toHaveBeenCalledWith(expect.stringMatching(/^\[ipc\] browser\.agent\.activities\.list: lower: .* holds a bare id where an address belongs/)));
      expect(main.callsOf('browser.agent.activities.list')).toEqual([]);
    } finally {
      errors.mockRestore();
    }
  });

  it('render page text as plain text', () => {
    const row = browserActivityRow({ seq: 1, appSessionId: APP_A, tabId: TAB, at: '2026-10-08T10:00:00.000Z', activity: { kind: 'clicked', x: 1, y: 2, label: 'a <img src=x onerror=1>' } });
    const view = renderRow(row, { storeKey: APP_A });
    expect(lines(view.container)).toEqual(['Clicked a <img src=x onerror=1>']);
    expect(view.container.querySelector('img')).toBeNull();
  });
});

describe('an activity with no js call', () => {
  it('is a row of its own: the browser glyph and its line', () => {
    const row = browserActivityRow({ seq: 1, appSessionId: APP_A, tabId: TAB, at: '2026-10-08T10:00:00.000Z', activity: { kind: 'dialog', type: 'confirm', excerpt: 'Delete it?', answered: 'default' } });
    const view = renderRow(row, { storeKey: APP_A });
    const section = view.container.querySelector('[data-kind="browser_activity"] section')!;
    expect(lines(section)).toEqual(['Confirm "Delete it?" answered by default after 30 s']);
    expect(section.querySelectorAll('svg')).toHaveLength(1);
  });

  it('stands in the session’s transcript at its time, after the turn it followed', async () => {
    const b = builder('2026-10-08T10:00:00.000Z');
    b.turn('u1');
    b.toolUse('j1', JS, { code: '1' });
    b.result('j1', 'ok');
    b.text('m1', 0, 'Done.');
    b.end(['u1']);
    b.tick(60_000);
    b.turn('u2', 'next prompt');
    b.text('m2', 0, 'Second answer.');
    b.end(['u2']);
    const turnEnded = b.events.find((event) => event.kind === 'turn.ended')!.at;
    const { view } = await mount(STANDALONE, b.events);
    send(STANDALONE, later(turnEnded, 5_000), { kind: 'download', filename: 'cua-report.pdf', state: 'complete' });
    const kinds = () => [...view.container.querySelectorAll('[data-kind]')].map((row) => row.getAttribute('data-kind'));
    await waitFor(() => expect(kinds()).toContain('browser_activity'));
    const order = kinds();
    const standalone = order.indexOf('browser_activity');
    expect(order.slice(0, standalone)).toContain('assistant_text'); // after the first turn's answer
    expect(order.slice(standalone + 1)).toContain('user'); // before the second prompt
    expect(lines(view.container.querySelector('[data-kind="browser_activity"]')!)).toEqual(['Downloaded cua-report.pdf']);
  });
});
