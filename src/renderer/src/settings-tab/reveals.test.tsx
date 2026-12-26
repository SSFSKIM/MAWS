// The word cut in Settings (docs/doperpowers/specs/2026-11-16-word-cut-design.md, rule 5 and Acceptance 4): every note has
// an owner the keyboard reaches. A row with a note and no control that takes the keyboard takes Tab itself, and a note
// the keyboard's own change brings opens at once.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PreloadBridge } from '@shared/ipc/schema';
import { machineSettingsDefaults, SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { useHosts } from '../stores/hosts';
import { useNotices } from '../stores/notices';
import { useSettings } from '../stores/settings';
import { hostStatus } from '../test-support/host-status';
import { settingsBridge } from '../test-support/settings-bridge';
import { SettingsView } from './SettingsView';

const ANSWERED = { 'machineSettings.get': () => ({ settings: machineSettingsDefaults(), version: 1 }) };

function renderView(answers: Record<string, (input: unknown) => unknown> = {}) {
  const b = settingsBridge(SETTINGS_DEFAULTS_V21);
  Object.assign(b.answers, ANSWERED, answers);
  window.maws = b.bridge;
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SettingsView section={null} />
    </QueryClientProvider>,
  );
}
afterEach(() => {
  cleanup();
  useSettings.setState({ state: null });
  useNotices.setState({ notices: [] });
  useHosts.setState({ supervisor: null, hosts: { engine: null, pty: null } });
  delete (window as { maws?: PreloadBridge }).maws;
});

const row = (label: string) => screen.getByRole('group', { name: label });
// Keyboard alone: the control before `owner` takes focus, then Tab moves to it.
async function tabTo(from: HTMLElement, owner: HTMLElement) {
  act(() => from.focus());
  await userEvent.setup().tab();
  expect(document.activeElement).toBe(owner);
}
// What Tab stops at before `element`, in the page's order: Tab from there must land on `element`.
const TABBABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
function stopBefore(element: HTMLElement): HTMLElement {
  const stops = [...document.querySelectorAll<HTMLElement>(TABBABLE)].filter((el) => el.closest('[hidden]') === null);
  return stops[stops.indexOf(element) - 1]!;
}
const noteOpen = (of: HTMLElement) => of.querySelector('[data-row-note]')!.hasAttribute('data-open');

describe('every row’s note has an owner the keyboard reaches', () => {
  it('a starting supervisor with no daemon: Status and a disabled Stop all each take Tab, and their notes open (G130, G136)', async () => {
    renderView({ 'host.status': () => hostStatus({ state: 'starting', supervisor: null, daemon: null }) });
    const status = row('Status');
    await within(status).findByText('Starting');
    await vi.waitFor(() => expect(status.tabIndex).toBe(0));
    await tabTo(stopBefore(status), status);
    expect(noteOpen(status)).toBe(true);
    const stopAll = row('Stop all');
    expect(within(stopAll).getByRole('button', { name: 'Stop all sessions…' })).toHaveProperty('disabled', true);
    await vi.waitFor(() => expect(stopAll.tabIndex).toBe(0));
    await tabTo(stopBefore(stopAll), stopAll);
    expect(noteOpen(stopAll)).toBe(true);
    // a row with a control of its own stays out of the Tab order, the control its owner
    expect(row('Stop idle sessions after').tabIndex).toBe(-1);
  });

  it('turning the memory budget off from its switch opens the off note at once, the switch keeping the keyboard (G140)', async () => {
    renderView();
    const budget = row('Release idle sessions over a memory limit');
    const toggle = within(budget).getByRole('switch');
    act(() => toggle.focus());
    await userEvent.setup().keyboard(' ');
    await vi.waitFor(() => expect(budget.dataset.settingsState).toBe('off'));
    expect(document.activeElement).toBe(toggle);
    expect(noteOpen(budget)).toBe(true);
    expect(screen.getByRole('group', { name: 'Release idle sessions over a memory limit', description: 'Session info still shows the memory they use.' })).toBe(budget);
  });
});
