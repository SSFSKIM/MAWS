// The window in a mod's look: what is set, in which commit, what keeps MAWS's colours, and how a look is taken back.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createPortal } from 'react-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { PAPER, PAPER_DARK_ONLY, SKY, UNREADABLE } from '../../../../test/support/mod-look';
import { useLayout } from '../stores/layout';
import { useNotices } from '../stores/notices';
import { useSettings } from '../stores/settings';
import { resetShellStores } from '../test-support/shell-stores';
import { OwnPart, useOwnLook } from '../ui/own-look';
import { createLookChoices, useLookChoices } from './choices';
import { LookBackdrop } from './LookBackdrop';
import { LookHost } from './LookHost';
import { LookLine } from './LookLine';
import { useLooks, type Look } from './looks';
import { ownTokens } from './own';
import { rgbToHex } from '@artifacts/design-system/color';
import { useLook as useSurfaceColours } from '../engine-surface/color';
import { ownPaletteDirective } from '../transcript/view/markdown/plugins';

const A = 'app-a' as AppSessionId;
const B = 'app-b' as AppSessionId;
const root = document.documentElement;
const paper: Look = { mod: 'paper', mode: null, colors: PAPER, ground: { gradient: SKY } };
let fake: FakeClient;

beforeAll(() => {
  const sheet = document.createElement('style');
  sheet.textContent = readFileSync(join(__dirname, '../styles/tokens.css'), 'utf8');
  document.head.append(sheet);
});
beforeEach(() => {
  resetShellStores();
  fake = fakeClient({ 'layout.ground': {}, 'layout.get': { value: null }, 'layout.set': {} });
  window.maws = fake.client as unknown as PreloadBridge;
  useSettings.setState({ state: { settings: SETTINGS_DEFAULTS_V21, resolvedTheme: 'light' } as never });
  useLookChoices.setState({ known: true, off: new Set() });
  useLayout.getState().openSession(A);
});
afterEach(() => {
  act(() => useLooks.setState({ looks: new Map() }));
  cleanup();
  root.removeAttribute('style');
  delete (window as { maws?: PreloadBridge }).maws;
  useNotices.setState({ notices: [] });
});

const wearing = (...looks: [AppSessionId, Look][]) => act(() => useLooks.setState({ looks: new Map(looks) }));
const page = () => (
  <>
    <LookHost />
    <LookBackdrop appSessionId={A} />
    <LookLine appSessionId={A} />
    <LookLine appSessionId={B} />
  </>
);
const grounds = () => fake.invoked('layout.ground').map((input) => (input as { color: string | null }).color);

describe('the window in a look', () => {
  it('takes the look’s colours, tells the window its page, and gives everything back', () => {
    render(page());
    const own = ownTokens('light').bg;
    expect(root.style.getPropertyValue('--bg')).toBe('');
    wearing([A, paper]);
    expect(root.style.getPropertyValue('--bg')).toBe(PAPER.inputs.light['gray-10']);
    expect(root.hasAttribute('data-look')).toBe(true);
    expect(grounds().at(-1)).toBe(PAPER.inputs.light['gray-10']);
    act(() => useSettings.setState((s) => ({ state: { ...s.state!, resolvedTheme: 'dark' } })));
    expect(root.style.getPropertyValue('--bg')).toBe(PAPER.inputs.dark['gray-850']);
    act(() => useSettings.setState((s) => ({ state: { ...s.state!, resolvedTheme: 'light' } })));
    wearing();
    expect(root.style.length).toBe(0);
    expect(root.hasAttribute('data-look')).toBe(false);
    expect(getComputedStyle(root).getPropertyValue('--bg').trim()).toBe(own);
    expect(grounds().at(-1)).toBeNull();
  });

  it('takes the mode a look is made for, and says so to what follows the theme', async () => {
    render(page());
    const heard = vi.fn();
    const observer = new MutationObserver(heard);
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    wearing([A, { mod: 'night', mode: null, colors: PAPER_DARK_ONLY }]);
    expect(root.dataset.theme).toBe('dark');
    await act(async () => {});
    expect(heard).toHaveBeenCalledTimes(1);
    observer.disconnect();
    wearing();
    expect(root.dataset.theme).toBe('light');
  });

  it('changes with the session in front, in one commit, and is MAWS’s own under a page', () => {
    render(page());
    wearing([A, paper], [B, { mod: 'night', mode: 'dark', colors: PAPER }]);
    const seen: string[] = [];
    const off = useLayout.subscribe(() => queueMicrotask(() => seen.push(root.dataset.theme!)));
    act(() => useLayout.getState().openSession(B));
    expect(root.dataset.theme).toBe('dark');
    expect(root.style.getPropertyValue('--bg')).toBe(PAPER.inputs.dark['gray-850']);
    expect(document.querySelector('[data-look-backdrop]')).toBeNull();
    expect(screen.getByText('Look by night')).toBeTruthy();
    expect(screen.queryByText('Look by paper')).toBeNull();
    off();
    act(() => useLayout.getState().openDestination({ kind: 'library' }));
    expect(root.style.length).toBe(0);
    expect(root.dataset.theme).toBe('light');
  });

  it('waits until the person’s choices are known, so a look turned off never shows', () => {
    useLookChoices.setState({ known: false });
    render(page());
    wearing([A, paper]);
    expect(root.style.length).toBe(0);
    act(() => useLookChoices.setState({ known: true, off: new Set(['paper']) }));
    expect(root.style.length).toBe(0);
    expect(screen.queryByText('Look by paper')).toBeNull();
  });

  it('is not drawn at all where nobody could read it, and says why', () => {
    render(page());
    wearing([A, { ...paper, colors: UNREADABLE, style: { Text: { fontSize: 20 } } }]);
    expect(root.style.length).toBe(0);
    expect(document.querySelector('[data-look-backdrop], [data-look-style]')).toBeNull();
    expect(screen.getByRole('status').textContent).toMatch(/^The look by paper is not used: Its text would be too hard to read/);
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    expect(screen.queryByRole('status')).toBeNull();
  });
});

