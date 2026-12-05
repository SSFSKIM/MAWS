// @vitest-environment happy-dom
// The shell (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5; ux-wave's answers 1, 2, 4 to 6 and 10),
// drawn over a stand-in copy: a place lists the Macs serving the store, a sleeping one with the time of its copy and an
// awake one with none, and no count; one sidebar wide and a foot bar narrow, hidden inside a record, where the bar's way
// back serves; an address no place claims leads to Tasks; the Band says only that the page is not connected; the
// notifications' ask is a row shown once; a notification's tap moves the open page to its address. The breakpoint and the
// touch rules are measured in a browser (e2e/shell.spec.ts).
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PushController, PushState } from '../push/push';
import type { LiveCopy, MachineCopy } from '../store/copy';
import { OPEN_MESSAGE } from '../sw/handlers';
import { NOTIFY } from './copy';
import { ASLEEP_MS } from './places';
import { Router, type WorkerMessages } from './router';
import { Shell } from './Shell';

const NOW = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();
const kind = (name: string, listed: string) => ({ kind: name, listed, status: { on: true, readOnly: false, set: null }, private: 0, form: 'whole' as const, records: [] });

const AWAKE: MachineCopy = { ref: 'awakeRef0000000000', name: 'studio', store: true, heard: iso(NOW - 60_000), silent: false, kinds: [kind('task', iso(NOW - 60_000))], presses: [] };
const ASLEEP: MachineCopy = {
  ref: 'asleepRef000000000',
  name: 'laptop',
  store: true,
  heard: iso(NOW - 2 * 3_600_000),
  silent: false,
  kinds: [kind('task', iso(NOW - 3 * 3_600_000)), kind('question', iso(NOW - 2 * 3_600_000))],
  presses: [],
};
const OFF_STORE: MachineCopy = { ref: 'offRef000000000000', name: 'old-mini', store: false, heard: null, silent: false, kinds: [], presses: [] };

function fakeCopy(machines: MachineCopy[]) {
  const listeners = new Set<() => void>();
  let down = false;
  const copy = {
    machines: () => machines,
    feedDown: () => down,
    records: () => [],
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
  render(<Shell router={router} copy={copy.copy} push={push.push} email="owner@example.com" signingOut={options.signingOut ?? false} onSignOut={options.onSignOut ?? (() => {})} />);
  return { worker, copy, push };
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
  it('lists each Mac serving the store by its name, a sleeping one with the time of its copy and an awake one with none', () => {
    draw({ at: '/tasks' });
    const rows = within(screen.getByTestId('machines')).getAllByRole('listitem');
    expect(rows.map((row) => row.getAttribute('data-machine'))).toEqual([AWAKE.ref, ASLEEP.ref]);
    expect(rows[0].textContent).toBe('studio');
    expect(rows[1].textContent).toBe('laptopcopy from 3h ago');
    // exact on a press
    fireEvent.click(within(rows[1]).getByRole('button'));
    expect(rows[1].textContent).not.toContain('ago');
    expect(within(rows[1]).getByRole('button').textContent).toMatch(/^copy from .*\d/);
  });

  it('takes the time of its own kind’s copy, and Questions lists the same Macs', () => {
    draw({ at: '/questions' });
    expect(screen.getByText('copy from 2h ago')).toBeTruthy();
  });

  it('draws a Mac as asleep only once the hub last heard it more than ten minutes ago', () => {
    const justNow = { ...AWAKE, heard: iso(NOW - ASLEEP_MS + 30_000) };
    const gone = { ...AWAKE, ref: 'goneRef00000000000', name: 'gone', heard: iso(NOW - ASLEEP_MS - 30_000) };
    draw({ at: '/tasks', machines: [justNow, gone] });
    expect(screen.getAllByRole('listitem').map((row) => row.hasAttribute('data-asleep'))).toEqual([false, true]);
  });

  it('lists the one Mac `?machine=` names, and leads back to all where it names none', () => {
    draw({ at: `/tasks?machine=${ASLEEP.ref}` });
    expect(screen.getAllByRole('listitem').map((r) => r.getAttribute('data-machine'))).toEqual([ASLEEP.ref]);
    cleanup();
    draw({ at: '/tasks?machine=nobodyRef000000000' });
    fireEvent.click(screen.getByRole('link', { name: 'All Macs' }));
    expect(location.pathname + location.search).toBe('/tasks');
  });

  it('says so where no Mac serves the store', () => {
    draw({ at: '/tasks', machines: [OFF_STORE] });
    expect(screen.getByText('No Mac shares its tasks and questions with Fleet yet.')).toBeTruthy();
  });
});

