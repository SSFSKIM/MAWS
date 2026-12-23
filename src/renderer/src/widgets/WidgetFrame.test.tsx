import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DropdownMenu } from 'radix-ui';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { registerFocusTarget } from '../stores/composer';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { Availability } from '@shared/ipc/schema/session';
import { digest, record } from '../../../../test/support/builders';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import { NOT_RUNNING } from '../statusline';
import { useSessions } from '../stores/sessions';
import { FRAME } from './copy';
import { useReadLoads } from './read';
import { WidgetFrame } from './WidgetFrame';
import { REL } from '../test-support/relative-time';

afterEach(() => {
  cleanup();
  delete (window as { maws?: unknown }).maws;
  useSessions.setState({ engine: new Map(), records: new Map(), digests: new Map() });
  useReadLoads.setState({ loads: new Map() });
});
// P5 O6 M2: the page holds the address; the fake bridge below is main, asked with the bare id
const BARE = 'app-1' as AppSessionId;
const ID = at(BARE);

describe('WidgetFrame', () => {
  // E11's sitting (owner-notes 00-consolidated-plan §2.2): no provenance foot; what a change writes is said in its sheet.
  // the word cut (P517): no `/name` beside the close cross; the title names the dialog
  it('shows the head and the body when ready, and no foot', () => {
    render(
      <WidgetFrame appSessionId={ID} title="Hooks" command="hooks" state="ready" error={null} close={() => {}}>
        <p>the body</p>
      </WidgetFrame>,
    );
    const frame = document.querySelector<HTMLElement>('[data-widget="hooks"]')!;
    expect(frame.querySelector('h3')?.textContent).toBe('Hooks');
    expect(frame.querySelector('header')!.textContent).not.toContain('/hooks');
    expect(screen.getByText('the body')).toBeTruthy();
    expect(frame.querySelector('footer')).toBeNull();
    expect(frame.textContent).not.toContain('Read with');
  });

  // UX wave U11a (§C): the head may carry a muted subtitle after the title; the dialog keeps the title alone as its
  // name. The word cut (N148): the head carries no note (the switch's reach is each connector row's note)
  it('draws a subtitle after the title, and none when not given', () => {
    const { rerender } = render(
      <WidgetFrame appSessionId={ID} title="Connectors" command="mcp" subtitle="MCP servers" state="ready" error={null} close={() => {}}>
        <p>the body</p>
      </WidgetFrame>,
    );
    const header = document.querySelector<HTMLElement>('[data-widget="mcp"] header')!;
    expect(header.querySelector('h3')?.textContent).toBe('Connectors');
    expect(header.querySelector('[data-widget-subtitle]')?.textContent).toBe('MCP servers');
    rerender(
      <WidgetFrame appSessionId={ID} title="Hooks" command="hooks" state="ready" error={null} close={() => {}}>
        <p>the body</p>
      </WidgetFrame>,
    );
    expect(document.querySelector('[data-widget-subtitle]')).toBeNull();
  });

  // the word cut (P518): the wait is the quiet spinner, named by its words, not "Reading…"
  it('shows the quiet spinner while reading and the error in place of the body', async () => {
    const { rerender } = render(
      <WidgetFrame appSessionId={ID} title="Hooks" command="hooks" state="loading" error={null} close={() => {}}>
        <p>the body</p>
      </WidgetFrame>,
    );
    expect(await screen.findByRole('progressbar', { name: 'Reading…' })).toBeTruthy();
    expect(screen.queryByText('Reading…')).toBeNull();
    expect(screen.queryByText('the body')).toBeNull();
    rerender(
      <WidgetFrame appSessionId={ID} title="Hooks" command="hooks" state="error" error="get_hooks_listing refused" close={() => {}}>
        <p>the body</p>
      </WidgetFrame>,
    );
    expect(screen.getByRole('alert').textContent).toBe('get_hooks_listing refused');
  });

  it('keeps the body of a ready read and says, in one line above it, that a later read failed', () => {
    render(
      <WidgetFrame appSessionId={ID} title="Hooks" command="hooks" state="ready" error="The engine did not answer · last reading shown" close={() => {}}>
        <p>the body</p>
      </WidgetFrame>,
    );
    expect(screen.getByText('the body')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('The engine did not answer · last reading shown');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('takes focus when it opens; Esc closes it and hands the keyboard back to the composer', () => {
    const close = vi.fn();
    const focusEditor = vi.fn();
    const off = registerFocusTarget(ID, { focusEditor, focusFrame: () => {}, insertText: () => {} });
    render(
      <WidgetFrame appSessionId={ID} title="Hooks" command="hooks" state="ready" error={null} close={close}>
        <button type="button">inside</button>
      </WidgetFrame>,
    );
    const frame = document.querySelector<HTMLElement>('[data-widget="hooks"]')!;
    expect(document.activeElement).toBe(frame);
    fireEvent.keyDown(screen.getByText('inside'), { key: 'Escape' });
    expect(close).toHaveBeenCalledTimes(1);
    expect(focusEditor).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Close Hooks' }));
    expect(close).toHaveBeenCalledTimes(2);
    off();
  });

  // P2-A (2026-10-09; the execution document §5.6): the frame owns the dormant states for every widget from its id.
  describe('a session with a record and no ready process', () => {
    const invoke = vi.fn(async (name: string, input: unknown) => (name === 'session.acquire' ? { ok: true, value: { status: 'ready', appSessionId: (input as { appSessionId: string }).appSessionId, launched: true, joined: false } } : { ok: true, value: null }));
    const frame = (props: { state: 'dormant' | 'starting' | 'unavailable'; error?: string | null; readAt?: number | null }) => (
      <WidgetFrame appSessionId={ID} title="Hooks" command="hooks" state={props.state} error={props.error ?? null} readAt={props.readAt} close={() => {}}>
        <p>the body</p>
      </WidgetFrame>
    );
    const acquires = () => invoke.mock.calls.filter(([name]) => name === 'session.acquire');
    const setRecord = (over: Parameters<typeof record>[1] = {}, availability: Availability = 'resumable') =>
      useSessions.setState({ records: new Map([[ID, record(ID, over)]]), digests: new Map([[ID, digest(ID, { availability })]]) });

    // the word cut (P519): Load now alone, with no "Not read yet." before it
    it('dormant with nothing read: Load now alone, which acquires for a read; mounting acquires nothing', async () => {
      invoke.mockClear();
      window.maws = { localMachine: TEST_MACHINE, invoke, on: () => () => {}, pathForFile: () => '' } as unknown as PreloadBridge;
      setRecord();
      render(frame({ state: 'dormant', readAt: null }));
      expect(screen.queryByText('Not read yet.')).toBeNull();
      expect(document.querySelector('[data-dormant-gesture]')!.textContent).toBe('Start the session to read this' + FRAME.startNote); // its name says what it does; the rest is its description
      expect(screen.queryByText('the body')).toBeNull();
      expect(screen.queryByText(NOT_RUNNING)).toBeNull();
      expect(acquires()).toHaveLength(0);
      fireEvent.click(screen.getByRole('button', { name: 'Start the session to read this' }));
      await vi.waitFor(() => expect(acquires()).toEqual([['session.acquire', { appSessionId: BARE, reason: 'read' }, TEST_MACHINE]]));
    });

    // the word cut (P521, P522): the age alone, "5 minutes ago", and Refresh as the circular arrow named by its word
    it('dormant with a cached answer: the body under its age and the Refresh glyph; without a date, Load now and no body', () => {
      setRecord();
      const { rerender } = render(frame({ state: 'dormant', readAt: Date.now() - 5 * 60_000 }));
      expect(screen.getByText('the body')).toBeTruthy();
      expect(screen.getByText(REL.ago(5, 'minute'))).toBeTruthy();
      expect(screen.queryByText(/^Read /)).toBeNull();
      const refresh = screen.getByRole('button', { name: 'Start the session to refresh this' });
      expect(refresh.textContent).toBe('');
      expect(refresh.querySelector('svg')).not.toBeNull();
      rerender(frame({ state: 'dormant' }));
      expect(screen.queryByText('the body')).toBeNull();
      expect(screen.getByRole('button', { name: 'Start the session to read this' })).toBeTruthy();
    });

    it('a cached answer’s age advances while the frame stays open, with nothing else changing (scale review D scalpel-2#2)', () => {
      vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
      try {
        setRecord();
        render(frame({ state: 'dormant', readAt: Date.now() }));
        expect(screen.getByText(REL.now)).toBeTruthy();
        act(() => vi.advanceTimersByTime(5 * 60_000));
        expect(screen.getByText(REL.ago(5, 'minute'))).toBeTruthy();
      } finally {
        vi.useRealTimers();
      }
    });

    // the word cut (P523): the quiet spinner in the pressed button's place, named by the start's words
    it('starting: the quiet spinner above whatever body there is, and no button', async () => {
      setRecord();
      const { rerender } = render(frame({ state: 'starting', readAt: Date.now() }));
      expect(await screen.findByRole('progressbar', { name: 'Starting…' })).toBeTruthy();
      expect(screen.queryByText('Starting…')).toBeNull();
      expect(screen.getByText('the body')).toBeTruthy();
      expect(screen.queryByRole('button', { name: /Start the session/ })).toBeNull();
      rerender(frame({ state: 'starting' }));
      expect(screen.queryByText('the body')).toBeNull();
    });

    // The M4 picture review: the line keeps the pressed button's height while the start runs, so what is below does not
    // move; its box stands from the press, through the spinner's quiet half second (layout itself is the e2e's,
    // sessions-available.spec.ts). The glyph's square for Refresh, one line of the line's text for Load now.
    it('starting: the wait holds the pressed button’s box from the first moment', () => {
      setRecord();
      const { rerender } = render(frame({ state: 'dormant', readAt: Date.now() }));
      const glyphBox = screen.getByRole('button', { name: 'Start the session to refresh this' }).className.split(' ').find((name) => name.startsWith('size-'));
      rerender(frame({ state: 'starting', readAt: Date.now() }));
      const wait = document.querySelector<HTMLElement>('[data-dormant-gesture] [data-gesture-wait]')!;
      expect(screen.queryByRole('progressbar')).toBeNull(); // the spinner's quiet
      expect(wait.classList.contains(glyphBox!)).toBe(true);
      rerender(frame({ state: 'starting' }));
      expect(document.querySelector('[data-dormant-gesture] [data-gesture-wait]')!.classList.contains('h-[1lh]')).toBe(true);
    });

    it('unavailable: a terminal holding it offers the holder’s actions in place of Load now; an archive offers nothing; a refusal offers Load now again', () => {
      setRecord({ holder: { kind: 'terminal', pid: 4711 } }, 'foreign_held');
      const { rerender } = render(frame({ state: 'unavailable', error: 'Held by terminal · 4711', readAt: Date.now() }));
      expect(screen.getByText('Held by terminal · 4711')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Take over here' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Fork a copy' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: /Start the session/ })).toBeNull();
      expect(screen.getByText('the body')).toBeTruthy(); // its facts, read-only
      act(() => setRecord({ archived: true }, 'archived'));
      rerender(frame({ state: 'unavailable', error: 'Archived · unarchive it to continue' }));
      expect(screen.queryByRole('button', { name: /Start the session|Take over/ })).toBeNull();
      act(() => setRecord());
      rerender(frame({ state: 'unavailable', error: 'Directory not found: /gone' }));
      expect(screen.getByText('Directory not found: /gone')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Start the session to read this' })).toBeTruthy();
    });
  });
});

// P2-B (X19; the execution document §5.2): the library size, its head slots and the Escape rule.
describe('WidgetFrame: the library size', () => {
  function Search() {
    const [value, setValue] = useState('');
    // as the library's search field does: Escape in it clears a non-empty value and marks the event handled
    return (
      <input
        aria-label="Search plugins"
        data-widget-search
        data-escape-clears
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || value === '') return;
          event.preventDefault();
          setValue('');
        }}
      />
    );
  }
  function Menu() {
    return (
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger>Show</DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content>
            <DropdownMenu.Item>All plugins</DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    );
  }
  const library = (close: () => void) =>
    render(
      <WidgetFrame appSessionId={ID} title="Plugins" command="plugins" state="ready" error={null} close={close} size="library" heading={<span>the switch</span>} toolbar={<><Search /><Menu /></>}>
        <button type="button">a row</button>
      </WidgetFrame>,
    );

  it('draws the title once, the heading after it and the toolbar before the close button', () => {
    library(() => {});
    const frame = document.querySelector<HTMLElement>('[data-widget="plugins"]')!;
    expect(frame.querySelectorAll('h3')).toHaveLength(1);
    const head = frame.querySelector('header')!;
    const order = ['Plugins', 'the switch', 'Search plugins', 'Show', 'Close Plugins'].map((text) => [...head.querySelectorAll('*')].findIndex((el) => el.textContent === text || el.getAttribute('aria-label') === text));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(frame.getAttribute('data-widget-size')).toBe('library');
    // the library body takes the remaining height and does not scroll itself: the list pane inside it does
    expect(frame.querySelector('[data-widget-body]')!.className).not.toContain('overflow-y-auto');
  });

  it('Escape in a non-empty search clears it and keeps the widget; then Escape closes and hands the keyboard back', () => {
    const close = vi.fn();
    const focusEditor = vi.fn();
    const off = registerFocusTarget(ID, { focusEditor, focusFrame: () => {}, insertText: () => {} });
    library(close);
    const field = screen.getByRole('textbox', { name: 'Search plugins' });
    fireEvent.change(field, { target: { value: 'review' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(field).toHaveProperty('value', '');
    expect(close).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(close).toHaveBeenCalledTimes(1);
    expect(focusEditor).toHaveBeenCalledTimes(1);
    off();
  });

  it('Escape from a menu portalled out of the frame closes only the menu', () => {
    const close = vi.fn();
    library(close);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Show' }), { key: 'Enter' });
    const item = screen.getByRole('menuitem', { name: 'All plugins' });
    expect(document.querySelector('[data-widget="plugins"]')!.contains(item)).toBe(false);
    fireEvent.keyDown(item, { key: 'Escape' });
    expect(screen.queryByRole('menuitem', { name: 'All plugins' })).toBeNull();
    expect(close).not.toHaveBeenCalled();
  });

  it('/ focuses the search field, but not while a text field has the keyboard', () => {
    library(() => {});
    const field = screen.getByRole('textbox', { name: 'Search plugins' });
    const row = screen.getByRole('button', { name: 'a row' });
    row.focus();
    fireEvent.keyDown(row, { key: '/' });
    expect(document.activeElement).toBe(field);
    row.focus();
    fireEvent.keyDown(row, { key: '/', metaKey: true });
    expect(document.activeElement).toBe(row);
    field.focus();
    const typed = fireEvent.keyDown(field, { key: '/' });
    expect(typed).toBe(true); // not prevented: the slash is typed into the field
  });

  it('keeps the utility size’s scrolling body by default', () => {
    render(
      <WidgetFrame appSessionId={ID} title="Hooks" command="hooks" state="ready" error={null} close={() => {}}>
        <p>the body</p>
      </WidgetFrame>,
    );
    const frame = document.querySelector<HTMLElement>('[data-widget="hooks"]')!;
    expect(frame.getAttribute('data-widget-size')).toBe('utility');
    expect(frame.querySelector('[data-widget-body]')!.className).toContain('max-h-[60vh]');
  });
});
