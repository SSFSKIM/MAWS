// W3 (C6, charter §5.4 as amended 2026-10-01): a slash widget opens as one floating dialog over the window; Esc or the
// widget's close puts it away and gives the keyboard back to the session's composer.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { registerFocusTarget, resetComposerStore } from '../stores/composer';
import { registerSlashWidget } from './mentions/widgets';
import { closeWidgetDialog, openWidgetDialog, WidgetDialogHost } from './WidgetDialog';

const A = 'app-a' as AppSessionId;
afterEach(() => {
  cleanup();
  closeWidgetDialog();
  resetComposerStore();
});

describe('the widget dialog', () => {
  // A widget's close puts away the dialog it was opened in and no other: a close that lands after a second open
  // replaced it (a rename's reply, before the first widget's cleanup ran) leaves the replacement open.
  it('a widget’s close after a second open replaced it leaves the replacement open', async () => {
    const closes: (() => void)[] = [];
    const off = registerSlashWidget('rename', {
      title: 'Rename',
      component: ({ args, close }) => {
        closes.push(close);
        return <p>rename {args}</p>;
      },
    });
    try {
      render(<WidgetDialogHost />);
      act(() => openWidgetDialog(A, 'rename', 'first'));
      const closeFirst = closes.at(-1)!;
      act(() => openWidgetDialog(A, 'rename', 'second'));
      expect(screen.getByRole('dialog', { name: 'Rename' }).textContent).toContain('rename second');
      act(() => closeFirst());
      expect(screen.getByRole('dialog', { name: 'Rename' }).textContent).toContain('rename second');
      act(() => closes.at(-1)!());
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    } finally {
      off();
    }
  });

  it('closes on Esc and on the widget’s close, and the composer’s editor takes the keyboard back', async () => {
    const focusEditor = vi.fn();
    registerFocusTarget(A, { focusEditor, focusFrame: () => {}, insertText: () => {} });
    const off = registerSlashWidget('mcp', { title: 'MCP servers', component: ({ close }) => <button onClick={close}>Done</button> });
    try {
      render(<WidgetDialogHost />);
      act(() => openWidgetDialog(A, 'mcp', ''));
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(focusEditor).toHaveBeenCalled();
      act(() => openWidgetDialog(A, 'mcp', ''));
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    } finally {
      off();
    }
  });

  // UX wave U4a (M7): `/btw` on a session that can take a question closes its dialog before it paints and puts the
  // keyboard in the session's card instead; the dialog's close then leaves the keyboard where the widget put it.
  it('a widget that hands the keyboard to a field outside the dialog as it closes leaves it there', async () => {
    const focusEditor = vi.fn();
    registerFocusTarget(A, { focusEditor, focusFrame: () => {}, insertText: () => {} });
    let handOff = () => {};
    function Outside() {
      const [asked, setAsked] = useState(false);
      const field = useRef<HTMLInputElement>(null);
      useLayoutEffect(() => void (handOff = () => setAsked(true)), []);
      useEffect(() => void (asked && field.current?.focus()), [asked]);
      return <input aria-label="Card field" ref={field} />;
    }
    function HandsOff({ close }: { close(): void }) {
      useLayoutEffect(() => {
        handOff();
        close();
      }, [close]);
      return null;
    }
    const off = registerSlashWidget('btw', { title: 'Side question', component: HandsOff });
    try {
      render(
        <>
          <Outside />
          <WidgetDialogHost />
        </>,
      );
      act(() => openWidgetDialog(A, 'btw', ''));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await act(() => new Promise((resolve) => setTimeout(resolve, 20))); // past the dialog's own close focus
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Card field' }));
      expect(focusEditor).not.toHaveBeenCalled();
    } finally {
      off();
    }
  });

  // P2-B M6 (P2-D's review of the shared hunk): an Escape an input method is composing with (Korean, Japanese, Chinese)
  // cancels the composition, never the dialog; Radix's layer hears it on document capture before the field can say so.
  it('an Escape pressed while an input method composes keeps the dialog, in an empty field and in one with text', async () => {
    const off = registerSlashWidget('plugins', { title: 'Plugins', size: 'library', component: () => <input aria-label="Search plugins" data-escape-clears defaultValue="" /> });
    try {
      render(<WidgetDialogHost />);
      act(() => openWidgetDialog(A, 'plugins', ''));
      const field = screen.getByRole('textbox', { name: 'Search plugins' });
      fireEvent.keyDown(field, { key: 'Escape', isComposing: true });
      expect(screen.getByRole('dialog')).toBeTruthy();
      fireEvent.change(field, { target: { value: '한' } });
      fireEvent.keyDown(field, { key: 'Escape', isComposing: true });
      expect(screen.getByRole('dialog')).toBeTruthy();
      fireEvent.keyDown(field, { key: 'Escape' }); // the composition over, Escape in a field holding text: still the field's
      expect(screen.getByRole('dialog')).toBeTruthy();
      fireEvent.change(field, { target: { value: '' } });
      fireEvent.keyDown(field, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    } finally {
      off();
    }
  });
});