describe('wide and narrow', () => {
  it('lists the places in one sidebar when wide, the current one marked', () => {
    draw({ at: '/questions' });
    const sidebar = screen.getByRole('navigation', { name: 'Places' });
    expect(sidebar.hasAttribute('data-fleet-sidebar')).toBe(true);
    expect(within(sidebar).getAllByRole('link').map((l) => [l.textContent, l.getAttribute('href'), l.getAttribute('aria-current')])).toEqual([
      ['Tasks', '/tasks', null],
      ['Questions', '/questions', 'page'],
    ]);
    expect(document.querySelector('[data-fleet-foot]')).toBeNull();
  });

  it('lists them in a bar at the foot when narrow, hidden inside a record, where the bar’s way back serves', () => {
    wideness(390);
    draw({ at: '/tasks' });
    expect(document.querySelector('[data-fleet-sidebar]')).toBeNull();
    const foot = screen.getByRole('navigation', { name: 'Places' });
    fireEvent.click(within(foot).getByRole('link', { name: 'Questions' }));
    expect(location.pathname).toBe('/questions');
    expect(screen.getByRole('navigation', { name: 'Where you are' }).textContent).toBe('Questions');
    act(() => router.go({ at: 'task', machine: ASLEEP.ref, task: 'a/b' }));
    expect(location.pathname).toBe(`/machines/${ASLEEP.ref}/tasks/a%2Fb`);
    expect(document.querySelector('[data-fleet-foot]')).toBeNull();
    const where = screen.getByRole('navigation', { name: 'Where you are' });
    expect(where.textContent).toBe('Tasks/laptop');
    expect(screen.getByTestId('record-pending').textContent).toBe('Fleet cannot show tasks yet. This task will open here when it can.');
    fireEvent.click(within(where).getByRole('link', { name: 'Tasks' }));
    expect(location.pathname).toBe('/tasks');
    expect(document.querySelector('[data-fleet-foot]')).not.toBeNull();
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
  it('says nothing is there and leads to Tasks', () => {
    draw({ at: '/channels/c-1' });
    expect(screen.getByTestId('elsewhere').textContent).toContain('Nothing at this address');
    fireEvent.click(screen.getByRole('link', { name: 'Go to Tasks' }));
    expect(location.pathname).toBe('/tasks');
    expect(screen.getByTestId('machines')).toBeTruthy();
  });

  it('reads `/` as Tasks', () => {
    draw({ at: '/' });
    expect(document.querySelector('[data-place]')?.getAttribute('data-place')).toBe('tasks');
  });
});

describe('the Band', () => {
  it('shows only while the page is not connected', () => {
    const { copy } = draw({ at: '/tasks' });
    expect(screen.queryByRole('status')).toBeNull();
    act(() => copy.setDown(true));
    expect(screen.getByRole('status').textContent).toBe('Not connected to the hub. Fleet keeps trying, and shows what it read last.');
    act(() => copy.setDown(false));
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('the notifications’ ask', () => {
  it('is a row at the top of the first place’s list while they are off, and nowhere else', () => {
    draw({ at: '/tasks', push: { kind: 'off' } });
    expect(screen.getByTestId('notifications-ask').textContent).toContain(NOTIFY.ask.what);
    act(() => router.go('/questions'));
    expect(screen.queryByTestId('notifications-ask')).toBeNull();
    cleanup();
    draw({ at: '/tasks', push: { kind: 'needs-install' } });
    expect(screen.queryByTestId('notifications-ask')).toBeNull();
  });

  it('turns them on from the tap, and is not shown again', () => {
    const { push } = draw({ at: '/tasks', push: { kind: 'off' } });
    fireEvent.click(screen.getByRole('button', { name: 'Turn on notifications' }));
    expect(push.asked).toEqual(['enable']);
    expect(screen.queryByTestId('notifications-ask')).toBeNull();
  });

  it('is shown once: Not now keeps it gone in this browser', () => {
    const { push } = draw({ at: '/tasks', push: { kind: 'off' } });
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByTestId('notifications-ask')).toBeNull();
    expect(push.asked).toEqual([]);
    cleanup();
    draw({ at: '/tasks', push: { kind: 'off' } });
    expect(screen.queryByTestId('notifications-ask')).toBeNull();
  });

  it('says where the ask was why turning them on did not, with a way to try again', async () => {
    draw({ at: '/tasks', push: { kind: 'off' }, outcome: { kind: 'unsynced', why: 'refused', said: 'a member keeps at most 20 subscriptions; drop one first' } });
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
    expect(source).not.toMatch(/['"](task|sheet|tasks|questions)['"]/);
  });
});
