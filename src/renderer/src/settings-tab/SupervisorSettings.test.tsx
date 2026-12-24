// E10 Task 3.2 (E10 execution document, §Design 11; Interfaces "Settings version 10"): the Background supervisor, under
// Settings › Supervisor since U11a M9. The status line reads main's `host.status`; the idle time writes settings version 10's `supervisor`
// section; Stop all asks inline, naming the live count, then calls `host.restart {stopSessions: true}`. P5 O15 M2: every
// status is the daemon's (main reports no other transport), and the group has no shape switch and no quit default.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PreloadBridge, Settings } from '@shared/ipc/schema';
import type { HostStatus } from '@shared/ipc/schema/host';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { useHosts } from '../stores/hosts';
import { useNotices } from '../stores/notices';
import { useSettings } from '../stores/settings';
import { hostStatus as status, supervisorStatus as supervisor } from '../test-support/host-status';
import { settingsBridge, type SettingsBridge } from '../test-support/settings-bridge';
import { Section } from './parts';
import { SupervisorSection } from './SupervisorSection';
import { SupervisorSettings } from './SupervisorSettings';
import { escapeTaker } from '../destination/escape';

vi.mock('./engine-update', () => ({ openEngineUpdate: vi.fn() }));

let b: SettingsBridge;
let unsubscribe = () => {};
const settings = () => useSettings.getState().state!.settings;

// The hosts store connects on mount and reads main's snapshot: the bridge answers it with `initialStatus`. U11a M9: the
// group is drawn in its section, whose heading takes the keyboard when a pressed control leaves.
async function renderGroup(initialStatus: HostStatus = status(), initial: Settings = SETTINGS_DEFAULTS_V21, whole = false) {
  b = settingsBridge(initial);
  b.answers['host.status'] = () => initialStatus;
  window.maws = b.bridge;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = () => (
    <QueryClientProvider client={client}>
      <Section id="supervisor">{whole ? <SupervisorSection settings={settings()} /> : <SupervisorSettings settings={settings()} />}</Section>
    </QueryClientProvider>
  );
  const rendered = render(view());
  unsubscribe = useSettings.subscribe((state) => {
    if (state.state) rendered.rerender(view());
  });
  await vi.waitFor(() => expect(useHosts.getState().supervisor).toEqual(initialStatus)); // main's snapshot has landed
}
const row = (label: string) => screen.getByRole('group', { name: label });
const statusLine = async (text: string) => expect(await within(row('Status')).findByText(text)).toBeTruthy();
const event = (next: HostStatus) => act(() => useHosts.setState({ supervisor: next })); // as main's host.status event lands
const restarts = () => b.calls.filter((c) => c.name === 'host.restart').map((c) => c.input);
const toasts = () => useNotices.getState().notices.map((n) => n.text);

afterEach(() => {
  unsubscribe();
  cleanup();
  useSettings.setState({ state: null });
  useHosts.setState({ supervisor: null, hosts: { engine: null, pty: null } });
  useNotices.setState({ notices: [] });
  delete (window as { maws?: PreloadBridge }).maws;
});

