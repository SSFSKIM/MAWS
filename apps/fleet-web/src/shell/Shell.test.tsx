// @vitest-environment happy-dom
// The shell (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5, M7b; ux-wave's answers 1, 2, 4 to 6
// and 10), drawn over a stand-in copy: Tasks is the Task Board of every Mac serving the store, a Mac behind drawn by H7's
// rule; the way back leads to the place's list as it was filtered, or where a lead came from (FV4's G3); the
// notifications' ask is a row shown once. The sidebar, the foot bar, the breakpoint, the touch rules and the sign-out are
// a browser's (e2e/shell.spec.ts), a notification's tap e2e/push.spec.ts's, the places with a hub's copy e2e/places.spec.ts's.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PushController, PushState } from '../push/push';
import type { LiveCopy, MachineCopy } from '@shared/store-client/copy';
import { PlacesState } from '../places/state';
import { Router } from './router';
import { Shell } from './Shell';

const NOW = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();
const kind = (name: string, listed: string) => ({ kind: name, listed, status: { on: true, readOnly: false, set: null }, private: 0, form: 'whole' as const, records: [] });

const AWAKE: MachineCopy = { ref: 'awakeRef0000000000', name: 'studio', store: true, indexed: true, heard: iso(NOW - 60_000), silent: false, kinds: [kind('task', iso(NOW - 60_000))], presses: [] };
const ASLEEP: MachineCopy = {
  ref: 'asleepRef000000000',
  name: 'laptop',
  store: true,
  indexed: true,
  heard: iso(NOW - 2 * 3_600_000),
  silent: false,
  kinds: [kind('task', iso(NOW - 3 * 3_600_000)), kind('question', iso(NOW - 2 * 3_600_000))],
  presses: [],
};
const OFF_STORE: MachineCopy = { ref: 'offRef000000000000', name: 'old-mini', store: false, indexed: false, heard: null, silent: false, kinds: [], presses: [] };

function fakeCopy(machines: MachineCopy[]): LiveCopy {
  const copy = {
    machines: () => machines,
    rostered: () => true,
    feedDown: () => false,
    records: () => [],
    presses: () => [],
    live: () => true,
    fate: () => null,
    bytesUrl: () => '',
    subscribe: () => () => {},
  };
  return copy as unknown as LiveCopy;
}

/** Which account answered the ask, kept across draws as the browser keeps it. */
let askedBy: string | null = null;

function fakePush(initial: PushState, outcome: PushState) {
  const listeners = new Set<() => void>();
  let state = initial;
  const asked: string[] = [];
  const push = {
    state: () => state,
    busy: () => false,
    asked: () => askedBy === 'me',
    answerAsk: () => void (askedBy = 'me'),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    enable: async () => {
      asked.push('enable');
      state = outcome;
      for (const l of [...listeners]) l();
    },
    disable: async () => void asked.push('disable'),
    retry: async () => void asked.push('retry'),
  };
  return { push: push as unknown as PushController, asked };
}

let router: Router;
const ON: PushState = { kind: 'on', kinds: ['task', 'question'] };
function draw(options: { at: string; push?: PushState; outcome?: PushState }) {
  history.replaceState(null, '', options.at);
  router = new Router(window);
  const copy = fakeCopy([AWAKE, ASLEEP, OFF_STORE]);
  const push = fakePush(options.push ?? ON, options.outcome ?? ON);
  const places = new PlacesState({ copy, acts: {} as never, client: {} as never, frameOrigin: 'https://frames.test' });
  render(<Shell router={router} copy={copy} places={places} push={push.push} email="owner@example.com" signingOut={false} onSignOut={() => {}} />);
  return { push, places };
}

const wideness = (width: number) => (window as unknown as { happyDOM: { setViewport(v: { width: number; height: number }): void } }).happyDOM.setViewport({ width, height: 800 });

beforeEach(() => {
  askedBy = null;
  wideness(1200);
});
afterEach(() => {
  cleanup();
  router?.stop();
});

