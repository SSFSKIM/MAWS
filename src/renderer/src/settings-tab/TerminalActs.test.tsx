import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { PreloadBridge } from '@shared/ipc/schema';
import { useNotices } from '../stores/notices';
import { settingsBridge, type SettingsBridge } from '../test-support/settings-bridge';
import { TerminalActs } from './TerminalActs';

const folder = '/Users/owner/.claude/skills/maws-triage';
let b: SettingsBridge;
beforeEach(() => {
  b = settingsBridge();
  window.maws = b.bridge;
});
afterEach(() => {
  cleanup();
  useNotices.setState({ notices: [] });
  delete (window as { maws?: PreloadBridge }).maws;
});
const row = () => screen.findByRole('switch', { name: '/complete and /snooze in terminals' });

it('is off at first, says what is copied and where, and copies it only when switched on', async () => {
  b.answers['triage.setTerminalMod'] = (input) => ({ state: (input as { on: boolean }).on ? 'on' : 'off', folder });
  render(<TerminalActs />);
  expect((await row()).getAttribute('aria-checked')).toBe('false');
  expect(screen.getByText(/Copies the maws-triage plugin/).textContent).toContain(folder);
  expect(b.calls.some(({ name }) => name === 'triage.setTerminalMod')).toBe(false);
  fireEvent.click(await row());
  expect((await screen.findByText(/The maws-triage plugin is in/)).textContent).toContain(folder);
  expect((await row()).getAttribute('aria-checked')).toBe('true');
  fireEvent.click(await row());
  await screen.findByText(/Copies the maws-triage plugin/);
  expect(b.calls.filter(({ name }) => name === 'triage.setTerminalMod').map(({ input }) => input)).toEqual([{ on: true }, { on: false }]);
});

it('leaves another folder of that name alone, and says why a write failed', async () => {
  b.answers['triage.terminalMod'] = () => ({ state: 'taken', folder });
  render(<TerminalActs />);
  expect(((await row()) as HTMLButtonElement).disabled).toBe(true);
  cleanup();
  b.answers['triage.terminalMod'] = () => ({ state: 'off', folder });
  b.answers['triage.setTerminalMod'] = () => { throw new Error('the disk is full'); };
  render(<TerminalActs />);
  fireEvent.click(await row());
  await expect.poll(() => useNotices.getState().notices.map((notice) => notice.text).join()).toContain('the disk is full');
  expect((await row()).getAttribute('aria-checked')).toBe('false');
});

it('draws no row where the spine predates the setting', async () => {
  b.answers['triage.terminalMod'] = () => { throw new Error('no such command'); };
  render(<TerminalActs />);
  await expect.poll(() => b.calls.length).toBe(1);
  expect(screen.queryByRole('switch')).toBeNull();
});