describe('the status line, from host.status', () => {
  it('while waiting on an incompatible supervisor says so and offers Restart now, which stops its sessions', async () => {
    await renderGroup(status({ state: 'crashed', supervisor: null, matches: 'wire', reason: 'incompatible', waitingLiveSessions: 2 }));
    await statusLine("Waiting · the previous version's supervisor still runs 2 sessions; MAWS moves to a new one when they become idle");
    fireEvent.click(within(row('Status')).getByRole('button', { name: 'Restart now' }));
    await vi.waitFor(() => expect(restarts()).toEqual([{ stopSessions: true }]));
  });

  it('a supervisor that holds the lock and does not answer is named, with Restart now; a running one offers none', async () => {
    await renderGroup(status({ state: 'crashed', supervisor: null, matches: null, reason: 'held_lock' }));
    await statusLine('Not running · another supervisor holds its lock and does not answer');
    expect(within(row('Status')).getByRole('button', { name: 'Restart now' })).toBeTruthy();
    event(status());
    await statusLine('Running · 3 sessions');
    expect(within(row('Status')).queryByRole('button')).toBeNull();
  });

  // E11 W-D (tracker row E10 "Restart now acted flag strands focus"): the heading held the focus only while the button
  // was disabled; a refusal leaves the button offered, so the focus goes back to it and the row forgets the press
  it('a refused Restart now returns the focus from the heading to the button once it is enabled again', async () => {
    await renderGroup(status({ state: 'crashed', supervisor: null, matches: null, reason: 'held_lock' }));
    let refuse: () => void = () => {};
    const invoke = vi.mocked(b.bridge.invoke);
    const answer = invoke.getMockImplementation()!;
    invoke.mockImplementation((name, input) =>
      name === 'host.restart' ? new Promise((resolve) => (refuse = () => resolve({ ok: false, error: { code: 'internal', message: 'the engine host is not available' } }))) : answer(name, input),
    );
    const heading = screen.getByRole('heading', { name: 'Supervisor' });
    const button = within(row('Status')).getByRole('button', { name: 'Restart now' }) as HTMLButtonElement;
    button.focus();
    fireEvent.click(button);
    await vi.waitFor(() => expect(button.disabled).toBe(true));
    expect(document.activeElement).toBe(heading);
    await act(async () => refuse());
    await vi.waitFor(() => expect(button.disabled).toBe(false));
    expect(document.activeElement).toBe(button);
    expect(toasts()).toEqual(['The supervisor was not restarted · the engine host is not available']);
    // the press is forgotten: a later status that takes the button away leaves a focus moved elsewhere alone
    const field = within(row('Stop idle sessions after')).getByRole('textbox');
    field.focus();
    event(status({ state: 'starting', supervisor: null, matches: null }));
    expect(document.activeElement).toBe(field);
  });
});

// Perf-under-load M14 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §3 "The settings row", DL-21):
// the row stops idle sessions, tabbed or not, and says what is never stopped
const MINUTES_NOTE = 'A session with nothing running is stopped after this long, whether or not its tab is open, and resumes when you type or send. The session you are looking at is not stopped. Sessions with a turn, background work, a pending request, queued messages or a stateful MCP server are never stopped. The background service exits this long after its last session.';
const NEVER_NOTE = 'Idle sessions are never stopped, and the background service keeps running.';

describe('the idle time', () => {
  const field = () => within(row('Stop idle sessions after')).getByRole('textbox', { name: 'Minutes before the supervisor exits when idle' }) as HTMLInputElement;

  it('shows the setting in minutes and writes whole minutes on Enter, and null (never) when emptied', async () => {
    await renderGroup();
    expect(field().value).toBe('15'); // perf-under-load M14: the default, 15
    expect(screen.getByRole('group', { name: 'Stop idle sessions after', description: MINUTES_NOTE })).toBe(row('Stop idle sessions after')); // DL-21
    fireEvent.change(field(), { target: { value: '30' } });
    fireEvent.keyDown(field(), { key: 'Enter' });
    await vi.waitFor(() => expect(b.sets).toEqual([{ supervisor: { idleExitMinutes: 30 } }]));
    expect(field().value).toBe('30');
    fireEvent.change(field(), { target: { value: '' } });
    fireEvent.blur(field());
    await vi.waitFor(() => expect(b.sets.at(-1)).toEqual({ supervisor: { idleExitMinutes: null } }));
    expect(field().placeholder).toBe('never');
    expect(screen.getByRole('group', { name: 'Stop idle sessions after', description: NEVER_NOTE })).toBe(row('Stop idle sessions after'));
  });

  it('refuses anything but whole minutes from 1 to 1440 with a warning, writes nothing and shows the setting again', async () => {
    await renderGroup();
    for (const typed of ['0', '1441', '2.5', 'soon']) {
      fireEvent.change(field(), { target: { value: typed } });
      fireEvent.keyDown(field(), { key: 'Enter' });
      await vi.waitFor(() => expect(field().value).toBe('15'));
    }
    expect(b.sets).toEqual([]);
    expect(toasts()).toEqual(Array(4).fill('Enter whole minutes from 1 to 1440, or leave the field empty for never'));
    fireEvent.change(field(), { target: { value: ' 1440 ' } });
    fireEvent.blur(field());
    await vi.waitFor(() => expect(b.sets).toEqual([{ supervisor: { idleExitMinutes: 1440 } }]));
  });
});

