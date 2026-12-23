// A mod's notification as a toast (the mod client repair, U4).
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { fakeClient } from '../../../../test/support/fake-client';
import { at } from '../../../../test/support/machine';
import { useLayout } from '../stores/layout';
import { useNotices } from '../stores/notices';
import { connectModNotices, OPEN_SESSION } from './mod-notice';

const shown = vi.hoisted(() => ({ here: true }));
vi.mock('../app/plugin-toasts', () => ({ shownHere: () => shown.here }));

const ID = at('app-a' as AppSessionId);
beforeEach(() => useNotices.setState({ notices: [] }));
afterEach(() => vi.restoreAllMocks());

it('is under the mod’s name, takes the place of the last under its key, goes when taken back, and opens a session not on screen', () => {
  const fake = fakeClient({});
  const off = connectModNotices(fake.client);
  const tell = (more: object, delivery = 'in-app') =>
    fake.event('attention.notified', { appSessionId: ID, attentionId: null, delivery, at: '', mod: { id: 'n', plugin: 'tea', source: 'tea@home', title: 'tea', text: 'Ready', key: null, sentAt: '', dueAt: null, untilBack: false, rewritten: false, ...more } });
  const texts = () => useNotices.getState().notices.map(({ text }) => text);
  tell({}, 'os');
  fake.event('attention.notified', { appSessionId: ID, attentionId: null, delivery: 'in-app', at: '' });
  expect(texts()).toEqual([]);
  tell({ title: 'Kettle' });
  tell({ key: 'k', text: 'one' });
  tell({ key: 'k', text: 'two' });
  expect(texts()).toEqual(['tea · Kettle: Ready', 'tea: two']);
  expect(useNotices.getState().notices[0]!.actions).toEqual([]);
  fake.event('session.ui.notifyCancelled', { appSessionId: ID, plugin: 'tea', source: 'tea@home', key: 'k' });
  expect(texts()).toEqual(['tea · Kettle: Ready']);
  shown.here = false;
  const open = vi.fn();
  vi.spyOn(useLayout, 'getState').mockReturnValue({ openSession: open } as never);
  tell({});
  const [action] = useNotices.getState().notices[0]!.actions;
  expect(action!.label).toBe(OPEN_SESSION);
  action!.run();
  expect(open).toHaveBeenCalledWith(ID);
  off();
});
