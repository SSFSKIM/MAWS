// @vitest-environment happy-dom
// The shell (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5, M7b; ux-wave's answers 1, 2, 4 to 6
// and 10), drawn over a stand-in copy: Tasks is the Task Board of every Mac serving the store and Questions the sheet's
// overview, each drawing a Mac behind by H7's rule; one sidebar wide and a foot bar narrow, hidden inside a record,
// where the bar's way back serves, or where a lead came from (FV4's G3); an address no place claims leads to the
// channels; the Band says only that the page is not
// connected; the notifications' ask is a row shown once; a notification's tap moves the open page to its address. The
// breakpoint and the touch rules are measured in a browser (e2e/shell.spec.ts), the places with a hub's copy in
// e2e/places.spec.ts.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PushController, PushState } from '../push/push';
import type { LiveCopy, MachineCopy } from '@shared/store-client/copy';
import { OPEN_MESSAGE } from '../sw/handlers';
import { PlacesState } from '../places/state';
import { NOTIFY } from './copy';
import { Router, type WorkerMessages } from './router';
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

function fakeCopy(machines: MachineCopy[]) {
  const listeners = new Set<() => void>();
  let down = false;
  const copy = {
    machines: () => machines,
    rostered: () => true,
    feedDown: () => down,
    records: () => [],
    presses: () => [],
    live: () => true,
    fate: () => null,
    bytesUrl: () => '',
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  return {
    copy: copy as unknown as LiveCopy,
    setDown(next: boolean) {
      down = next;
      for (const l of [...listeners]) l();
    },
  };
}

/** Which account answered the ask, kept across draws as the browser keeps it. */
let askedBy: string | null = null;

function fakePush(initial: PushState, outcome: PushState = { kind: 'on', kinds: ['task', 'question'] }) {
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

/** A worker's side of the window, whose messages a test sends. */
function workerSide() {
  const listeners = new Set<(event: { data: unknown }) => void>();
  const side: WorkerMessages & { send(data: unknown): void } = {
    addEventListener: (_type, listener) => void listeners.add(listener),
    removeEventListener: (_type, listener) => void listeners.delete(listener),
    send: (data) => {
      for (const l of [...listeners]) l({ data });
    },
  };
  return side;
}

let router: Router;
function draw(options: { at?: string; machines?: MachineCopy[]; push?: PushState; outcome?: PushState; onSignOut?: () => void; signingOut?: boolean } = {}) {
  history.replaceState(null, '', options.at ?? '/');
  const worker = workerSide();
  router = new Router(window, worker);
  const copy = fakeCopy(options.machines ?? [AWAKE, ASLEEP, OFF_STORE]);
  const push = fakePush(options.push ?? { kind: 'on', kinds: ['task', 'question'] }, options.outcome);
  const places = new PlacesState({ copy: copy.copy, acts: {} as never, client: {} as never, frameOrigin: 'https://frames.test' });
  render(<Shell router={router} copy={copy.copy} places={places} push={push.push} email="owner@example.com" signingOut={options.signingOut ?? false} onSignOut={options.onSignOut ?? (() => {})} />);
  return { worker, copy, push, places };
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

  it('draws Questions as the sheet’s overview of the same Macs, each with its own kind’s copy', () => {
    draw({ at: '/questions' });
    expect(document.body.textContent).toContain('laptop · copy from 2');
  });

  it('draws the overview of the one Mac `?machine=` names, and leads back to all where it names none', () => {
    draw({ at: `/questions?machine=${ASLEEP.ref}` });
    expect(document.body.textContent).toContain('laptop · copy from 2');
    cleanup();
    draw({ at: '/questions?machine=nobodyRef000000000' });
    fireEvent.click(screen.getByRole('link', { name: 'All questions' }));
    expect(location.pathname + location.search).toBe('/questions');
  });

  it('says so where no Mac serves the store', () => {
    draw({ at: '/tasks', machines: [OFF_STORE] });
    expect(screen.getByText('No Mac shares its tasks and questions with Fleet yet.')).toBeTruthy();
    cleanup();
    draw({ at: '/questions', machines: [OFF_STORE] });
    expect(screen.getByText('No Mac shares its tasks and questions with Fleet yet.')).toBeTruthy();
  });
});

describe('wide and narrow', () => {
  it('lists the places in one sidebar when wide, the current one marked', () => {
    draw({ at: '/questions' });
    const sidebar = screen.getByRole('navigation', { name: 'Places' });
    expect(sidebar.hasAttribute('data-fleet-sidebar')).toBe(true);
    // R35's order, less Channels, whose channels the sidebar lists below them (FV4)
    expect(within(sidebar).getAllByRole('link').slice(0, 3).map((l) => [l.textContent, l.getAttribute('href'), l.getAttribute('aria-current')])).toEqual([
      ['Questions', '/questions', 'page'],
      ['Tasks', '/tasks', null],
      ['Messages', '/messages', null],
    ]);
    expect(within(sidebar).getByRole('navigation', { name: 'Channels' })).toBeTruthy();
    expect(document.querySelector('[data-fleet-foot]')).toBeNull();
  });

  it('lists them in a bar at the foot when narrow, hidden inside a record, where the bar’s way back serves', () => {
    wideness(390);
    draw({ at: '/tasks' });
    expect(document.querySelector('[data-fleet-sidebar]')).toBeNull();
    const foot = screen.getByRole('navigation', { name: 'Places' });
    fireEvent.click(within(foot).getByRole('link', { name: 'Questions' }));
    expect(location.pathname).toBe('/questions');
    // no trail at a place's root (FV4, ux-wave): the foot bar says which place
    expect(screen.getByRole('navigation', { name: 'Where you are' }).textContent).toBe('');
    expect(within(foot).getAllByRole('link').map((l) => l.textContent)).toEqual(['Channels', 'Questions', 'Tasks', 'Messages']);
    act(() => router.go({ at: 'task', machine: ASLEEP.ref, task: 'a/b' }));
    expect(location.pathname).toBe(`/machines/${ASLEEP.ref}/tasks/a%2Fb`);
    expect(document.querySelector('[data-fleet-foot]')).toBeNull();
    const where = screen.getByRole('navigation', { name: 'Where you are' });
    expect(where.textContent).toBe('Tasks/laptop');
    fireEvent.click(within(where).getByRole('link', { name: 'Tasks' }));
    expect(location.pathname).toBe('/tasks');
    expect(document.querySelector('[data-fleet-foot]')).not.toBeNull();
  });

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
});

describe('an address no place claims', () => {
  it('says nothing is there and leads to the channels', () => {
    draw({ at: '/machines/mini/prompts/r-1' });
    expect(screen.getByTestId('elsewhere').textContent).toContain('Nothing at this address');
    fireEvent.click(screen.getByRole('link', { name: 'Go to Channels' }));
    expect(location.pathname).toBe('/');
    expect(document.querySelector('[data-place]')?.getAttribute('data-place')).toBe('fleet');
  });

  it('reads `/` as the fleet (R35: a cold open lands on the channels)', () => {
    draw({ at: '/' });
    expect(document.querySelector('[data-place]')?.getAttribute('data-place')).toBe('fleet');
  });
});

describe('the way back (FV4’s G3)', () => {
  it('goes where a lead came from, kept in the history entry, else to the place’s list', () => {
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

describe('the numbers (R36)', () => {
  it('are on no place at zero, and never on Channels', () => {
    wideness(390);
    draw({ at: '/' });
    expect(document.querySelectorAll('[data-fleet-count]')).toHaveLength(0);
  });
});

describe('the Band', () => {
  it('shows only while the page is not connected', () => {
    const { copy } = draw({ at: '/tasks' });
    const band = () => document.querySelector('[data-fleet-band]');
    expect(band()).toBeNull();
    act(() => copy.setDown(true));
    expect(band()?.getAttribute('role')).toBe('status');
    expect(band()?.textContent).toBe('Not connected to the hub. Fleet keeps trying, and shows what it read last.');
    act(() => copy.setDown(false));
    expect(band()).toBeNull();
  });
});

describe('the notifications’ ask', () => {
  it('is a row at the top of the first place’s list while they are off, and nowhere else', () => {
    draw({ at: '/', push: { kind: 'off' } });
    expect(screen.getByTestId('notifications-ask').textContent).toContain(NOTIFY.ask.what);
    act(() => router.go('/questions'));
    expect(screen.queryByTestId('notifications-ask')).toBeNull();
    cleanup();
    draw({ at: '/', push: { kind: 'needs-install' } });
    expect(screen.queryByTestId('notifications-ask')).toBeNull();
  });

  it('turns them on from the tap, and is not shown again', () => {
    const { push } = draw({ at: '/', push: { kind: 'off' } });
    fireEvent.click(screen.getByRole('button', { name: 'Turn on notifications' }));
    expect(push.asked).toEqual(['enable']);
    expect(screen.queryByTestId('notifications-ask')).toBeNull();
  });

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

  it('leaves a lasting entry in the menu that shows the state', () => {
    expect(NOTIFY.entry({ kind: 'on', kinds: ['task'] }, false)).toEqual({ label: 'Notifications on · Turn off', acts: true });
    expect(NOTIFY.entry({ kind: 'off' }, false)).toEqual({ label: 'Turn on notifications', acts: true });
    expect(NOTIFY.entry({ kind: 'denied' }, false).acts).toBe(false);
    expect(NOTIFY.entry({ kind: 'unsynced', why: 'refused', said: 'a member keeps at most 20 subscriptions; drop one first' }, false).label).toBe(
      'Notifications: the hub refused (a member keeps at most 20 subscriptions; drop one first) · Try again',
    );
  });
});

describe('a notification’s tap', () => {
  it('moves the open page to its address, in place', () => {
    const { worker } = draw({ at: '/tasks' });
    act(() => worker.send({ type: OPEN_MESSAGE, url: `/machines/${ASLEEP.ref}/s/sess-1` }));
    expect(location.pathname).toBe(`/machines/${ASLEEP.ref}/s/sess-1`);
    expect(screen.getByRole('navigation', { name: 'Where you are' }).textContent).toBe('Questions/laptop');
    // Another origin's address, or another message, moves nothing.
    act(() => worker.send({ type: OPEN_MESSAGE, url: 'https://other.test/tasks' }));
    act(() => worker.send({ type: 'something', url: '/tasks' }));
    expect(location.pathname).toBe(`/machines/${ASLEEP.ref}/s/sess-1`);
  });
});

describe('signing out', () => {
  it('is confirmed, and the confirmation says notifications on this phone stop too', async () => {
    const signedOut: string[] = [];
    draw({ at: '/tasks', onSignOut: () => void signedOut.push('signed out') });
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Menu' }), { button: 0, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
    const confirm = await screen.findByTestId('sign-out-confirm');
    expect(confirm.textContent).toContain('Notifications on this phone stop too.');
    expect(signedOut).toEqual([]);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Sign out' }));
    expect(signedOut).toEqual(['signed out']);
  });

  it('takes no notification press once it has begun: the menu’s entry is disabled and the ask is gone', async () => {
    draw({ at: '/', push: { kind: 'off' }, signingOut: true });
    expect(screen.queryByTestId('notifications-ask')).toBeNull();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Menu' }), { button: 0, pointerType: 'mouse' });
    const entry = await screen.findByRole('menuitem', { name: 'Turn on notifications' });
    expect(entry.getAttribute('data-disabled')).not.toBeNull();
  });
});

describe('the shell', () => {
  it('knows no route’s shape: the place that claims a route says whether it is inside a record, and where back goes', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const source = readFileSync(join(import.meta.dirname, 'Shell.tsx'), 'utf8');
    expect(source).not.toMatch(/['"](task|sheet|tasks|questions|fleet|channel|unchanneled|find|messages|conversation)['"]/);
  });
});
