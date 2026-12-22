// The session actions a row's and the toolbar's menus offer (§5.1; P5 O7 M2: a lane B session on another machine; the
// UX wave, U9, Interfaces §6: what a session on another machine offers, whether this Mac holds its record or only its
// listing).
import { afterEach, describe, expect, it } from 'vitest';
import { record } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { useLayout } from '../stores/layout';
import { A, B, resetPanelStores } from '../test-support/panel';
import { REMOTE_ACTION_COMMAND, remoteSessionActions, runSessionAction, SESSION_ACTION_IDS, SESSION_ACTIONS, sessionActionsFor } from './session-actions';
import { registerShellActions } from './shell-actions';

describe('sessionActionsFor', () => {
  // The UX wave, U9 (S-02, O-48): another machine's lane B record offers the opens, Pin where the machine keeps the
  // member's reading, and its acts over the link: Rename… and Archive for a session you own, Fork for any.
  it('offers a lane B record on another machine the opens, Fork, and Rename… and Archive when it is yours', () => {
    expect(sessionActionsFor(record('app-r'), { remote: true })).toEqual(['open', 'openHereMain', 'openHereSide', 'fork']);
    expect(sessionActionsFor(record('app-r'), { remote: true, mine: true })).toEqual(['open', 'openHereMain', 'openHereSide', 'rename', 'fork', 'archive']);
    expect(sessionActionsFor(record('app-r'))).toContain('rename');
  });

  // P5 O8 M6a: Pin too, where the machine keeps the member's own reading (it isn't known to refuse `session.reader.update`)
  it('offers Pin for a lane B session on another machine that keeps the member’s reading', () => {
    expect(sessionActionsFor(record('app-r'), { remote: true, remoteReading: true })).toEqual(['open', 'openHereMain', 'openHereSide', 'pin', 'fork']);
    expect(sessionActionsFor(record('app-r'), { remote: true, remoteReading: true, mine: true })).toEqual(['open', 'openHereMain', 'openHereSide', 'pin', 'rename', 'fork', 'archive']);
  });

  it('keeps a session on this Mac as it was, whatever `mine` says', () => {
    expect(sessionActionsFor(record('x', { holder: { kind: 'none' } }), { mine: false })).toEqual(sessionActionsFor(record('x', { holder: { kind: 'none' } })));
  });
});

describe('remoteSessionActions', () => {
  const each = (lane: 'A' | 'B', record: boolean, mine: boolean, remoteReading = true) => remoteSessionActions({ lane, record, mine, remoteReading });

  it('answers each combination of lane, record and mine, in the menu’s order', () => {
    // lane B with a record: the opens, Pin (the member's reading kept), Rename… when yours, Fork, Archive when yours
    expect(each('B', true, true)).toEqual(['open', 'openHereMain', 'openHereSide', 'pin', 'rename', 'fork', 'archive']);
    expect(each('B', true, false)).toEqual(['open', 'openHereMain', 'openHereSide', 'pin', 'fork']);
    // lane B from its listing alone: no opens and no Pin (they act on a record); its acts over the link
    expect(each('B', false, true)).toEqual(['rename', 'fork', 'archive']);
    expect(each('B', false, false)).toEqual(['fork']);
    // lane A (a terminal session there): the opens with a record, and nothing more (UC-7.4, "Not on this route")
    expect(each('A', true, true)).toEqual(['open', 'openHereMain', 'openHereSide']);
    expect(each('A', true, false)).toEqual(['open', 'openHereMain', 'openHereSide']);
    expect(each('A', false, true)).toEqual([]);
    expect(each('A', false, false)).toEqual([]);
  });

  it('offers Pin only with a record of a machine that keeps the member’s reading', () => {
    expect(each('B', true, true, false)).toEqual(['open', 'openHereMain', 'openHereSide', 'rename', 'fork', 'archive']);
    expect(each('B', false, true, true)).not.toContain('pin');
  });
});

// Session tabs (Binding 5): going to a session, and the two acts that open its conversation in the space shown.
describe('the opens', () => {
  const offs: (() => void)[] = [];
  afterEach(() => offs.splice(0).forEach((off) => off()));

  it('are first in every menu that has them, in the space’s words', () => {
    expect(SESSION_ACTION_IDS.slice(0, 3).map((id) => SESSION_ACTIONS[id])).toEqual(['Go to session', 'Open here, in the main space', 'Open here, in the right sidebar']);
    const held = record('app-t', { holder: { kind: 'terminal', pid: 4242 } });
    for (const offered of [sessionActionsFor(record('app-x')), sessionActionsFor(held), sessionActionsFor(record('app-r'), { remote: true })]) expect(offered.slice(0, 3)).toEqual(['open', 'openHereMain', 'openHereSide']);
  });

  it('go to the session’s own space, or put its conversation at a place of the space shown', () => {
    resetPanelStores(); // A's space is shown
    offs.push(registerShellActions(fakeClient().client));
    const shown = () => useLayout.getState().shown;
    const main = () => useLayout.getState().main.panes.map((pane) => pane.tabs.map((tab) => tab.id));
    const side = () => useLayout.getState().effectivePanelTabs(A).map((tab) => tab.id);

    runSessionAction('openHereMain', B);
    expect([shown(), main(), side()]).toEqual([A, [[`session:${A}`, `session:${B}`]], []]);
    runSessionAction('openHereSide', B); // the same tab: a session is in a space at most once
    expect([shown(), main(), side()]).toEqual([A, [[`session:${A}`]], [`session:${B}`]]);
    runSessionAction('open', B);
    expect([shown(), main()]).toEqual([B, [[`session:${B}`]]]);
    runSessionAction('open', A);
    expect([shown(), side()]).toEqual([A, [`session:${B}`]]); // shown as it was left
  });
});

describe('REMOTE_ACTION_COMMAND', () => {
  it('names the command each act over the link issues, and nothing for the opens or Pin', () => {
    expect(REMOTE_ACTION_COMMAND).toEqual({ rename: 'session.rename', fork: 'session.fork', archive: 'session.archive' });
  });
});
