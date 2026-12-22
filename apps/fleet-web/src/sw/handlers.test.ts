// The service worker's jobs (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5; acceptance 9) against
// a stand-in of its scope: one notification a push, one it cannot read included; a tap brings an open window to the
// address, preferring one the owner sees, or opens one there; a page asking which kinds it draws is told on its port.
import { describe, expect, it, vi } from 'vitest';
import { KINDS_MESSAGE, onMessage, onNotificationClick, onPush, OPEN_MESSAGE, type WindowLike, type WorkerScope } from './handlers';

const REF = 'b0Rj6m2xQ4uVv1n8T3kZfA';
const taskNotice = { v: 1, store: 'notice', machine: REF, name: 'studio', kind: 'task', record: 't-1', notice: 'notice-0001', line: 'Review the migration', session: null };

function scope(windows: WindowLike[] = [], authorized: () => Promise<boolean> = async () => true, drawing?: WorkerScope['drawing'], navigator?: WorkerScope['navigator']) {
  const shown: Array<{ title: string; options: NotificationOptions & { data?: unknown } }> = [];
  const steps: string[] = [];
  const opened: string[] = [];
  const badges: number[] = [];
  const worker: WorkerScope = {
    navigator: navigator ?? { setAppBadge: async (count) => void (steps.push(`badge ${count}`), badges.push(count)) },
    registration: {
      showNotification: async (title, options) => void (steps.push(`show ${title}`), shown.push({ title, options: options ?? {} })),
    },
    authorized: () => (steps.push('read the grant'), authorized()),
    drawing:
      drawing ??
      (async (work) => {
        steps.push('lock');
        try {
          return await work();
        } finally {
          steps.push('unlock');
        }
      }),
    clients: {
      matchAll: async () => windows,
      openWindow: async (url) => void opened.push(url),
    },
  };
  return { worker, shown, steps, opened, badges };
}

const windowAt = (visibility: DocumentVisibilityState = 'hidden', focused = false, refuses = false) => {
  const client = {
    url: 'https://site.test/tasks',
    visibilityState: visibility,
    focused,
    posted: [] as unknown[],
    postMessage: (message: unknown) => void client.posted.push(message),
    focus: async () => {
      if (refuses) throw new Error('not allowed to focus');
      return client;
    },
  };
  return client;
};

describe('onPush', () => {
  it('shows the one notification the payload describes', async () => {
    const { worker, shown } = scope();
    await onPush(worker, { json: () => taskNotice });
    expect(shown).toEqual([{ title: 'Review the migration', options: { body: 'studio', tag: `task/${REF}/t-1`, renotify: true, data: { url: `/machines/${REF}/tasks/t-1` } } }]);
  });

  it('still shows one for a push it cannot read: no payload, not JSON, a key it does not know', async () => {
    for (const data of [null, { json: () => { throw new SyntaxError('not JSON'); } }, { json: () => ({ ...taskNotice, more: true }) }]) {
      const { worker, shown } = scope();
      await onPush(worker, data);
      expect(shown).toEqual([{ title: 'Fleet', options: { body: 'Something is waiting for you. Open Fleet.', data: { url: '/' } } }]);
    }
  });

  it('shows only the plain prompt without a grant for the subscription held, and where it cannot tell', async () => {
    for (const authorized of [async () => false, () => Promise.reject(new Error('IndexedDB refused'))]) {
      const { worker, shown } = scope([], authorized);
      await onPush(worker, { json: () => taskNotice });
      expect(shown).toEqual([{ title: 'Fleet', options: { body: 'Something is waiting for you. Open Fleet.', data: { url: '/' } } }]);
    }
  });

  it('reads the grant and draws under the draw lock, so a revocation is wholly before or wholly after the draw', async () => {
    const { worker, steps } = scope();
    await onPush(worker, { json: () => taskNotice });
    expect(steps).toEqual(['lock', 'read the grant', 'show Review the migration', 'unlock']);
  });

  it('draws the plain prompt, once, where the draw lock cannot be had', async () => {
    const { worker, shown } = scope([], async () => true, () => Promise.reject(new Error('no Web Locks')));
    await onPush(worker, { json: () => taskNotice });
    expect(shown).toEqual([{ title: 'Fleet', options: { body: 'Something is waiting for you. Open Fleet.', data: { url: '/' } } }]);
  });
});