// Board 951's review: on a server (the engine host's release role) idle sessions with no tab open are stopped after 24
// hours whatever the setting (SERVER_RELEASE_MS), so the row's note says so, and the stateful row is always drawn
describe('the idle time on a server (board 951)', () => {
  const SERVER_NEVER = 'Idle sessions with no tab open are stopped after 24 hours on this machine, and the background service keeps running.';

  it('with the idle time never, the note says what a server still stops', async () => {
    await renderGroup(
      status({ supervisor: supervisor({ release: { role: 'server', idleMs: 86_400_000 } }) }),
      { ...SETTINGS_DEFAULTS_V21, supervisor: { ...SETTINGS_DEFAULTS_V21.supervisor, idleExitMinutes: null } },
    );
    expect(screen.getByRole('group', { name: 'Exit the background service after', description: SERVER_NEVER })).toBe(row('Exit the background service after')); // what it sets there
    expect(screen.queryByRole('group', { name: 'Stop idle sessions after' })).toBeNull();
  });

  it('with the budget off and the idle time never, a server still draws the stateful row', async () => {
    await renderGroup(
      status({ supervisor: supervisor({ release: { role: 'server', idleMs: 86_400_000 } }) }),
      { ...SETTINGS_DEFAULTS_V21, supervisor: { ...SETTINGS_DEFAULTS_V21.supervisor, idleExitMinutes: null }, engine: { ...SETTINGS_DEFAULTS_V21.engine, memoryBudget: { enabled: false } } },
      true,
    );
    expect(row('Stateful MCP servers')).toBeTruthy();
  });
});

describe('Stop all', () => {
  const stopAll = () => within(row('Stop all')).getByRole('button', { name: 'Stop all sessions…' });

  it('Escape cancels too, and is the question’s own, so the Settings dialog around it stays (UX wave U7b)', async () => {
    await renderGroup();
    fireEvent.click(stopAll());
    const question = ['Stop all', 'Cancel'].map((name) => within(row('Stop all')).getByRole('button', { name }));
    expect(question.map((button) => escapeTaker(button))).toEqual(['own', 'own']);
    fireEvent.keyDown(within(row('Stop all')).getByRole('button', { name: 'Cancel' }), { key: 'Escape' });
    expect(stopAll()).toBeTruthy();
  });

  it('confirmed, calls host.restart with stopSessions and closes the question', async () => {
    await renderGroup();
    fireEvent.click(stopAll());
    fireEvent.click(within(row('Stop all')).getByRole('button', { name: 'Stop all' }));
    await vi.waitFor(() => expect(restarts()).toEqual([{ stopSessions: true }]));
    expect(await within(row('Stop all')).findByRole('button', { name: 'Stop all sessions…' })).toBeTruthy();
  });

  it('a question the supervisor’s restart interrupted does not come back when it is ready again', async () => {
    await renderGroup();
    fireEvent.click(stopAll());
    expect(within(row('Stop all')).getByText('Stop 3 sessions and the supervisor?')).toBeTruthy();
    event(status({ state: 'restarting', supervisor: null, matches: null }));
    expect(within(row('Stop all')).queryByText('Stop 3 sessions and the supervisor?')).toBeNull();
    event(status());
    expect(stopAll()).toBeTruthy();
    expect(within(row('Stop all')).queryByText('Stop 3 sessions and the supervisor?')).toBeNull();
    expect(within(row('Stop all')).queryByRole('button', { name: 'Cancel' })).toBeNull();
  });
});