describe('a place', () => {
  it('draws Tasks as the Task Board of every Mac serving the store, a Mac whose copy is behind saying the time of its copy', () => {
    draw({ at: '/tasks' });
    expect(document.querySelector('[data-task-board]')).not.toBeNull();
    // the hub last heard laptop two hours ago (H7's `copyBehind`); its list of tasks is three hours old
    expect(document.body.textContent).toContain('laptop · copy from 3');
    expect(document.body.textContent).not.toContain('studio · copy from');
  });
});

describe('the way back', () => {
  it('leads back from a task to the list as it was filtered', () => {
    wideness(390);
    draw({ at: `/tasks?machine=${ASLEEP.ref}` });
    act(() => router.go({ at: 'task', machine: ASLEEP.ref, task: 't1' }));
    const where = screen.getByRole('navigation', { name: 'Where you are' });
    expect(within(where).getByRole('link', { name: 'Tasks' }).getAttribute('href')).toBe(`/tasks?machine=${ASLEEP.ref}`);
  });

  it('follows a filter changed beside an open task', () => {
    const { places } = draw({ at: `/machines/${ASLEEP.ref}/tasks/t1` });
    act(() => places.setTaskFilter(AWAKE.ref));
    const where = screen.getByRole('navigation', { name: 'Where you are' });
    expect(within(where).getByRole('link', { name: 'Tasks' }).getAttribute('href')).toBe(`/tasks?machine=${AWAKE.ref}`);
  });

  it('follows the browser’s back', () => {
    draw({ at: '/tasks' });
    act(() => router.go('/questions'));
    act(() => {
      history.replaceState(null, '', '/tasks');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(document.querySelector('[data-place]')?.getAttribute('data-place')).toBe('tasks');
  });

  it('goes where a lead came from (FV4’s G3), kept in the history entry, else to the place’s list', () => {
    wideness(390);
    draw({ at: '/' });
    act(() => router.go({ at: 'questions', machine: null, channel: 'c-1' }, { address: '/channels/c-1', label: 'MAWS' }));
    act(() => router.go({ at: 'sheet', machine: ASLEEP.ref, id: 's-1', question: null }, { address: '/channels/c-1', label: 'MAWS' }));
    const where = screen.getByRole('navigation', { name: 'Where you are' });
    // the words are read from the address against this copy, which holds no channel c-1: never the entry's own label,
    // which outlives a sign-out
    expect(where.textContent).toBe('Channel/laptop');
    expect(within(where).getByRole('link', { name: 'Channel' }).getAttribute('href')).toBe('/channels/c-1');
    expect(location.search).toBe('');
    // the same address opened cold has no entry to read: its way back is its place's list
    cleanup();
    draw({ at: `/machines/${ASLEEP.ref}/s/s-1` });
    expect(within(screen.getByRole('navigation', { name: 'Where you are' })).getByRole('link', { name: 'Questions' }).getAttribute('href')).toBe('/questions');
  });
});

describe('the notifications’ ask', () => {
  it('is shown once: Not now keeps it gone in this browser', () => {
    const { push } = draw({ at: '/', push: { kind: 'off' } });
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByTestId('notifications-ask')).toBeNull();
    expect(push.asked).toEqual([]);
    cleanup();
    draw({ at: '/', push: { kind: 'off' } });
    expect(screen.queryByTestId('notifications-ask')).toBeNull();
  });

  it('says where the ask was why turning them on did not, with a way to try again', async () => {
    draw({ at: '/', push: { kind: 'off' }, outcome: { kind: 'unsynced', why: 'refused', said: 'a member keeps at most 20 subscriptions; drop one first' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Turn on notifications' })));
    const ask = screen.getByTestId('notifications-ask');
    expect(within(ask).getByRole('alert').textContent).toBe('Notifications: the hub refused (a member keeps at most 20 subscriptions; drop one first) · Try again');
    expect(within(ask).getByRole('button', { name: 'Try again' })).toBeTruthy();
    fireEvent.click(within(ask).getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('notifications-ask')).toBeNull();
  });
});