describe('the app’s badge (H5, M1)', () => {
  const PLAIN = { title: 'Fleet', options: { body: 'Something is waiting for you. Open Fleet.', data: { url: '/' } } };

  it('is set to what waits on a push drawn with its content, under the draw lock, and cleared at 0', async () => {
    const { worker, badges, steps } = scope();
    await onPush(worker, { json: () => ({ ...taskNotice, waiting: 5 }) });
    expect(badges).toEqual([5]);
    expect(steps).toEqual(['lock', 'read the grant', 'show Review the migration', 'badge 5', 'unlock']);
    await onPush(worker, { json: () => ({ v: 1, store: 'private', machine: REF, name: 'studio', kind: 'question', count: 2, waiting: 0 }) });
    expect(badges).toEqual([5, 0]);
  });

  it('is left as it is by a push that says no count, by the plain prompt, and where the platform has none', async () => {
    const before = scope();
    await onPush(before.worker, { json: () => taskNotice });
    expect(before.badges).toEqual([]);
    for (const authorized of [async () => false, () => Promise.reject(new Error('IndexedDB refused'))]) {
      const { worker, shown, badges } = scope([], authorized);
      await onPush(worker, { json: () => ({ ...taskNotice, waiting: 5 }) });
      expect([shown, badges]).toEqual([[PLAIN], []]);
    }
    const unread = scope();
    await onPush(unread.worker, { json: () => ({ ...taskNotice, waiting: 5, more: true }) });
    expect([unread.shown, unread.badges]).toEqual([[PLAIN], []]);
    const locked = scope([], async () => true, () => Promise.reject(new Error('no Web Locks')));
    await onPush(locked.worker, { json: () => ({ ...taskNotice, waiting: 5 }) });
    expect([locked.shown, locked.badges]).toEqual([[PLAIN], []]);
    const none = scope([], async () => true, undefined, {});
    await onPush(none.worker, { json: () => ({ ...taskNotice, waiting: 5 }) });
    expect(none.shown).toEqual([expect.objectContaining({ title: 'Review the migration' })]);
  });

  it('does not stop the notification where setting it is refused', async () => {
    const { worker, shown } = scope([], async () => true, undefined, { setAppBadge: () => Promise.reject(new Error('not installed')) });
    await onPush(worker, { json: () => ({ ...taskNotice, waiting: 5 }) });
    expect(shown).toEqual([expect.objectContaining({ title: 'Review the migration', options: expect.objectContaining({ body: 'studio' }) })]);
  });
});

describe('onNotificationClick', () => {
  const notification = (data: unknown) => ({ data, close: vi.fn() });

  it('opens Fleet at the address when no window is open', async () => {
    const { worker, opened } = scope();
    const tapped = notification({ url: `/machines/${REF}/tasks/t-1` });
    await onNotificationClick(worker, tapped);
    expect(tapped.close).toHaveBeenCalled();
    expect(opened).toEqual([`/machines/${REF}/tasks/t-1`]);
  });

  it('brings an open window forward and tells it where to go, the focused one first, then a visible one', async () => {
    const hidden = windowAt('hidden');
    const visible = windowAt('visible');
    const focused = windowAt('visible', true);
    const { worker, opened } = scope([hidden, visible, focused]);
    await onNotificationClick(worker, notification({ url: '/questions' }));
    expect(focused.posted).toEqual([{ type: OPEN_MESSAGE, url: '/questions' }]);
    expect([hidden.posted, visible.posted, opened]).toEqual([[], [], []]);
    const second = scope([hidden, visible]);
    await onNotificationClick(second.worker, notification({ url: '/questions' }));
    expect(visible.posted).toEqual([{ type: OPEN_MESSAGE, url: '/questions' }]);
  });

  it('opens a window where the open one will not come forward', async () => {
    const refusing = windowAt('visible', false, true);
    const { worker, opened } = scope([refusing]);
    await onNotificationClick(worker, notification({ url: '/tasks' }));
    expect(refusing.posted).toEqual([]);
    expect(opened).toEqual(['/tasks']);
  });

  it('opens only a path of the page’s own origin', async () => {
    for (const url of ['https://other.test/x', '//other.test/x', 'javascript:alert(1)', 7, undefined]) {
      const { worker, opened } = scope();
      await onNotificationClick(worker, notification({ url }));
      expect(opened, String(url)).toEqual(['/']);
    }
  });
});

describe('onMessage', () => {
  it('answers which kinds the worker draws on the port the page sent, and lets any other message be', () => {
    const port = { posted: [] as unknown[], postMessage: (m: unknown) => void port.posted.push(m) };
    onMessage({ type: 'something-else' }, [port]);
    onMessage({ type: KINDS_MESSAGE }, []);
    onMessage(null, [port]);
    expect(port.posted).toEqual([]);
    onMessage({ type: KINDS_MESSAGE }, [port]);
    expect(port.posted).toEqual([{ type: KINDS_MESSAGE, kinds: ['task', 'question', 'message'] }]);
  });
});
