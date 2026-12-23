// A session's band, its status line and its look over a restart of the app (saved-drawings.ts): saved as they change,
// read back at rest and pressed there, with nothing the person typed in the saved text.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SAVED_TEXT_MAX } from '@shared/engine/saved-drawings';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import { record, status } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { TEST_MACHINE } from '../../../../test/support/machine';
import { useLooks } from '../look/looks';
import { useNotices } from '../stores/notices';
import { useSessions } from '../stores/sessions';
import { forgetSaid, statusLines, useModSaid } from './mod-said';
import { resetSurfaceRegistry } from './registry';
import { SAVE_MS, useSavedDrawings } from './saved-drawings';
import { connectEngineSurface } from './site';
import { SurfaceSite } from './SurfaceSite';

const ID = 'app-saved' as AppSessionId;
const button = (handle: number) => ({ type: 'Button', props: { key: 'go', label: 'Go' }, press: { plugin: 'g-mod', handle } });
const field = (handle: number, value: string) => ({ type: 'Input', props: { key: 'name', label: 'Name', value }, press: { plugin: 'g-mod', handle } });
const drawn = (...children: unknown[]) => ({ tree: { type: 'Box', props: {}, children }, props: {}, rewritten: false, hooked: true });

let file: string | null; // what main holds
let next: unknown;
let launch = 0;
let fake: FakeClient;
let disconnect: () => void;
function start(): void {
  fake = fakeClient({
    'session.ui.render': () => next,
    'session.acquire': { status: 'ready' },
    'session.ui.press': { handled: true, element: 'press' },
    'session.ui.scroll': { moved: true, offset: 0, deny: null, followEnd: false },
    'layout.readDrawings': () => ({ text: file }),
    'layout.keepDrawings': ({ text }: { text: string | null }) => void (file = text),
  });
  disconnect = connectEngineSurface(fake.client);
}
function quit(): void {
  cleanup();
  window.dispatchEvent(new Event('beforeunload'));
  disconnect();
  resetSurfaceRegistry();
  forgetSaid(ID);
  useLooks.setState({ looks: new Map() });
  useSessions.setState({ engine: new Map() });
}
const attach = (on: boolean) => {
  if (on) launch += 1;
  act(() => useSessions.getState().applyStatus({ appSessionId: ID, status: on ? { ...status(ID), launchId: `launch-${launch}`, uiSurface: { clientId: 'maws-main' } } : status(ID, { process: 'exited' }) }, TEST_MACHINE));
};
const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
function Band() {
  useSavedDrawings(ID);
  return <SurfaceSite appSessionId={ID} component="AbovePrompt" instanceId="above-prompt" props={{ isWorking: false }} client={fake.client} />;
}

beforeEach(() => {
  vi.useFakeTimers();
  file = null;
  resetSurfaceRegistry();
  useSessions.setState({ engine: new Map(), records: new Map() });
  useNotices.setState({ notices: [] });
  start();
});
afterEach(() => {
  quit();
  vi.useRealTimers();
});

describe('what a session’s mods drew, over a restart of the app', () => {
  it('is there again at rest, and a press in it wakes the session and goes once', async () => {
    next = drawn(button(7), field(8, 'my secret'));
    attach(true);
    render(<Band />);
    act(() => fake.event('session.eventBatch', { appSessionId: ID, events: [{ id: 'e', sessionId: 's', at: '2026-12-23T00:00:00.000Z', seq: 1, agentId: null, parentToolUseId: null, kind: 'plugin.status', plugin: 'g-mod', text: 'three left' } as SessionEvent] }));
    act(() => useLooks.setState({ looks: new Map([[ID, { mod: 'g-look', mode: 'dark', sound: { cue: 'loud' } }]]) }));
    await later(SAVE_MS);
    expect(file).toContain('Go');
    expect(file).not.toContain('my secret');
    expect(file).not.toContain('loud');
    attach(false);
    quit();

    start();
    attach(false);
    render(<Band />);
    await later(0);
    expect(statusLines(useModSaid.getState().get(ID))).toEqual([{ plugin: 'g-mod', text: 'three left' }]);
    expect(useLooks.getState().looks.get(ID)).toEqual({ mod: 'g-look', mode: 'dark' });
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    next = drawn(button(9), field(10, 'my secret'));
    attach(true);
    await later(1000);
    expect(fake.invoked('session.ui.press')).toMatchObject([{ handle: 9 }]);
  });

  it('gives way to the engine where the session ran on, and goes with an archived one', async () => {
    next = drawn(button(1));
    attach(true);
    render(<Band />);
    await later(SAVE_MS);
    quit();

    start();
    next = { ...drawn(), tree: { type: 'engine', ref: 0 }, hooked: false };
    attach(true);
    render(<Band />);
    await later(0);
    expect(screen.queryByRole('button', { name: 'Go' })).toBeNull();
    quit();

    start();
    useSessions.setState({ records: new Map([[ID, record(ID, { archived: true })]]) });
    render(<Band />);
    await later(0);
    expect(screen.queryByRole('button', { name: 'Go' })).toBeNull();
    expect(file).toBeNull();
  });

  it('a status line pinned before the start stands for a session that ran on, until its mod says another', async () => {
    file = JSON.stringify({ version: 1, sites: [], status: [{ plugin: 'g-mod', text: 'old', at: 'x' }, { plugin: 'g-other', text: 'pinned', at: 'x' }] });
    attach(true);
    act(() => fake.event('session.eventBatch', { appSessionId: ID, events: [{ id: 'e', sessionId: 's', at: '2026-12-23T00:00:00.000Z', seq: 1, agentId: null, parentToolUseId: null, kind: 'plugin.status', plugin: 'g-mod', text: 'new' } as SessionEvent] }));
    await later(SAVE_MS);
    expect(JSON.parse(file!).status.map(({ plugin, text }: { plugin: string; text: string }) => [plugin, text])).toEqual([['g-other', 'pinned'], ['g-mod', 'new']]);
  });

  it('panes too large to keep do not cost the session its band', async () => {
    next = drawn(button(1));
    attach(true);
    const view = render(<Band />);
    await later(0);
    next = drawn(...Array.from({ length: 20 }, () => ({ type: 'Markdown', props: { text: 'x'.repeat(10_000) } })));
    view.rerender(<><Band />{['a', 'b', 'c', 'd'].map((id) => <SurfaceSite key={id} appSessionId={ID} component="Pane" instanceId={id} props={{}} client={fake.client} />)}</>);
    await later(SAVE_MS);
    expect(file).toContain('Go');
    expect(JSON.parse(file!).sites).toHaveLength(4); // the band and three panes of four
    expect(file!.length).toBeLessThan(SAVED_TEXT_MAX);
  });
});
