// Session tabs (docs/doperpowers/specs/2026-12-22-session-tabs-design.md, Binding 6): what the person opens for a session that is
// not on screen goes to that session's space, and a toast says so, with the way there.
import { afterEach, beforeEach, expect, it } from 'vitest';
import { record } from '../../../../test/support/builders';
import { TEST_MACHINE } from '../../../../test/support/machine';
import { quietly, useLayout } from '../stores/layout';
import { useNotices } from '../stores/notices';
import { placeOfTab } from '../stores/spaces';
import { useSessions } from '../stores/sessions';
import { A, B, resetPanelStores } from '../test-support/panel';
import { SPACE_COPY } from './copy';
import { connectElsewhere } from './elsewhere';

const layout = () => useLayout.getState();
const notes = (appSessionId: typeof A) => ({ kind: 'file', path: '/w/notes.md', line: null, appSessionId, machine: TEST_MACHINE }) as const;
const shownToasts = () => useNotices.getState().notices.map(({ text, level, dismissible }) => ({ text, level, dismissible }));

let off: () => void;
beforeEach(() => {
  resetPanelStores();
  useNotices.setState({ notices: [] });
  useSessions.setState((state) => ({ records: new Map(state.records).set(B, { ...record(B), title: { text: 'Beta work', source: 'user' } }) }));
  off = connectElsewhere();
});
afterEach(() => off());

it('says once where it went, however often, and its one action goes there', () => {
  layout().openTab(notes(B));
  layout().openTab({ ...notes(B), path: '/w/other.md' });
  expect(layout().shown).toBe(A);
  expect(shownToasts()).toEqual([{ text: SPACE_COPY.openedIn('Beta work'), level: 'info', dismissible: true }]);
  const { actions } = useNotices.getState().notices[0];
  expect(actions.map(({ label }) => label)).toEqual([SPACE_COPY.goTo]);
  void actions[0].run();
  expect(layout().shown).toBe(B);
  expect(placeOfTab(layout(), B, `file:${TEST_MACHINE}:/w/notes.md`)).toBe('main');
});

it('says nothing of the session on screen, nor of an agent’s or a mod’s open', () => {
  layout().openTab(notes(A));
  quietly(() => layout().openTab(notes(B)));
  expect(shownToasts()).toEqual([]);
});

it('says nothing once the shell is gone', () => {
  off();
  layout().openTab(notes(B));
  expect(shownToasts()).toEqual([]);
});
