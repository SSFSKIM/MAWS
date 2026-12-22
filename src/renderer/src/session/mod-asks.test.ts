// A mod's asks for the selection and for a view (the mod client repair, U4).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { status } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import { namePress } from '../engine-surface/presses';
import { panelHost } from '../panel/host';
import { useSessions } from '../stores/sessions';
import { connectModAsks } from './mod-asks';

const shown = vi.hoisted(() => ({ ids: new Set<string>() }));
vi.mock('../app/plugin-toasts', () => ({ shownHere: (id: string) => shown.ids.has(id) }));

const BARE = 'app-a' as AppSessionId;
const ID = at(BARE);
const OTHER = at('app-b' as AppSessionId);
// the client is given as the page's own hands it on: its events name addresses
let fake: FakeClient;
let off = () => {};
beforeEach(() => {
  shown.ids = new Set([ID, OTHER]);
  document.body.innerHTML = `
    <div data-conversation="${ID}"><div data-surface-row="UserMessage" data-request-id="row-1"><p id="one">the kettle</p><button id="go">Go</button></div><div data-surface-row="UserMessage" data-request-id="row-2"><p id="two">has boiled</p></div>
      <div contenteditable="true"><p id="box">typed</p></div></div>
    <div data-conversation="${OTHER}"><p id="far">elsewhere</p></div>`;
  fake = fakeClient({ 'session.ui.reply': { outcome: 'delivered' } });
  off = connectModAsks(fake.client);
});
afterEach(() => {
  off();
  document.getSelection()!.removeAllRanges();
  vi.restoreAllMocks();
});

const select = (from: string, to = from) => {
  const range = document.createRange();
  range.setStart(document.getElementById(from)!.firstChild!, 0);
  const last = document.getElementById(to)!.firstChild!;
  range.setEnd(last, last.textContent!.length);
  document.getSelection()!.removeAllRanges();
  document.getSelection()!.addRange(range);
};
let asks = 0;
const ask = (what: string, more: object = {}) => {
  const requestId = `r-${(asks += 1)}`;
  fake.event('session.ui.asked', { appSessionId: ID, requestId, at: new Date().toISOString(), ask: what, plugin: 'tea', agentId: null, answersPress: null, ...more });
  return (fake.invoked('session.ui.reply') as { requestId: string; answer: unknown }[]).find((reply) => reply.requestId === requestId)?.answer;
};
const turn = (kind: string) => fake.event('session.eventBatch', { appSessionId: ID, events: [{ kind }] });
const press = (id: string) => document.getElementById(id)!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));

describe('a mod’s ask for the selection', () => {
  it('is answered with the last one made in its own session, and the row it lies in', () => {
    expect(ask('selection')).toEqual({ ask: 'selection' });
    select('one');
    expect(ask('selection')).toEqual({ ask: 'selection', text: 'the kettle', instanceId: 'row-1' });
    press('go'); // a press takes the highlight down and leaves the answer
    document.getSelection()!.removeAllRanges();
    select('box'); // the message box's own is none
    expect(ask('selection')).toMatchObject({ text: 'the kettle' });
    select('far');
    expect(ask('selection')).toMatchObject({ text: 'the kettle' });
    select('one', 'two');
    expect(ask('selection')).not.toHaveProperty('instanceId');
  });

  it('is empty once the person dismissed it, or a prompt sent after it has run', () => {
    select('one');
    ask('selection');
    document.getSelection()!.removeAllRanges();
    press('two');
    expect(ask('selection')).toEqual({ ask: 'selection' });
    select('one');
    ask('selection');
    document.getSelection()!.removeAllRanges();
    turn('turn.ended'); // one that ran before it was made
    turn('turn.started');
    expect(ask('selection')).toMatchObject({ text: 'the kettle' });
    turn('turn.ended');
    expect(ask('selection')).toEqual({ ask: 'selection' });
  });

  it('is left alone where the session is not shown, and once it is too old to be heard', () => {
    expect(ask('selection', { at: new Date(Date.now() - 60_000).toISOString() })).toBeUndefined();
    shown.ids.clear();
    expect(ask('selection')).toBeUndefined();
  });
});

describe('a mod’s ask for a view', () => {
  it('opens the agent’s transcript for a press made here, and for no other', () => {
    const open = vi.spyOn(panelHost, 'addTool').mockImplementation(() => undefined as never);
    useSessions.getState().applyStatus({ appSessionId: ID, status: { ...status(BARE), appSessionId: ID, uiSurface: { clientId: 'maws-main', textWithheld: true } } }, TEST_MACHINE);
    expect(ask('view', { agentId: 'agent-1', answersPress: 'another-window' })).toBeUndefined();
    expect(open).not.toHaveBeenCalled();
    expect(ask('view', { agentId: 'agent-1', answersPress: namePress(ID) })).toEqual({ ask: 'view', shown: true });
    expect(open).toHaveBeenCalledWith('subagents', { appSessionId: ID, params: { agentId: 'agent-1', appSessionId: ID } });
    expect(ask('view', { answersPress: namePress(ID) })).toEqual({ ask: 'view', shown: true });
    expect(open).toHaveBeenCalledTimes(1);
  });
});
