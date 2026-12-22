// Why a place shows nothing of its mod's (mod client repair, U3): only what the engine, the host or the mod itself said.
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { status } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import { PluginBand } from '../composer/frame/PluginSites';
import { useSessions } from '../stores/sessions';
import { useModSaid } from './mod-said';
import { PaneNothingDrawn } from './NothingDrawn';
import { invalidateSession, resetSurfaceRegistry, type SiteAnswer } from './registry';
import { connectEngineSurface } from './site';

const BARE = 'app-why' as AppSessionId;
const ID = at(BARE); // the band asks through the app's client, which speaks in addresses
let fake: FakeClient;
let disconnect: () => void;
const attach = (more = {}) => act(() => useSessions.getState().applyStatus({ appSessionId: ID, status: { ...status(BARE), appSessionId: ID, uiSurface: { clientId: 'maws-main' }, ...more } }, TEST_MACHINE));
const why = () => document.querySelector('[data-reason]')?.textContent ?? null;
const EMPTY: SiteAnswer = { tree: { type: 'engine', ref: 0 }, hooked: true, props: {}, rewritten: false };

beforeEach(() => {
  resetSurfaceRegistry();
  useModSaid.setState(new Map(), true);
  useSessions.setState({ engine: new Map() });
  fake = fakeClient();
  disconnect = connectEngineSurface(fake.client);
  Object.defineProperty(window, 'maws', { configurable: true, get: () => fake.client });
});
afterEach(() => {
  disconnect();
  cleanup();
});

describe('a pane its mod drew nothing in', () => {
  it('gives no reason where nobody said one, then the mod’s last log line, then its load error, then the failed ask', () => {
    attach();
    const view = render(<PaneNothingDrawn appSessionId={ID} plugin="g-faulty" answer={EMPTY} />);
    expect(screen.getByRole('status').textContent).toBe('g-faulty has not drawn here yet');
    act(() => fake.event('session.eventBatch', { appSessionId: ID, events: [{ kind: 'plugin.log', plugin: 'g-faulty', text: 'no config' }, { kind: 'plugin.log', plugin: 'other', text: 'fine' }] }));
    expect(why()).toBe('Its last log line: no config');
    attach({ pluginErrors: [{ plugin: 'g-faulty@market', type: 'hooks', message: 'did not compile', path: null }] });
    expect(why()).toBe('It failed to load: did not compile');
    view.rerender(<PaneNothingDrawn appSessionId={ID} plugin="g-faulty" answer={{ ...EMPTY, tree: null, failed: 'ui_render unanswered' }} />);
    expect(why()).toBe('MAWS could not get its drawing: ui_render unanswered');
  });
});

describe('the band’s place', () => {
  it('says so when a band known to have mods failed, and nothing when it is empty by choice or no mod is known', async () => {
    attach();
    render(<PluginBand appSessionId={ID} working={false} />);
    await act(() => fake.fail('session.ui.render', 'timed out'));
    expect(why()).toBeNull();
    act(() => invalidateSession(ID));
    await act(() => fake.reply('session.ui.render', EMPTY));
    expect(why()).toBeNull();
    act(() => invalidateSession(ID));
    await act(() => fake.fail('session.ui.render', 'timed out'));
    expect(why()).toBe('A mod’s drawing here failed: timed out');
  });
});
