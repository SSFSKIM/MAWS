// The mods' status line under the composer (mod client repair, U3): the newest line, the others behind their count, kept
// while the session rests and given up to the next engine's own.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { status } from '../../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { TEST_MACHINE } from '../../../../../test/support/machine';
import { connectEngineSurface } from '../../engine-surface';
import { useModSaid } from '../../engine-surface/mod-said';
import { useSessions } from '../../stores/sessions';
import { PluginStatusLine } from './PluginStatusLine';

const ID = 'app-status' as AppSessionId;
let fake: FakeClient;
let disconnect: () => void;
const attach = (on: boolean) => act(() => useSessions.getState().applyStatus({ appSessionId: ID, status: on ? { ...status(ID), uiSurface: { clientId: 'maws-main' } } : status(ID, { process: 'exited' }) }, TEST_MACHINE));
const say = (plugin: string, text: string) => act(() => fake.event('session.eventBatch', { appSessionId: ID, events: [{ kind: 'plugin.status', plugin, text, at: '2026-12-22T00:00:00.000Z' }] }));
const line = () => screen.queryByRole('button')?.getAttribute('aria-label') ?? null;

beforeEach(() => {
  useModSaid.setState(new Map(), true);
  useSessions.setState({ engine: new Map() });
  fake = fakeClient();
  disconnect = connectEngineSurface(fake.client);
  attach(true);
  render(<PluginStatusLine appSessionId={ID} />);
});
afterEach(() => {
  disconnect();
  cleanup();
});

describe('the mods’ status line', () => {
  it('shows the newest, counts the rest, lists them all on a press, and goes with the last', () => {
    expect(line()).toBeNull();
    say('cua', 'ready');
    say('sminos', '3 agents');
    say('cua', 'busy');
    expect(line()).toBe('Status from cua: busy, and 1 more');
    expect(screen.getByRole('button').querySelector('[data-more]')?.textContent).toBe('+1');
    expect(screen.getByRole('button').querySelector('[data-count]')?.textContent).toBe('2');
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['cua busy', 'sminos 3 agents']);
    say('cua', '');
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['sminos 3 agents']);
    say('sminos', '');
    expect(line()).toBeNull();
  });

  it('stays while the session rests; the next engine’s mods alone speak once it is attached', () => {
    say('cua', 'ready');
    say('sminos', '3 agents');
    attach(false);
    expect(line()).toBe('Status from sminos: 3 agents, and 1 more');
    say('cua', 'starting again'); // said before its engine is attached
    expect(line()).toBe('Status from cua: starting again, and 1 more');
    attach(true);
    expect(line()).toBe('Status from cua: starting again');
    act(() => fake.event('session.removed', { appSessionId: ID, revision: 2 }));
    expect(line()).toBeNull();
  });
});
