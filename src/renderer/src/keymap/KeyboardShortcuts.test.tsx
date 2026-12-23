import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { KeymapOverrides } from '@shared/keymap/actions';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { registerShellActions } from '../app/shell-actions';
import { useSettings } from '../stores/settings';
import { runAction } from './actions-runtime';
import { KeyboardShortcuts } from './KeyboardShortcuts';

let off: () => void;
beforeEach(() => { off = registerShellActions(); });
afterEach(() => {
  const close = screen.queryByRole('button', { name: 'Close keyboard shortcuts' });
  if (close) fireEvent.click(close);
  off(); cleanup(); useSettings.setState({ state: null });
});

function setKeymap(keymap: KeymapOverrides) {
  act(() => useSettings.setState({ state: { settings: { ...SETTINGS_DEFAULTS_V21, keymap }, resolvedTheme: 'light' } }));
}

it('searches action names and effective chords, updates when bindings change, and explains an empty result', () => {
  render(<KeyboardShortcuts />);
  act(() => runAction('shortcuts.open'));
  const dialog = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });
  const search = screen.getByRole('searchbox', { name: 'Search keyboard shortcuts' });
  fireEvent.change(search, { target: { value: 'next tab in strip' } });
  expect(within(dialog).getAllByRole('row')).toHaveLength(1);
  expect(within(dialog).getByRole('row').textContent).toContain('⌘⌥]');
  setKeymap({ 'tab.stripNext': 'Cmd+Alt+Right' });
  expect(within(dialog).getByRole('row').textContent).toContain('⌘⌥→');
  fireEvent.change(search, { target: { value: 'Cmd+Alt+Right' } });
  expect(within(dialog).getAllByRole('row')).toHaveLength(1);
  expect(within(dialog).getByRole('row').textContent).toContain('Next tab in strip');
  fireEvent.change(search, { target: { value: 'nothing matches this' } });
  expect(within(dialog).queryByRole('row')).toBeNull();
  expect(within(dialog).getByRole('status').textContent).toBe('Nothing matches'); // the word cut (W127)
});
