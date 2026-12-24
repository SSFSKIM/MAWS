// The Keyboard section's capture on screen (C11 execution document, M5 pins): a row records the next chord and writes the
// whole override map as one field, the menu shortcuts set aside meanwhile. e2e/settings.spec.ts holds a refusal, an
// unbinding and Reset to defaults; keymap.test.ts the capture's rules.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PreloadBridge } from '@shared/ipc/schema';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { useSettings } from '../stores/settings';
import { settingsBridge, type SettingsBridge } from '../test-support/settings-bridge';
import { KeymapSection } from './KeymapSection';

let b: SettingsBridge;
function Live() {
  const keymap = useSettings((s) => s.state!.settings.keymap);
  return <KeymapSection keymap={keymap} />;
}
function renderSection(keymap = {}) {
  b = settingsBridge({ ...SETTINGS_DEFAULTS_V21, keymap });
  window.maws = b.bridge;
  render(<Live />);
}
const row = (title: string) => within(screen.getByRole('table', { name: 'Key bindings' })).getByRole('row', { name: title });
const chordOf = (title: string) => row(title).querySelector('kbd')!.textContent;
const record = (title: string) => {
  fireEvent.click(within(row(title)).getByRole('button', { name: `Change ${title}` }));
  return within(row(title)).getByLabelText(`${title}: Press keys… esc cancels`);
};

afterEach(() => {
  cleanup();
  useSettings.setState({ state: null });
  delete (window as { maws?: PreloadBridge }).maws;
});

describe('the keymap capture', () => {
  it('records ⌘⇧U for Next Needs-you, showing what it was while recording', async () => {
    renderSection({ 'palette.open': 'Cmd+P' });
    expect(chordOf('Next Needs-you')).toBe('⌘⇧J');
    const capture = record('Next Needs-you');
    expect(within(row('Next Needs-you')).getByRole('button', { name: 'Was ⌘⇧J' })).toBeTruthy();
    fireEvent.keyDown(capture, { key: 'Shift', code: 'ShiftLeft', shiftKey: true }); // a modifier alone waits
    expect(b.sets).toEqual([]);
    fireEvent.keyDown(capture, { key: 'U', code: 'KeyU', metaKey: true, shiftKey: true });
    await vi.waitFor(() => expect(b.sets).toEqual([{ keymap: { 'palette.open': 'Cmd+P', 'attention.next': 'Cmd+Shift+U' } }]));
    expect(chordOf('Next Needs-you')).toBe('⌘⇧U');
  });

  it('sets the menu shortcuts aside while a row records, and back when it ends by a chord, Escape, blur or unmount', async () => {
    renderSection();
    const captures = () => b.calls.filter((c) => c.name === 'layout.captureChords').map((c) => c.input);
    const capture = record('Next Needs-you');
    expect(capture.hasAttribute('data-chord-capture')).toBe(true);
    await vi.waitFor(() => expect(captures()).toEqual([{ active: true }]));
    fireEvent.keyDown(capture, { key: 'Escape', code: 'Escape' });
    await vi.waitFor(() => expect(captures()).toEqual([{ active: true }, { active: false }]));
    fireEvent.blur(record('Command palette'));
    await vi.waitFor(() => expect(captures()).toEqual([{ active: true }, { active: false }, { active: true }, { active: false }]));
    fireEvent.keyDown(record('Command palette'), { key: 'P', code: 'KeyP', metaKey: true, shiftKey: true });
    await vi.waitFor(() => expect(captures().slice(4)).toEqual([{ active: true }, { active: false }]));
    record('Command palette');
    await vi.waitFor(() => expect(captures().slice(6)).toEqual([{ active: true }]));
    cleanup();
    await vi.waitFor(() => expect(captures().slice(6)).toEqual([{ active: true }, { active: false }]));
  });
});
