import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionId, KeymapOverrides } from '@shared/keymap/actions';
import { useLayout } from '../stores/layout';
import { resetShellStores } from '../test-support/shell-stores';
import { connectKeys, keymapBinds } from './dispatcher';
import { useKeyChord } from './useKeyChord';
import { SettingsDialog } from '../destination/SettingsDialog';
import { currentSet } from '../stores/layout-model';

// The shell's own `useKeyChord`, bound the way C7's docked card and Overview cards will bind it: to the element that
// holds focus. No C7 code: each binding here is a focusable element with a spy.
function Bound({ id, label, spy, as = 'div', children }: { id: ActionId; label: string; spy: (arg: number | null) => void; as?: 'div' | 'section' | 'article'; children?: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useKeyChord(id, spy, { within: ref });
  const Tag = as;
  return (
    <Tag ref={ref as never} tabIndex={0} aria-label={label}>
      {children}
    </Tag>
  );
}

const spies = {
  dock0: vi.fn(),
  dock1: vi.fn(),
  cardA: vi.fn(),
  cardB: vi.fn(),
  pane0: vi.fn(),
};

// Pane 0 holds a docked request and two Overview cards; pane 1 a docked request; the sidebar a search.
function World() {
  return (
    <>
      <aside>
        <input type="search" aria-label="Search" />
      </aside>
      <Bound id="request.accept" label="pane 0" spy={spies.pane0} as="section">
        <Bound id="request.accept" label="dock 0" spy={spies.dock0} />
        <Bound id="request.accept" label="card A" spy={spies.cardA} as="article" />
        <Bound id="request.accept" label="card B" spy={spies.cardB} as="article">
          <button type="button">Open session</button>
        </Bound>
      </Bound>
      <section aria-label="pane 1">
        <Bound id="request.accept" label="dock 1" spy={spies.dock1} />
      </section>
    </>
  );
}

const fired = () => Object.entries(spies).flatMap(([name, spy]) => (spy.mock.calls.length > 0 ? [`${name}×${spy.mock.calls.length}`] : []));
let disconnect: () => void;

beforeEach(() => {
  resetShellStores();
  Object.values(spies).forEach((spy) => spy.mockClear());
  disconnect = connectKeys();
  render(<World />);
});
afterEach(() => {
  disconnect();
  cleanup();
});

async function enterOn(label: string) {
  const user = userEvent.setup();
  act(() => (screen.queryByLabelText(label) ?? screen.getByRole('button', { name: label })).focus());
  await user.keyboard('{Enter}');
}

describe('key dispatch follows DOM focus', () => {
  it('Enter on card B fires card B’s handler only: the innermost owner, not the pane’s, not card A’s', async () => {
    await enterOn('card B');
    expect(fired()).toEqual(['cardB×1']);
  });

  it('Enter on pane 1’s docked element fires pane 1’s only, even while the remembered focused pane is 0', async () => {
    act(() => useLayout.getState().focusPane(0));
    expect(currentSet(useLayout.getState().main).focusedPane).toBe(0);
    await enterOn('dock 1');
    expect(fired()).toEqual(['dock1×1']);
  });

  it('Enter from a button inside a card fires nothing', async () => {
    await enterOn('Open session');
    expect(fired()).toEqual([]);
  });

  // W5: every sidebar row has a hover card; one open under the pointer takes no key from the pane.
  it('Enter on a card while a sidebar row’s hover card is open still answers', async () => {
    const card = document.createElement('div');
    card.setAttribute('role', 'dialog');
    card.dataset.state = 'open';
    card.dataset.hoverCard = '';
    document.body.append(card);
    try {
      await enterOn('card A');
      expect(fired()).toEqual(['cardA×1']);
    } finally {
      card.remove();
    }
  });

  // UX wave U7b (Interfaces §H, row 9): what belongs to what is behind the Settings dialog does not act while it is open.
  it('with the Settings dialog open, Esc does not decline a docked request', () => {
    const decline = vi.fn();
    render(<Bound id="request.decline" label="docked request" spy={decline} />);
    const dock = screen.getByLabelText('docked request');
    act(() => dock.focus());
    fireEvent.keyDown(dock, { key: 'Escape', code: 'Escape' });
    expect(decline).toHaveBeenCalledTimes(1); // without the dialog, the docked request declines
    render(<SettingsDialog />);
    act(() => useLayout.getState().openSettings());
    fireEvent.keyDown(dock, { key: 'Escape', code: 'Escape' });
    expect(decline).toHaveBeenCalledTimes(1);
  });

  // Debt wave 5 (C7's keyboard e2e cases): a chord is bound in the commit that mounts its element, so a key pressed as
  // soon as the element can be seen (here, from a later sibling's layout effect, before any passive effect of that
  // commit has run) reaches it; under load the page can paint well before its passive effects run.
  it('a key pressed in the commit that mounts the bound element reaches it', () => {
    const late = vi.fn();
    function PressAtMount() {
      useLayoutEffect(() => {
        const card = screen.getByLabelText('late card');
        card.focus();
        card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
      }, []);
      return null;
    }
    render(
      <>
        <Bound id="request.accept" label="late card" spy={late} />
        <PressAtMount />
      </>,
    );
    expect(late).toHaveBeenCalledTimes(1);
  });
});

// P4-B2 (D14): the deck and design editors' F6 steps aside for a key the owner's keymap binds, whichever sink
describe('keymapBinds', () => {
  const press = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init);
  it('answers the effective keymap: region F6, an override of either sink and the menu’s numbered tab items', () => {
    expect(keymapBinds(press({ key: 'F6' }), {})).toBe(true); // editors yield to shell region navigation
    expect(keymapBinds(press({ key: 'F6' }), { 'region.focusNext': null })).toBe(false);
    expect(keymapBinds(press({ key: 'F7' }), { 'palette.open': 'F7' })).toBe(true); // a menu accelerator
    expect(keymapBinds(press({ key: 'F7', shiftKey: true }), { 'tab.next': 'Shift+F7' })).toBe(true); // a renderer chord
    expect(keymapBinds(press({ key: 'F7', shiftKey: true }), { 'palette.open': 'F7' })).toBe(false);
    expect(keymapBinds(press({ key: '7', code: 'Digit7', metaKey: true }), {})).toBe(true); // Select Tab 7
    expect(keymapBinds(press({ key: 'n', code: 'KeyN', metaKey: true }), { 'session.new': null })).toBe(false); // unbound
  });
});

