// The session actions a row's and the toolbar's menus offer (§5.1; P5 O7 M2: a lane B session on another machine; the
// UX wave, U9, Interfaces §6: what a session on another machine offers, whether this Mac holds its record or only its
// listing).
import { afterEach, describe, expect, it } from 'vitest';
import { fakeClient } from '../../../../test/support/fake-client';
import { useLayout } from '../stores/layout';
import { A, B, resetPanelStores } from '../test-support/panel';
import { record } from '../../../../test/support/builders';
import { remoteSessionActions, runSessionAction, sessionActionsFor } from './session-actions';
import { registerShellActions } from './shell-actions';

describe('remoteSessionActions', () => {
  const each = (lane: 'A' | 'B', record: boolean, mine: boolean) => remoteSessionActions({ lane, record, mine, remoteReading: true });

  it('offers removal only for an owned session with a worktree, and never for a terminal session', () => {
    const linked = record(A, { worktree: { path: '/repo/.claude/worktrees/topic', branch: 'topic' } });
    expect(sessionActionsFor(linked, { remote: true, mine: true })).toContain('removeWorktree');
    expect(sessionActionsFor(linked, { remote: true, mine: false })).not.toContain('removeWorktree');
    expect(sessionActionsFor({ ...linked, worktree: null }, { remote: true, mine: true })).not.toContain('removeWorktree');
  });

  it('answers each combination of lane, record and mine, in the menu’s order', () => {
    // lane B with a record: the opens, Pin (the member's reading kept), Rename… when yours, Fork, Archive when yours
    expect(each('B', true, true)).toEqual(['open', 'openHereMain', 'openHereSide', 'pin', 'rename', 'fork', 'forkToWorktree', 'archive', 'deleteConversation']);
    expect(each('B', true, false)).toEqual(['open', 'openHereMain', 'openHereSide', 'pin', 'fork', 'forkToWorktree']);
    // lane B from its listing alone: no opens and no Pin (they act on a record); its acts over the link
    expect(each('B', false, true)).toEqual(['rename', 'fork', 'forkToWorktree', 'archive', 'deleteConversation']);
    expect(each('B', false, false)).toEqual(['fork', 'forkToWorktree']);
    // lane A (a terminal session there): the opens with a record, and nothing more (UC-7.4, "Not on this route")
    expect(each('A', true, true)).toEqual(['open', 'openHereMain', 'openHereSide']);
    expect(each('A', true, false)).toEqual(['open', 'openHereMain', 'openHereSide']);
    expect(each('A', false, true)).toEqual([]);
    expect(each('A', false, false)).toEqual([]);
  });
});

// Session tabs (Binding 5): going to a session, and the two acts that open its conversation in the space shown.
describe('the opens', () => {
  const offs: (() => void)[] = [];
  afterEach(() => offs.splice(0).forEach((off) => off()));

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
