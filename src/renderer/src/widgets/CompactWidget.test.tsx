import { join } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { EngineSessionStatus } from '@shared/engine/status';
import { loadScenario } from '../../../../test/support/scenario';
import { createWidgetBackend, WidgetBackendError, type WidgetBackend } from '../../../../test/support/widget-backend';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import { resetQueueStore } from '../stores/queue';
import { useSessions } from '../stores/sessions';
import { CompactWidget } from './CompactWidget';

const ROOT = join(__dirname, '../../../..');
// P5 O6 M2: the backend is main (bare ids); the page holds the address
const BARE = 'app-7412a115' as AppSessionId;
const ID = at(BARE);
const lifted = (status: EngineSessionStatus): EngineSessionStatus => ({ ...status, appSessionId: at(status.appSessionId) });
let backend: WidgetBackend;

beforeEach(() => {
  backend = createWidgetBackend({ root: ROOT, statuses: loadScenario(join(ROOT, 'test/fixtures/shell/nine-sessions.json')).engine });
  window.maws = backend.bridge();
  useSessions.setState({ engine: new Map([[ID, lifted(backend.status(BARE))]]) });
});
afterEach(() => {
  cleanup();
  resetQueueStore();
  useSessions.setState({ engine: new Map() });
  delete (window as { maws?: unknown }).maws;
});

const mount = () => {
  const close = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CompactWidget appSessionId={ID} args="" close={close} />
    </QueryClientProvider>,
  );
  return close;
};
const compactNow = () => screen.getByRole('button', { name: 'Compact' });

describe('compact widget', () => {
  it('sends /compact with the typed instructions as the next session.send, and closes', async () => {
    const close = mount();
    fireEvent.change(await screen.findByRole('textbox', { name: 'Instructions' }), { target: { value: 'focus on tests' } });
    fireEvent.click(compactNow());
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(backend.calls.filter((c) => c.command === 'session.send').map((c) => c.input)).toEqual([{ appSessionId: BARE, content: '/compact focus on tests' }]);
  });

  it('refuses while a turn is open: the control reads Wait for the turn', async () => {
    act(() => void backend.emitTurnStarted(BARE));
    useSessions.setState({ engine: new Map([[ID, lifted(backend.status(BARE))]]) });
    mount();
    await screen.findByRole('textbox', { name: 'Instructions' });
    expect(compactNow()).toHaveProperty('disabled', true);
    expect(screen.getByText('Wait for the turn')).toBeTruthy();
  });

  it('refuses behind queued messages, and names why a paused queue paused', async () => {
    useSessions.setState({ engine: new Map([[ID, { ...lifted(backend.status(BARE)), queue: { length: 1, paused: false } }]]) });
    mount();
    await screen.findByText('Queued messages go first');
    expect(compactNow()).toHaveProperty('disabled', true);
    cleanup();
    resetQueueStore();
    backend.script('session.queue.list', () => ({ entries: [], paused: true, pauseReason: 'interrupt' }));
    useSessions.setState({ engine: new Map([[ID, { ...lifted(backend.status(BARE)), queue: { length: 1, paused: true } }]]) });
    mount();
    await screen.findByText('Queue paused because you interrupted');
    expect(compactNow()).toHaveProperty('disabled', true);
  });

  it('an unanswered send says the command may still run and holds Compact now until the status moves', async () => {
    backend.script('session.send', () => {
      throw new WidgetBackendError({ code: 'timeout', message: 'session.send unanswered after 10 s' });
    });
    const close = mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Compact' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('The engine did not answer · the command may still run; check the transcript before sending again'));
    expect(compactNow()).toHaveProperty('disabled', true); // no immediate second /compact
    expect(close).not.toHaveBeenCalled();
    act(() => useSessions.getState().applyStatus({ appSessionId: ID, status: lifted(backend.emitStatus(BARE, { engineState: 'running' })) }, TEST_MACHINE));
    await waitFor(() => expect(compactNow()).toHaveProperty('disabled', false));
  });
});