it('does not let a persisted bare app-wide shortcut swallow text or stop work', async () => {
  disconnect();
  disconnect = connectKeys(window, () => ({ 'composer.stop': 'S' }));
  const stop = vi.fn();
  render(<Bound id="composer.stop" label="busy session" spy={stop} />);
  const input = screen.getByRole('searchbox', { name: 'Search' });
  const user = userEvent.setup();
  await user.type(input, 'sessions');
  expect(stop).not.toHaveBeenCalled();
  expect((input as HTMLInputElement).value).toBe('sessions');
});

// E9 start: a hold action runs on the accepted keydown and is released when any part of its chord is let go, or when the
// window loses the keyboard; the physical key stays swallowed until its own keyup (E9 execution document, Design §5).
describe('dispatcher holds and releases a hold action', () => {
  let keymap: KeymapOverrides;
  const run = vi.fn();
  const release = vi.fn();
  function Hold() {
    useKeyChord('composer.dictate', run, { onRelease: release });
    return null;
  }
  const down = (init: KeyboardEventInit) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    document.body.dispatchEvent(event);
    return event;
  };
  const up = (init: KeyboardEventInit) => void document.body.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, cancelable: true, ...init }));
  const altSpace = { code: 'Space', key: ' ', altKey: true };
  const hideDocument = () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
    } finally {
      delete (document as { visibilityState?: unknown }).visibilityState;
    }
  };

  beforeEach(() => {
    cleanup();
    run.mockClear();
    release.mockClear();
    keymap = { 'composer.dictate': 'Alt+Space' }; // unbound by default (the owner's ruling, 2026-10-06); bound as Settings › Keyboard would
    disconnect();
    disconnect = connectKeys(window, () => keymap);
    render(<Hold />);
  });

  it('runs once for a down and its repeats, and releases on the key’s keyup', () => {
    expect(down(altSpace).defaultPrevented).toBe(true);
    expect(down({ ...altSpace, repeat: true }).defaultPrevented).toBe(true);
    expect(down({ ...altSpace, repeat: true }).defaultPrevented).toBe(true);
    expect(run).toHaveBeenCalledOnce();
    expect(release).not.toHaveBeenCalled();
    up(altSpace);
    expect(release.mock.calls).toEqual([['keyup']]);
  });

  it('releases on Alt’s keyup, keeps swallowing Space repeats until Space’s own keyup, then lets Space through', () => {
    down(altSpace);
    up({ code: 'AltLeft', key: 'Alt' });
    expect(release.mock.calls).toEqual([['keyup']]);
    expect(down({ code: 'Space', key: ' ', repeat: true }).defaultPrevented).toBe(true);
    expect(down({ code: 'Space', key: ' ', repeat: true }).defaultPrevented).toBe(true);
    up({ code: 'Space', key: ' ' });
    expect(release).toHaveBeenCalledOnce(); // once, however many parts of the chord are let go
    expect(down({ code: 'Space', key: ' ' }).defaultPrevented).toBe(false);
    expect(run).toHaveBeenCalledOnce();
  });

  it('a fresh press of the latched key after a ⌘ hold whose letter keyup never came is not swallowed', () => {
    keymap = { 'composer.dictate': 'Cmd+D' };
    down({ code: 'KeyD', key: 'd', metaKey: true });
    up({ code: 'MetaLeft', key: 'Meta' }); // releases; Chromium sent no D keyup
    expect(down({ code: 'KeyD', key: 'd', repeat: true }).defaultPrevented).toBe(true); // the old hold's repeat
    expect(down({ code: 'KeyD', key: 'd' }).defaultPrevented).toBe(false); // the next typed D
    expect(down({ code: 'KeyD', key: 'd', metaKey: true }).defaultPrevented).toBe(true); // a second hold starts
    expect(run).toHaveBeenCalledTimes(2);
    expect(release.mock.calls).toEqual([['keyup']]);
    up({ code: 'MetaLeft', key: 'Meta' });
    expect(release.mock.calls).toEqual([['keyup'], ['keyup']]);
  });

  it('releases with lost on blur and on a hidden document, and clears the latch', () => {
    down(altSpace);
    window.dispatchEvent(new Event('blur'));
    expect(release.mock.calls).toEqual([['lost']]);
    expect(down({ code: 'Space', key: ' ' }).defaultPrevented).toBe(false); // no longer swallowed

    release.mockClear();
    down(altSpace);
    hideDocument();
    expect(release.mock.calls).toEqual([['lost']]);
    expect(down({ code: 'Space', key: ' ' }).defaultPrevented).toBe(false);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('useKeyChord’s cleanup releases a latched binding with lost', () => {
    down(altSpace);
    cleanup();
    expect(release.mock.calls).toEqual([['lost']]);
    expect(down({ code: 'Space', key: ' ' }).defaultPrevented).toBe(false);
  });
});
// E9 end

