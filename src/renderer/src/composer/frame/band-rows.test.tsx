// Hiding one mod's row of the band (the mod client repair, U4).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { status } from '../../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { at, TEST_MACHINE } from '../../../../../test/support/machine';
import { resetSurfaceRegistry, type SiteAnswer, type SurfaceNode } from '../../engine-surface';
import { useNotices } from '../../stores/notices';
import { useSessions } from '../../stores/sessions';
import { bandRows, hideRows, shownBand, useHiddenRows } from './band-rows';
import { PluginBand } from './PluginSites';

const BARE = 'app-band' as AppSessionId;
const ID = at(BARE);
const button = (plugin: string): SurfaceNode => ({ type: 'Button', props: { key: 'go', label: `${plugin} go` }, press: { plugin, handle: 1 } });
const words = (text: string): SurfaceNode => ({ type: 'Text', props: {}, children: [text] });
const band = (children: SurfaceNode[], drawnBy: string[]): SiteAnswer => ({ tree: children.length > 1 ? { type: 'Box', props: { flexDirection: 'column' }, children } : children[0]!, props: {}, rewritten: false, hooked: true, drawnBy });

let fake: FakeClient;
beforeEach(() => {
  Object.defineProperty(window, 'maws', { configurable: true, get: () => fake?.client }); // what the sites' own client reads
  fake = fakeClient({});
  resetSurfaceRegistry();
  localStorage.clear();
  useHiddenRows.setState({ mods: [] });
  useNotices.setState({ notices: [] });
});
afterEach(cleanup);

describe('the band’s rows', () => {
  it('are each their mod’s: by what a row holds, and the one left over by who else drew', () => {
    expect(bandRows(band([words('a'), button('two')], ['two', 'one'])).map(({ mods }) => mods)).toEqual([['one'], ['two']]);
    expect(bandRows(band([words('a'), words('b')], ['two', 'one'])).map(({ mods }) => mods)).toEqual([['two', 'one'], ['two', 'one']]);
    // one mod's own column is its one row
    expect(bandRows({ tree: { type: 'Box', props: { flexDirection: 'column' }, children: [words('a'), words('b')] }, drawnBy: ['one'] })).toHaveLength(1);
  });

  it('are left out where the person hid their mod, and nothing is left where all are', () => {
    const answer = band([words('a'), button('two')], ['one', 'two']);
    expect(shownBand(answer, [])).toBe(answer.tree);
    expect(shownBand(answer, ['one'])).toEqual({ type: 'Box', props: { flexDirection: 'column' }, children: [button('two')] });
    expect(shownBand(answer, ['one', 'two'])).toBeNull();
    // owed to either of two: hidden only with both
    expect(shownBand(band([words('a'), words('b')], ['one', 'two']), ['one'])).not.toBeNull();
  });

  it('go by the band’s own menu, come back by the toast, and stay hidden over a restart', async () => {
    fake = fakeClient({ 'session.ui.render': () => band([words('kettle on'), button('two')], ['one', 'two']) });
    act(() => useSessions.getState().applyStatus({ appSessionId: ID, status: { ...status(BARE), appSessionId: ID, uiSurface: { clientId: 'maws-main' } } }, TEST_MACHINE));
    render(<PluginBand appSessionId={ID} working={false} />);
    const region = await screen.findByRole('region', { name: 'From plugins' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Mod rows' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Hide one' }));
    expect(region.textContent).not.toContain('kettle on');
    expect(region.textContent).toContain('two go');
    expect(JSON.parse(localStorage.getItem('maws.band-hidden')!)).toEqual(['one']);
    act(() => useNotices.getState().notices[0]!.actions[0]!.run());
    expect(region.textContent).toContain('kettle on');
    act(() => hideRows(['one', 'two'], true));
    expect(screen.queryByRole('region', { name: 'From plugins' })).toBeNull();
  });
});
