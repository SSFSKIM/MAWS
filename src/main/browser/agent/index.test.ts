import { EventEmitter } from 'node:events';
import type { WebContentsView } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { DEFAULT_PARTITION } from '@shared/browser/tab';
import type { EventName, EventPayload } from '@shared/ipc/schema';
import { TabStore } from '../tabs';
import { TabControls } from './control';
import { AgentCursor } from './cursor';
import { reachableSessions, startAgentPresence } from './index';
import { record } from '../../../../test/support/builders';
import { fakeSpineView } from '../../../../test/support/fake-spine-view';

// What stays of E4c's browser tools in main (P1 A-54; the in-app browser spec of 2026-10-08, M4): the lineage rule, and
// the dialogs' wrap over E4a's real store (parking: visible.test.ts).

const A = 'App-A' as AppSessionId;

describe('reachableSessions (P-24, Decision Log 29)', () => {
  const T = 'App-T' as AppSessionId;
  it('reaches a side thread and its parent; a fork, a plain session or a session the view does not hold reach themselves', () => {
    const view = fakeSpineView({
      records: [record(T, { lineage: { kind: 'side-thread', parentAppSessionId: A } as never }), record('App-F', { lineage: { kind: 'fork', parentAppSessionId: A } as never }), record(A)],
    });
    expect(reachableSessions(view, T)).toEqual([T, A]);
    expect(reachableSessions(view, 'App-F' as AppSessionId)).toEqual(['App-F']);
    expect(reachableSessions(view, A)).toEqual([A]);
    expect(reachableSessions(view, 'App-unknown' as AppSessionId)).toEqual(['App-unknown']);
    expect(reachableSessions(fakeSpineView({ unavailable: 'refused' }), T)).toEqual([T]); // an unavailable view holds no record
  });
});

// The wiring over E4a's real store: every new view's dialogs wrapped.
describe('startAgentPresence', () => {
  class FakeWebContents extends EventEmitter {
    readonly loadURL = () => Promise.resolve();
    readonly close = () => {};
    readonly isDestroyed = () => false;
    readonly setBackgroundThrottling = () => {};
    readonly send = () => {};
    readonly getLastWebPreferences = () => ({ safeDialogs: true });
    readonly native = vi.fn((_info: unknown, callback: (accept: boolean, text: string) => void) => callback(false, ''));
    constructor() {
      super();
      this.on('-run-dialog', this.native); // Electron's own dialog listener
    }
  }

  function wired() {
    const emit = (() => undefined) as <N extends EventName>(name: N, payload: EventPayload<N>) => unknown;
    const store = new TabStore({
      emit,
      createView: () => ({ webContents: new FakeWebContents() }) as unknown as WebContentsView,
      resolvePartition: () => DEFAULT_PARTITION,
      schedule: () => {},
    });
    const views = { park: () => {}, staging: () => false }; // cua #90: no view is ever staged here
    const controls = new TabControls({ store });
    const cursor = new AgentCursor({ store, controls });
    const leased = new Set<string>();
    const held: string[] = [];
    const cua = {
      holds: (tabId: string) => leased.has(tabId),
      onChange: () => () => {},
      dialogs: { holds: (tabId: string) => leased.has(tabId), hold: (entry: { tab: { tabId: string } }) => void held.push(entry.tab.tabId) },
    };
    const presence = startAgentPresence({ store, emit, views, controls, cursor, cua });
    const open = () => store.open({ appSessionId: A, url: 'https://a.test/', select: false }).tab.tabId;
    const contentsOf = (tabId: string) => store.entry(tabId)!.view!.webContents as unknown as FakeWebContents;
    const stop = () => {
      presence.dispose();
      cursor.dispose();
      controls.dispose();
    };
    return { store, leased, held, open, contentsOf, stop };
  }

  it("wraps every new view's dialogs: an agent-held tab's alert is answered with its default, a leased one's goes to cua's held route", () => {
    const w = wired();
    const tabId = w.open();
    w.store.setControl(tabId, 'agent');
    const callback = vi.fn();
    w.contentsOf(tabId).emit('-run-dialog', { dialogType: 'alert', messageText: 'Saved.', defaultPromptText: '' }, callback);
    expect(callback).toHaveBeenCalledWith(false, '');
    expect(w.contentsOf(tabId).native).not.toHaveBeenCalled();
    w.leased.add(tabId);
    const heldCallback = vi.fn();
    w.contentsOf(tabId).emit('-run-dialog', { dialogType: 'confirm', messageText: 'Leave?', defaultPromptText: '' }, heldCallback);
    expect(w.held).toEqual([tabId]);
    expect(heldCallback).not.toHaveBeenCalled();
    w.stop();
  });
});
