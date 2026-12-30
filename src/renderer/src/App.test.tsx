import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { HostState, PreloadBridge } from '@shared/ipc/schema';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../test/support/machine';
import { item } from '../../../test/support/builders'; // P5 O7 M6
import type { MachineRef } from '@shared/machine/ref';
import { addressOf } from '@shared/machine/address';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';

const HOSTS: Record<'engine.hostState' | 'pty.hostState', HostState> = {
  'engine.hostState': { state: 'ready', pid: 1111, restarts: 0, revision: 1 },
  'pty.hostState': { state: 'ready', pid: 2222, restarts: 0, revision: 1 },
};

// The page against a fake `window.maws` that answers what the app asks as it mounts, both hosts ready and nothing stored.
// P5 O7 M6: `onAnnounce`, what main says before it answers the page's `attention.pendingNavigate` (M6b's fix wave: every
// machine's `remote.attention` again); `send` names the machine an event comes from (none: this Mac).
function fakeMain({ onAnnounce }: { onAnnounce?: (send: (name: string, payload: unknown, machine?: MachineRef) => void) => void } = {}) {
  const listeners = new Map<string, Set<(payload: unknown, machine?: MachineRef) => void>>();
  const send = (name: string, payload: unknown, machine?: MachineRef) => listeners.get(name)?.forEach((l) => l(payload, machine));
  const answer = (name: string) => {
    switch (name) {
      case 'settings.get':
        return { settings: SETTINGS_DEFAULTS_V21, resolvedTheme: 'light' };
      case 'engine.hostState':
      case 'pty.hostState':
        return HOSTS[name];
      // E10: the supervisor's status the hosts store reads at connect (P5 O15 M2: main on `mawsd`, not yet answering)
      case 'host.status':
        return { transport: 'daemon', state: 'ready', supervisor: null, appBuildId: 'b', appWire: 'w', mainBuild: { version: '0.0.0', commit: 'ac8724a6', builtAt: '2026-10-08T09:05:53.000Z' }, matches: null, reason: null, waitingLiveSessions: null, lastExit: null, daemon: null, daemonUnavailable: null };
      case 'fs.state':
        return {
          configHome: '/Users/new/.claude',
          watching: true,
          projects: 1,
          sessions: 1,
          bound: 0,
          followed: [],
          holders: [],
          lastScanAt: '2026-09-28T10:00:01.000Z',
          lastScan: { projects: 3, sessions: 1, changed: 1, durationMs: 1234 },
        };
      case 'machines.list': // P5 O6 M4: the roster the shell reads at connect: this machine only
        return { machines: [{ ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: '2026-10-27T10:00:00.000Z', generation: 0 }] };
      case 'org.status': // P5 O7 M2: the hub's access for the sidebar's notice: no org
        return { state: 'none' };
      case 'org.rows': // P5 O8 M2: the org's rows at connect: no other machine, nothing listed
        return { machines: [], rows: [], complete: true, pending: [], members: [], member: null }; // M5: and no owners
      case 'org.projects': // the project registry's M11: signed out, no project and no key
        return { projects: [], keys: {}, moved: {}, removals: [], seen: {} };
      case 'org.projectActs': // the project registry's M12: no maws command waits for a confirmation
        return { asks: [] };
      case 'org.view': // P5 O8 M5b: this Mac's one owner, read at connect: no held head
        return null;
      case 'session.list':
        return { sessions: [], revision: 1 };
      case 'session.projects.list':
        return { projects: [{ id: 'p1', name: 'maws-accept', directory: '/private/tmp/maws-accept', order: 0, createdAt: '2026-09-28T10:00:00.000Z' }], revision: 1 };
      case 'session.replay.fixtures':
        return { fixtures: [{ id: 'f1', name: 'workflow', kind: 'journal', path: '/repo/spikes/protocol-probe/fixtures/pass2/workflow.jsonl', sessionId: null, addedAt: '2026-09-28T10:00:00.000Z', lastPlayedAt: null }] };
      case 'git.watch': // the new session's composer watches its project's folder
        return { repoRoot: '/private/tmp/maws-accept', gitDir: '/private/tmp/maws-accept/.git', commonDir: '/private/tmp/maws-accept/.git', isWorktree: false, branch: 'main', head: 'abcdef0123456789abcdef0123456789abcdef01', upstream: null, remoteUrl: null, ahead: 0, behind: 0, dirty: false, files: [], stashCount: 0, checkedAt: '2026-09-28T10:00:00.000Z' };
      case 'git.unwatch':
        return undefined;
      // C5 start: the shell's snapshots (the record side above is C4's)
      case 'session.digests':
        return { digests: [] };
      case 'engine.sessions': // the engine table at connect (debt wave 3)
        return [];
      case 'session.launchMode':
        return { mode: 'index' };
      case 'attention.list':
        return [];
      case 'attention.pendingNavigate':
        onAnnounce?.(send);
        return { navigate: null };
      case 'layout.list':
        return { keys: [] };
      case 'layout.get':
        return { value: null };
      case 'layout.set':
      case 'layout.commit':
      case 'layout.setEnabledActions':
      case 'session.setVisible':
      case 'attention.viewing':
      case 'attention.onScreen': // perf-under-load M12
        return undefined;
      case 'attention.windowFocus': // ticket 979
        return { focused: false };
      // C5 end
      // C7 start: the status line's shared ClaudeUsage read (none installed here); its dismissed banners come through
      // `layout.get` above. The composer's slot and key registrations make no call on mount (no session is open).
      case 'settings.usage':
        return { available: false, dataDir: '/nowhere', readAt: '2026-09-28T10:00:00.000Z', error: 'absent', drainTarget: null, drainTargetIsManual: false, accounts: [], pinsFor: {}, gateway: null, codex: null, activity: null };
      // C7 end
      // C9 start: the page's terminal re-adoption reads the host's ptys on mount (none here), so no mount call reaches
      // the rejecting default (C7 M4a review)
      case 'pty.list':
        return { ptys: [] };
      // C9 end
      // C10 start: no unstarted sessions, no interrupted deletes
      case 'session.intent.list':
        return { intents: [] };
      case 'session.deletions.list':
        return { manifests: [] };
      // C10 end
      // C12 start: the memory budget's snapshot at connect (under budget, nothing held)
      case 'engine.budget':
        return { enabled: true, limitKiB: 8_388_608, totalKiB: 0, sampledAt: null, over: false, overWithoutCandidate: false, candidates: 0, settling: 0, releasing: null, blocked: [], lastRelease: null };
      // M4: Quit when idle's snapshot at connect (main is not waiting)
      case 'layout.quitWait':
        return { waiting: null };
      // C12 end
      // E4a start: the browser store's first list at connect (no tabs)
      case 'browser.tabs.list':
        return { tabs: [], selected: {} };
      // E4a end
      // E4b start: the import store's records at connect (none imported)
      case 'browser.import.list':
        return { profiles: [], fileBroken: false, running: null };
      // E4b end
      // P5 O9 M5: the lane A store's first list at connect (no terminal session driven through its bridge)
      case 'laneA.list':
        return { states: [] };
      // UX wave U6b-5b: the window's zoom read at connect (100 %)
      case 'layout.zoom':
        return { factor: 1 };
      // mod client repair, U6: no look at connect
      case 'layout.ground':
        return {};
      case 'layout.readDrawings':
        return { text: null };
      case 'layout.keepDrawings':
        return undefined;
      // board ticket 934: the SSH add store's first reads at connect (no run, no machine added over SSH)
      case 'ssh.add.status':
        return null;
      case 'machines.departures': // RW11 H3: nobody is signed in
        return null;
      case 'intent.starts': // RW9 F6: no chat starting
        return { starts: [] };
      case 'intent.list': // RW6: no message on its way
        return { intents: [] };
      case 'ssh.upkeep.status': // RW11 H5
        return { offers: [], runs: [] };
      // the attention sidebar: the triage store's first reads at connect (nothing put away, no folder gone)
      case 'triage.list':
        return { entries: [] };
      case 'triage.folders':
        return { gone: [] };
      case 'remote.showing': // RW10 G10: no side thread on another machine
        return undefined;
      default:
        throw new Error(`unexpected ${name}`);
    }
  };
  window.maws = {
    invoke: vi.fn(async (name: string) => ({ ok: true, value: answer(name) })),
    on: vi.fn((name: string, listener: (payload: unknown, machine?: MachineRef) => void) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(listener);
      return () => listeners.get(name)!.delete(listener);
    }),
    localMachine: TEST_MACHINE,
  } as unknown as PreloadBridge;
  current = { send };
}

