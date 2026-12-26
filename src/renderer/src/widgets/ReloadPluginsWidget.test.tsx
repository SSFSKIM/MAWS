// `/reload-plugins` (E11's sitting, owner-notes 00-consolidated-plan §2.2): the engine lists it as a terminal-only command,
// and MAWS runs it as its own action over the existing `reload_plugins` control: choosing it reloads at once; a session
// with no ready process is told so and nothing is asked of the engine. The word cut (P751): the quiet spinner while it
// reloads, then a toast says what it did and the dialog closes.
import { join } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { EngineSessionStatus } from '@shared/engine/status';
import { loadScenario } from '../../../../test/support/scenario';
import { createWidgetBackend, type WidgetBackend } from '../../../../test/support/widget-backend';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { record, remoteRow } from '../../../../test/support/builders';
import { addressOf } from '@shared/machine/address';
import { heardRefusal, resetRemoteSurfaces } from '../artifacts/remote-surfaces';
import { useMachines } from '../stores/machines';
import { ipc } from '../ipc/client';
import { useNotices } from '../stores/notices';
import { useSessions } from '../stores/sessions';
import { ReloadPluginsWidget } from './ReloadPluginsWidget';
import { accessibleDescription } from '../test-support/accessible-text';

const ROOT = join(__dirname, '../../../..');
// P5 O6 M2: the backend is main (bare ids); the page holds the address
const BARE = 'app-7412a115' as AppSessionId;
const ID = at(BARE);
const lifted = (status: EngineSessionStatus): EngineSessionStatus => ({ ...status, appSessionId: at(status.appSessionId) });
let backend: WidgetBackend;

beforeEach(() => {
  backend = createWidgetBackend({ root: ROOT, statuses: loadScenario(join(ROOT, 'test/fixtures/shell/nine-sessions.json')).engine });
  window.maws = backend.bridge();
});
afterEach(() => {
  cleanup();
  useSessions.setState({ engine: new Map() });
  useNotices.setState({ notices: [] });
  delete (window as { maws?: unknown }).maws;
});

const mount = (appSessionId: AppSessionId = ID, close: () => void = () => {}) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ReloadPluginsWidget appSessionId={appSessionId} args="" close={close} />
    </QueryClientProvider>,
  );
const reloads = () => backend.calls.filter((c) => c.subtype === 'reload_plugins');

describe('/reload-plugins', () => {
  const toasts = () => useNotices.getState().notices.map((notice) => [notice.kind, notice.level, notice.text]);

  it('reloads once on opening under the quiet spinner, then says so in a toast and closes', async () => {
    backend.holdOperations(true);
    useSessions.setState({ engine: new Map([[ID, lifted(backend.status(BARE))]]) });
    const close = vi.fn();
    mount(ID, close);
    expect(document.querySelector('[data-widget="reload-plugins"] h3')?.textContent).toBe('Reload plugins');
    expect(await screen.findByRole('progressbar', { name: 'Reloading plugins…' })).toBeTruthy();
    expect(reloads()).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Reload plugins' })).toBeNull();
    expect(screen.queryByText('Working…')).toBeNull();
    expect(close).not.toHaveBeenCalled();
    act(() => void backend.settleOperations());
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(toasts()).toEqual([['toast', 'info', 'Plugins reloaded']]);
    expect(reloads()).toHaveLength(1);
  });

  it('a failed reload says the failure in its words in a toast, and closes', async () => {
    backend.scriptOutcome('session.reloadPlugins', () => ({ ok: false, error: { code: 'timeout', message: 'reload_plugins unanswered after 60 s', engineCode: null } }));
    useSessions.setState({ engine: new Map([[ID, lifted(backend.status(BARE))]]) });
    const close = vi.fn();
    mount(ID, close);
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(toasts()).toEqual([['toast', 'danger', 'reload_plugins unanswered after 60 s · timeout']]);
  });

  // P2-A (2026-10-09; the execution document §5.6): no ready process offers Load now; opening starts and asks nothing
  it('without a ready process offers Load now and asks nothing of the engine; Load now starts it, then the reload runs', async () => {
    const offStatus = ipc.on('session.status', (event) => useSessions.getState().applyStatus(event, TEST_MACHINE));
    useSessions.setState({ engine: new Map([[ID, lifted(backend.status(BARE))]]), records: new Map([[ID, record(ID)]]) });
    act(() => void backend.emitStatus(BARE, { process: 'exited' })); // the backend's engine and the store alike
    mount();
    expect(screen.getByRole('button', { name: 'Start the session to read this' })).toBeTruthy(); // the word cut (P519): Load now alone
    expect(screen.queryByText(/not running/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reload plugins' })).toBeNull();
    expect(reloads()).toEqual([]);
    expect(backend.calls.filter((c) => c.command === 'session.acquire')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Start the session to read this' }));
    await waitFor(() => expect(reloads()).toHaveLength(1));
    expect(backend.calls.filter((c) => c.command === 'session.acquire').map((c) => c.input)).toEqual([{ appSessionId: BARE, reason: 'read' }]);
    offStatus();
    useSessions.setState({ records: new Map() });
  });

  // P5 O7 M8 ("An older peer"): a machine heard refusing `session.reloadPlugins` as not offered reloads nothing on
  // opening; Reload plugins is greyed with the reason, shown beside it
  it('on a session of a machine heard not offering it, reloads nothing and greys Reload plugins with the reason', async () => {
    const remote = addressOf(OTHER_MACHINE, BARE);
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-10-31T10:00:00.000Z', generation: 1, carrier: 'relay' }]);
    useSessions.setState({ engine: new Map([[remote, { ...backend.status(BARE), appSessionId: remote }]]), listed: new Map([[remote, { ...remoteRow(OTHER_MACHINE, BARE), appId: remote }]]), listedMachines: new Set([OTHER_MACHINE]) });
    heardRefusal('session.reloadPlugins', { issues: { refusal: 'not-offered' } }, OTHER_MACHINE, TEST_MACHINE);
    try {
      mount(remote);
      const button = screen.getByRole('button', { name: 'Reload plugins' });
      expect(button.getAttribute('aria-disabled')).toBe('true'); // greyed, it keeps Tab and says why
      expect(accessibleDescription(button)).toBe('mini doesn’t offer this');
      expect(screen.getByText('mini doesn’t offer this', { ignore: '[hidden]' })).toBeTruthy(); // drawn beside it too
      await new Promise((r) => setTimeout(r, 20));
      expect(reloads()).toHaveLength(0);
    } finally {
      resetRemoteSurfaces();
      useSessions.setState({ listed: new Map(), listedMachines: new Set() });
    }
  });
});
