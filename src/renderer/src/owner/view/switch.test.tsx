// The view's switch where MAWS draws the view (UX wave U2b; the execution document, A14, decision 16 and M2): one line
// in the band's frame, `to-human view · full transcript ›` in the report and `to-human view · report only ›` in the full
// transcript, drawn only while MAWS draws a view in force; absent, not disabled, everywhere else. Its `toggleView` is
// the handler of the action "Toggle report and transcript", on the focused pane's session. Every text is invented.
import type { AppSessionId } from '@shared/graph/ids';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useLayout } from '../../stores/layout';
import { useNotices } from '../../stores/notices';
import { useTranscriptStore } from '../../stores/transcript';
import { mainShowing } from '../../test-support/panel';
import { resetShellStores } from '../../test-support/shell-stores';
import { builder } from '../../transcript/model/test-events';
import { MOD_DRAWS_NOTICE } from './copy';
import { toggleView, ViewSwitch } from './Switch';
import { showing } from '../../test-support/spaces';

const APP = 'app-switch' as AppSessionId;
type Scene = { lane: boolean; message: boolean; modDraws?: boolean };
// The session's transcript in the store, as its slot leaves it: one turn whose answer holds a message or not, the lane
// as the slot tells it, and the mod drawing or not.
async function withSession({ lane, message, modDraws }: Scene) {
  const b = builder();
  b.turn('u1', 'Count the files');
  b.text('m1', 0, message ? '<message>Three files.</message>' : 'Three files.');
  b.end(['u1']);
  const events = b.events;
  await act(() => useTranscriptStore.getState().attach(APP, { subscribe: () => () => {}, snapshot: () => Promise.resolve(events) }));
  act(() => useTranscriptStore.getState().setToHumanView(APP, { lane, tailMessage: false, ...(modDraws !== undefined && { modDraws }) }));
}
const viewOf = () => useTranscriptStore.getState().entries[APP]?.state.ui.view;

afterEach(() => {
  cleanup();
  for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
  resetShellStores();
});

describe('the switch', () => {
  // the lane off is "stands above the frame while the view is in force" of composer/Composer.test.tsx
  it.each<[string, Scene]>([
    ['the lane on, no message yet', { lane: true, message: false }],
    ['the mod drawing the view', { lane: true, message: true, modDraws: true }],
  ])('is absent, not disabled, with %s', async (_name, scene) => {
    await withSession(scene);
    const view = render(<ViewSwitch appSessionId={APP} />);
    expect(view.container.innerHTML).toBe('');
  });
});

describe('the action "Toggle report and transcript"', () => {
  it('switches the focused pane’s session between its two views while its lane is on, and does nothing otherwise', async () => {
    act(() => useLayout.setState({ ...showing(mainShowing(APP)) }));
    await withSession({ lane: true, message: true });
    act(() => toggleView());
    expect(viewOf()).toBe('transcript');
    act(() => toggleView());
    expect(viewOf()).toBe('report');
    act(() => useTranscriptStore.getState().setToHumanView(APP, { lane: false, tailMessage: false }));
    act(() => toggleView());
    expect(viewOf()).toBe('report');
  });

  // UX wave U2b (M5, "the action's notice"; decision 20): where the mod draws the view, the switch is the mod's, above
  // the composer; the action changes nothing of the tab's and says so, once however often it is pressed.
  it('in a session the mod draws, changes nothing and says in one notice where the mod’s switch is', async () => {
    act(() => useLayout.setState({ ...showing(mainShowing(APP)) }));
    useNotices.setState({ notices: [] });
    await withSession({ lane: true, message: true, modDraws: true });
    const before = viewOf();
    act(() => toggleView());
    act(() => toggleView());
    expect(viewOf()).toBe(before);
    expect(useNotices.getState().notices.map((n) => [n.kind, n.text])).toEqual([['toast', MOD_DRAWS_NOTICE]]);
    act(() => useTranscriptStore.getState().setToHumanView(APP, { lane: true, tailMessage: false, modDraws: false }));
    act(() => toggleView());
    expect(viewOf()).toBe('transcript'); // MAWS draws again: the action is the switch's
    expect(useNotices.getState().notices).toHaveLength(1);
  });
});