let current: { send(name: string, payload: unknown): void } | null = null;

// The first import of the app transforms its whole module graph, which under the React Compiler (vitest's
// `renderer-compiled-timing`) can outlast a case's 30 s on a loaded machine; warmed once here, every case keeps its
// own budget (each still imports the app afresh, from the transformed modules).
beforeAll(async () => {
  fakeMain();
  await import('./App');
  delete (window as { maws?: PreloadBridge }).maws;
}, 300_000);

// The app opens, then Help › Diagnostics arrives from the menu.
async function renderApp() {
  vi.resetModules(); // a fresh settings store per test
  const { App } = await import('./App');
  await act(async () => void render(<App />));
  await act(async () => current!.send('layout.action', { action: 'diagnostics.open', arg: null }));
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
}

// P5 O7 M6 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M6; M6b's fix wave): main says every machine's
// attention feed again when a page announces itself (`attention.pendingNavigate`), so the page must hear `remote.attention`
// before it announces: a reloaded page or a new window holds the other machines' items at once.
describe('the page’s announcement', () => {
  afterEach(() => {
    cleanup();
    delete (window as { maws?: PreloadBridge }).maws;
  });

  it('receives the remote partitions main says again before answering it', async () => {
    const waiting = item('b1', 'permission', '2026-11-01T09:00:00Z');
    fakeMain({ onAnnounce: (send) => send('remote.attention', { machine: OTHER_MACHINE, items: [waiting], greyed: false }, OTHER_MACHINE) });
    await renderApp();
    const { useAttention } = await import('./stores/attention');
    expect(useAttention.getState().bySession.get(addressOf(OTHER_MACHINE, waiting.appSessionId))?.map((i) => i.id)).toEqual([addressOf(OTHER_MACHINE, waiting.id)]);
  });
});