it('a mod’s drawing that mounts with a look keeps its inks readable on that look’s page', async () => {
  const seen: string[] = [];
  function Drawing() {
    const look = useSurfaceColours();
    const bg = look.token('bg');
    seen.push(bg === null ? '' : rgbToHex(bg));
    return null;
  }
  function Front() {
    return useLooks((s) => s.looks.has(A)) ? <Drawing /> : null;
  }
  render(<>{page()}<Front /></>);
  await act(async () => useLooks.setState({ looks: new Map([[A, paper]]) }));
  expect(seen.at(-1)).toBe(PAPER.inputs.light['gray-10']);
});

describe('what keeps MAWS’s own colours', () => {
  function Menu() {
    return createPortal(<div data-testid="menu" {...useOwnLook()} />, document.body);
  }
  it.each(['light', 'dark'] as const)('has every one of them under a look, in %s, with what opens from it', (mode) => {
    act(() => useSettings.setState((s) => ({ state: { ...s.state!, resolvedTheme: mode } })));
    render(
      <>
        {page()}
        <OwnPart data-testid="card">
          <Menu />
        </OwnPart>
      </>,
    );
    wearing([A, paper]);
    const own = ownTokens(mode);
    for (const element of [screen.getByTestId('card'), screen.getByTestId('menu')]) {
      const style = getComputedStyle(element);
      for (const [token, value] of Object.entries(own)) expect(style.getPropertyValue(`--${token}`).trim(), token).toBe(value);
    }
  });
});

it('a plan’s diagram is drawn in MAWS’s own colours under a look, and as ever without one', () => {
  render(page());
  expect(ownPaletteDirective()).toBe('');
  wearing([A, paper]);
  const [, init] = /^\n%%\{init: (.*)\}%%$/.exec(ownPaletteDirective())!;
  expect((JSON.parse(init!) as { themeVariables: Record<string, string> }).themeVariables).toMatchObject({ background: ownTokens('light').bg, textColor: ownTokens('light').fg });
});

describe('Undo', () => {
  it('takes the look back in every session, for good, and offers it again', async () => {
    vi.useFakeTimers();
    render(page());
    wearing([A, paper], [B, paper]);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(root.style.length).toBe(0);
    act(() => useLayout.getState().openSession(B));
    expect(root.style.length).toBe(0);
    const [notice] = useNotices.getState().notices;
    expect(notice!.text).toContain('Settings › Appearance');
    act(() => notice!.actions[0]!.run());
    expect(root.style.getPropertyValue('--bg')).not.toBe('');
    vi.useRealTimers();
  });

  it('is kept: written once the read answered, over what was stored', async () => {
    const store = fakeClient({ 'layout.set': {} });
    const choices = createLookChoices(store.client, { writeDelayMs: 0 });
    choices.getState().setOff('paper', true);
    expect(choices.getState().known).toBe(false);
    await store.reply('layout.get', { value: { version: 1, off: ['night'], sound: { on: true, ambience: false, volume: 'low' } } });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(store.invoked('layout.set')).toEqual([{ key: 'mods.looks', value: { version: 1, off: ['night', 'paper'], sound: { on: true, ambience: false, volume: 'low' } } }]);
  });
});

describe('the scene behind the conversation', () => {
  const source = '<svg viewBox="0 0 10 10"><rect width="4" height="4"><animate attributeName="x" to="6"/></rect></svg>';
  const moving: Look = { mod: 'sky', mode: null, scene: { tree: { type: 'Svg', props: { source, alt: 'Sky' }, children: [] }, glass: {} } };
  const picture = () => decodeURIComponent(document.querySelector<HTMLImageElement>('[data-look-backdrop] img')!.src);
  it('takes no pointer, no key and no name, and moves', () => {
    render(page());
    wearing([A, moving]);
    const layer = document.querySelector<HTMLElement>('[data-look-backdrop]')!;
    expect(layer.getAttribute('aria-hidden')).toBe('true');
    expect(layer.hasAttribute('inert')).toBe(true);
    expect(picture()).toContain('<animate');
  });
  it('holds still for a person who asked for less motion', () => {
    const media = vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ matches: query.includes('reduce'), addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
    render(page());
    wearing([A, moving]);
    expect(picture()).not.toContain('<animate');
    media.mockRestore();
  });
  it('is not there while the window is hidden', () => {
    render(page());
    wearing([A, moving]);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(document.querySelector('[data-look-backdrop]')).toBeNull();
    hidden.mockRestore();
  });
});
