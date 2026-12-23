// A mod's drawing at a command's row (the mod client repair, U4), in the palette that draws the rows.
import { PluginKey } from '@tiptap/pm/state';
import type { Editor } from '@tiptap/core';
import { act, cleanup, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { status } from '../../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { at, TEST_MACHINE } from '../../../../../test/support/machine';
import { resetSurfaceRegistry, type SiteAnswer } from '../../engine-surface';
import { EMPTY_CATALOG } from '../../stores/catalog';
import { useSessions } from '../../stores/sessions';
import { commandDrawing } from './CommandLabel';
import type { PopupHandle } from './popup';
import { resetChosen } from './rank';
import { SlashPalette } from './SlashPalette';

const BARE = 'app-rows' as AppSessionId;
const ID = at(BARE);
const drawn = (tree: unknown, drawnBy = ['tea']) => ({ tree, props: {}, rewritten: false, hooked: true, drawnBy });
const NONE = { tree: { type: 'engine', ref: 0 }, props: {}, rewritten: false, hooked: false };
const command = (name: string) => ({ name, description: '', argumentHint: null, builtin: false });

let fake: FakeClient;
beforeEach(() => {
  Object.defineProperty(window, 'maws', { configurable: true, get: () => fake?.client }); // what the sites' own client reads
  resetSurfaceRegistry();
  resetChosen();
  useSessions.setState({ engine: new Map() });
});
afterEach(cleanup);

function open(answer: (name: string) => unknown) {
  fake = fakeClient({ 'session.ui.renderSite': ({ instanceId }: { instanceId: string }) => answer(instanceId.slice('site:command-row:'.length)) });
  act(() => useSessions.getState().applyStatus({ appSessionId: ID, status: { ...status(BARE), appSessionId: ID, uiSurface: { clientId: 'maws-main' } } }, TEST_MACHINE));
  const ref = createRef<PopupHandle>();
  const palette = (query: string) => (
    <SlashPalette ref={ref} query={query} range={{ from: 1, to: 1 }} editor={{ state: {} } as unknown as Editor} command={() => {}} pluginKey={new PluginKey('rows')}
      ctx={{ appSessionId: ID, cwd: '', additionalDirectories: [], catalog: { ...EMPTY_CATALOG, launchId: 'L', revision: 1, commands: ['brew', 'boil', 'pour'].map(command) }, widgets: new Set(), openWidget: () => {} }} />
  );
  const view = render(palette(''));
  return {
    type: (query: string) => view.rerender(palette(query)),
    key: (key: string) => act(() => void ref.current!.onKeyDown(new KeyboardEvent('keydown', { key }))),
    row: (name: string) => screen.getAllByRole('option').find((row) => row.textContent!.includes(`/${name}`))!,
    active: () => screen.getAllByRole('option').find((row) => row.getAttribute('aria-selected') === 'true')!.textContent,
    asked: () => fake.invoked('session.ui.renderSite').map((input) => (input as { instanceId: string }).instanceId.slice('site:command-row:'.length)),
  };
}
const settle = () => act(async () => {});

describe('a mod’s drawing at a command’s row', () => {
  it('joins the rows already shown, before the plain name and with whose it is, and leaves the highlight where it was', async () => {
    const menu = open((name) => (name === 'brew' ? drawn({ type: 'Box', props: { borderStyle: 'round' }, children: [{ type: 'Text', props: { color: 'success', size: 'title' }, children: ['hot\nwater'] }] }) : drawn({ type: 'engine', ref: 0 })));
    expect(menu.row('brew').textContent).toBe('/brew');
    menu.key('ArrowDown');
    const active = menu.active();
    await settle();
    expect(menu.row('brew').textContent).toBe('hot water/brewtea');
    expect(menu.row('brew').querySelector('[data-command-drawing]')!.getAttribute('aria-hidden')).toBe('true');
    expect(menu.row('pour').textContent).toBe('/pour');
    expect(menu.active()!.includes(active!)).toBe(true);
  });

  it('is asked of no command where no mod draws them, and of each once as the list is narrowed and widened', async () => {
    const plain = open(() => NONE);
    await settle();
    expect(plain.asked()).toEqual(['']);
    cleanup();
    resetSurfaceRegistry();
    const menu = open((name) => drawn({ type: 'Text', props: {}, children: [`<${name}>`] }));
    await settle();
    menu.type('water'); // the drawing's words match nothing
    await settle();
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    menu.type('br');
    await settle();
    menu.type('');
    await settle();
    expect(menu.asked().sort()).toEqual(['', 'boil', 'brew', 'pour']);
  });

  it('that spells the name stands for it, unless it is dressed to pass for something else', () => {
    const answer = (props: object, words: string): SiteAnswer => ({ ...drawn({ type: 'Text', props, children: [words] }) }) as SiteAnswer;
    expect(commandDrawing(answer({ color: 'success' }, '/brew'), 'brew')?.asName).toBe(true);
    expect(commandDrawing(answer({ inverse: true }, '/brew'), 'brew')?.asName).toBe(false);
    expect(commandDrawing(answer({}, '/pour'), 'brew')?.asName).toBe(false);
    expect(commandDrawing(answer({}, '  '), 'brew')).toBeNull();
  });
});