// UX wave U1b (the U1b document, Interfaces §F; an insertion in U6's dispatcher, its §I): a binding may say at the press
// whether the key is its own (`claims`), whatever element holds the focus. Asked once the chord matched and the refusals
// that hold for every binding passed; true takes the key past the row's own refusal of a text field, a key sink or a
// button, and past `within`; false passes the binding over as if it were not bound, so the row's other bindings by
// containment and the next rows of the table see the key. Of two that claim, the later registration; `fresh` after.
describe('a binding that claims the press', () => {
  const claimed = vi.fn();
  const contained = vi.fn();
  const queued = vi.fn();
  let claim: (event: KeyboardEvent) => boolean = () => true;
  const asked = vi.fn((event: KeyboardEvent) => claim(event));
  function Claiming() {
    useKeyChord('request.allowOnce', claimed, { claims: asked });
    return null;
  }
  function Page({ children }: { children?: ReactNode }) {
    const row = useRef<HTMLDivElement>(null);
    const sink = useRef<HTMLDivElement>(null);
    useKeyChord('request.allowOnce', contained, { within: row });
    useKeyChord('composer.queue', queued, { within: sink });
    return (
      <section data-pane={0}>
        <div ref={row} tabIndex={-1} aria-label="other row" />
        <div ref={sink} data-key-sink="composer">
          <textarea aria-label="composer box" />
        </div>
        <input type="search" aria-label="a text field" />
        {children}
      </section>
    );
  }
  const cmdEnter = (target: HTMLElement, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', metaKey: true, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
  };
  const focused = (label: string) => {
    const element = screen.getByLabelText(label);
    act(() => element.focus());
    return element;
  };

  beforeEach(() => {
    cleanup();
    claim = () => true;
    for (const spy of [claimed, contained, queued, asked]) spy.mockClear();
  });

  it('false: prevents nothing, and the row’s binding by containment, then the next row of the table, see the key', () => {
    claim = () => false;
    render(
      <Page>
        <Claiming />
      </Page>,
    );
    focused('other row');
    expect(cmdEnter(screen.getByLabelText('other row')).defaultPrevented).toBe(true);
    expect(contained).toHaveBeenCalledOnce(); // request.allowOnce's other binding, by containment as before
    const box = focused('composer box');
    expect(cmdEnter(box).defaultPrevented).toBe(true);
    expect(queued).toHaveBeenCalledOnce(); // the next row of the table, composer.queue
    const field = focused('a text field');
    expect(cmdEnter(field).defaultPrevented).toBe(false); // nobody's: left untouched
    expect(claimed).not.toHaveBeenCalled();
    expect(asked).toHaveBeenCalledTimes(3); // asked at each press
  });

  it('is not asked while an input method composes, a menu is open or the chord capture records', () => {
    render(
      <Page>
        <Claiming />
        <kbd data-chord-capture tabIndex={0} aria-label="recording" />
      </Page>,
    );
    const field = focused('a text field');
    cmdEnter(field, { isComposing: true });
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.dataset.state = 'open';
    document.body.append(menu);
    try {
      cmdEnter(field);
    } finally {
      menu.remove();
    }
    cmdEnter(focused('recording'));
    expect(asked).not.toHaveBeenCalled();
    expect(claimed).not.toHaveBeenCalled();
  });
});
