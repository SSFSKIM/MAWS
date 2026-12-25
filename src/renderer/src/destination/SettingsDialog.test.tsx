// UX wave U7b (O-40; docs/doperpowers/plans/2026-11-12-ux-wave-U7-sidebar-title-bar-destinations.md, M5 decision 9 and
// Interfaces §H): the Settings dialog, its frame and who takes Esc in it, first to last.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsView, type SettingsSection } from '../settings-tab/SettingsView';
import { machineSettingsDefaults } from '@shared/settings/defaults';
import { settingsBridge } from '../test-support/settings-bridge';
import { registerSlot, resetSlots } from '../app/slots';
import { Sheet } from '../sessions/Sheet';
import { useLayout } from '../stores/layout';
import { resetShellStores } from '../test-support/shell-stores';
import { SettingsDialog } from './SettingsDialog';

const dialog = () => screen.queryByRole('dialog', { name: 'Settings' });
const open = (section?: SettingsSection) => act(() => useLayout.getState().openSettings(section));
const nextTask = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

// A stand-in for U11's view: the two fields rows 4 to 6 of §H need.
function View() {
  const [query, setQuery] = useState('');
  const [name, setName] = useState('kept');
  return (
    <div data-settings-body="">
      <input aria-label="Search settings" data-escape-clears value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => event.key === 'Escape' && setQuery('')} />
      <input aria-label="Name" value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') { setName('kept'); event.currentTarget.blur(); } }} />
    </div>
  );
}

beforeEach(() => {
  resetShellStores();
  registerSlot('settingsTab', View);
});
afterEach(() => {
  cleanup();
  resetSlots();
  vi.unstubAllGlobals();
});

describe('the Settings dialog', () => {
  // The second Mac run: a sheet is drawn a few frames before Radix makes it the top layer (its layer registers in an
  // effect, then the layers re-render), and an Esc in those frames reached the dialog, which closed with the sheet in it.
  // Stood in for by a dialog drawn over Settings that is no Radix layer: the dialog's Esc listener is still the top one.
  it('row 2, before the sheet is the top layer: a dialog drawn over it keeps the Esc from closing Settings', () => {
    render(<SettingsDialog />);
    open();
    const late = document.createElement('div');
    late.setAttribute('role', 'dialog');
    late.setAttribute('data-state', 'open');
    late.setAttribute('aria-label', 'A sheet not yet the top layer');
    late.innerHTML = '<button type="button">Cancel</button>';
    document.body.append(late);
    const cancel = late.querySelector('button')!;
    cancel.focus();
    fireEvent.keyDown(cancel, { key: 'Escape' });
    expect(dialog()).not.toBeNull();
    expect(useLayout.getState().settings).not.toBeNull();
    late.remove();
  });

  // The same frames with a real sheet: React left to its own schedule, and the key pressed the moment the sheet is in the
  // document, when its layer is known and Radix's one Esc listener is still the dialog's.
  it('row 2, in those frames: the Esc closes the sheet and Settings stays; one an input method composes with closes neither', async () => {
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    const show = (shown: boolean) => root.render(<><SettingsDialog />{shown && <Sheet title="Reset?" onClose={() => show(false)}><button type="button">Cancel</button></Sheet>}</>);
    act(() => show(false));
    open();
    const sheet = () => screen.queryByRole('dialog', { name: 'Reset?' });
    const pressAsDrawn = (key: KeyboardEventInit) =>
      new Promise<void>((pressed) => {
        const watch = new MutationObserver(() => {
          const drawn = sheet();
          if (drawn === null) return;
          watch.disconnect();
          drawn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...key }));
          pressed();
        });
        watch.observe(document.body, { childList: true, subtree: true });
        show(true);
      });
    const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    environment.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      await pressAsDrawn({ isComposing: true });
      await new Promise((resolve) => setTimeout(resolve, 100)); // past the frames, and past a key passed on
      expect(sheet()).not.toBeNull();
      show(false);
      await vi.waitFor(() => expect(sheet()).toBeNull(), { timeout: 3_000 });

      await pressAsDrawn({});
      expect(sheet(), 'the key came before the sheet could hear it').not.toBeNull();
      await vi.waitFor(() => expect(sheet()).toBeNull(), { timeout: 3_000 });
      expect(useLayout.getState().settings).not.toBeNull();
      expect(dialog()).not.toBeNull();
    } finally {
      environment.IS_REACT_ACT_ENVIRONMENT = true;
      act(() => root.unmount());
    }
  });

  it('row 4: a search field that holds text clears itself, and the dialog stays; the next Esc, in the empty field, closes it', async () => {
    render(<SettingsDialog />);
    open();
    const search = screen.getByRole('textbox', { name: 'Search settings' });
    fireEvent.change(search, { target: { value: 'voice' } });
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(search).toHaveProperty('value', '');
    expect(dialog()).not.toBeNull();
    fireEvent.keyDown(search, { key: 'Escape' });
    await waitFor(() => expect(dialog()).toBeNull());
  });

  it('row 5: a field with an Esc of its own reverts and is left on the first press; the second closes the dialog', async () => {
    render(<SettingsDialog />);
    open();
    const field = screen.getByRole('textbox', { name: 'Name' });
    field.focus();
    fireEvent.change(field, { target: { value: 'typed' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    await nextTask();
    expect(field).toHaveProperty('value', 'kept');
    expect(dialog()).not.toBeNull();
    expect(document.activeElement).toBe(dialog());
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(dialog()).toBeNull());
  });

  // The Esc is pressed where the keyboard is after the open: the dialog's first field, its empty search (the wave
  // architect's ruling on the first Mac run: an empty search field gives its Esc to the dialog).
  it('row 6: opened with the keyboard in the composer, it lands in the empty search; one Esc closes it, and the keyboard is back on the composer', async () => {
    render(<><textarea aria-label="Composer" /><SettingsDialog /></>);
    const composer = screen.getByRole('textbox', { name: 'Composer' });
    composer.focus();
    open();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Search settings' })));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(dialog()).toBeNull());
    expect(document.activeElement).toBe(composer);
  });
});

// The branch review: an explicit request for a section lands on it even when it is the section the dialog was opened
// at and the person has moved in the index since (U11's view, drawn as the app draws it).
describe('a request for a section', () => {
  it('opened at Usage, Appearance picked in the index, a second request for Usage lands on Usage', () => {
    const bridge = settingsBridge();
    bridge.answers['machineSettings.get'] = () => ({ settings: machineSettingsDefaults(), version: 1 }); // the Gateway section's read
    window.maws = bridge.bridge; // left installed: the sections' reads may answer after the test
    registerSlot('settingsTab', SettingsView);
    const scrolled: string[] = [];
    const spy = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (this: HTMLElement) {
      scrolled.push(this.getAttribute('aria-labelledby') ?? '');
    });
    try {
      render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SettingsDialog /></QueryClientProvider>);
      const entry = (name: string) => within(screen.getByRole('navigation', { name: 'Settings sections' })).getByRole('button', { name });
      open('usage');
      expect(entry('Usage').getAttribute('aria-current')).toBe('true');
      fireEvent.click(entry('Appearance'));
      expect(entry('Appearance').getAttribute('aria-current')).toBe('true');
      expect(scrolled.at(-1)).toBe('settings-appearance');
      open('usage');
      expect(entry('Usage').getAttribute('aria-current')).toBe('true');
      expect(scrolled.at(-1)).toBe('settings-usage');
    } finally {
      spy.mockRestore();
    }
  });
});