// P3-F wave S (F14 review 2): App.tsx installs `openArtifactTab` into the host actions at its module load, so a Markdown
// surface outside any Transcript (the Side tool's answer, the ask sheet's previews, the Code tool's preview, a plugin
// surface) draws a working artifact chip; links.test.tsx covers the mechanism, this case the app's own line.
describe('host actions from the app', () => {
  afterEach(() => {
    cleanup();
    delete (window as { maws?: PreloadBridge }).maws;
  });

  it("gives a Markdown surface outside any Transcript an artifact chip whose click opens the artifact's main tab", async () => {
    const ARTIFACT = '0b4f3c1e-6a2d-4c8e-9f1a-2b3c4d5e6f70';
    fakeMain();
    vi.resetModules();
    await import('./App');
    // the module instances the app's load configured
    const [{ Markdown }, { useLayout }, { activeTab }] = await Promise.all([import('./transcript/view/markdown/Markdown'), import('./stores/layout'), import('./stores/layout-model')]);
    render(<Markdown markdown={`See [the plan](maws-artifact:${ARTIFACT}).`} live={false} />);
    const chip = screen.getByRole('button', { name: 'the plan' });
    expect(chip.getAttribute('data-chip')).toBe('artifact');
    act(() => void fireEvent.click(chip));
    expect(activeTab(useLayout.getState().main)).toMatchObject({ kind: 'artifact', artifactId: ARTIFACT });
  });
});
