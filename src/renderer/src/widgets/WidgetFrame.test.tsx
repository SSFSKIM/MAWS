import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DropdownMenu } from 'radix-ui';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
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

// P2-B (X19; the execution document §5.2): the library size's Escape rule and `/`.
describe('WidgetFrame: the library size', () => {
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
      <WidgetFrame appSessionId={ID} title="Plugins" command="plugins" state="ready" error={null} close={close} size="library" heading={<span>the switch</span>} toolbar={<><input aria-label="Search plugins" data-widget-search /><Menu /></>}>
        <button type="button">a row</button>
      </WidgetFrame>,
    );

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
});
