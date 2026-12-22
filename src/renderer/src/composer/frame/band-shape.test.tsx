// How the band lays out a mod's row (band-shape.ts): words left and Buttons at the right edge, and which rows it leaves.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { status } from '../../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { at, TEST_MACHINE } from '../../../../../test/support/machine';
import { resetSurfaceRegistry, type SurfaceNode } from '../../engine-surface';
import { textOf, type StyleProps } from '../../engine-surface/tree';
import { useSessions } from '../../stores/sessions';
import { useHiddenRows } from './band-rows';
import { shapedBand, shapedRow } from './band-shape';
import { PluginBand } from './PluginSites';

type Kids = SurfaceNode[];
const box = (props: StyleProps, ...children: Kids): SurfaceNode => ({ type: 'Box', props, children });
const words = (text: string): SurfaceNode => ({ type: 'Text', props: {}, children: [text] });
const button = (label: string, props: { role?: 'dismiss' } = {}, plugin = 'p'): SurfaceNode => ({ type: 'Button', props: { key: label, label, ...props }, press: { plugin, handle: 1 } });
const field: SurfaceNode = { type: 'Input', props: { key: 'reply' }, press: { plugin: 'p', handle: 2 } };

// A laid out row's words, its controls and, at the far end, its dismiss
const kids = (node: SurfaceNode | undefined): Kids => (node !== undefined && typeof node !== 'string' && 'children' in node ? node.children! : []);
const parts = (node: SurfaceNode): string[] => {
  const [flow, ...dismiss] = kids(node);
  return [...kids(flow), ...dismiss].map((child) => textOf(child).trim().replace(/\s+/g, ' '));
};

describe('a row of the band', () => {
  it('puts the Buttons that end it apart from the words before them', () => {
    expect(parts(shapedRow(box({ gap: 'sm' }, words('BAND'), words('cols 84'), button('Press'))))).toEqual(['BAND cols 84', 'Press']);
    expect(parts(shapedRow(box({}, 'Ready ', box({ marginLeft: 1 }, button('Go')), ' ', button('Stop'))))).toEqual(['Ready', 'Go Stop']);
    // the only thing in a Box of margins
    expect(parts(shapedRow(box({ marginTop: 1 }, box({}, words('BAND'), button('Press')))))).toEqual(['BAND', 'Press']);
  });

  it('does so for a column whose last line is Buttons, with the words that follow them', () => {
    const column = (...children: Kids) => box({ flexDirection: 'column' }, ...children);
    expect(parts(shapedRow(column(words('Title'), words('body'), box({ gap: 1 }, button('Yes'), button('No'), words('or type')))))).toEqual(['Title body', 'Yes No or type']);
    expect(parts(shapedRow(column(words('Title'), button('Yes'))))).toEqual(['Title', 'Yes']);
  });

  it('stands a dismiss at the far end, past the Buttons', () => {
    const row = shapedRow(box({}, words('Saved'), button('Undo'), button('Close', { role: 'dismiss' })));
    expect(parts(row)).toEqual(['Saved', 'Undo', 'Close']);
  });

  it('that holds a field keeps it where it was, the room before the Buttons between them', () => {
    expect(shapedRow(box({ gap: 'sm' }, field, button('Send')))).toMatchObject({ children: [field, { type: 'Box', props: { flexGrow: 1 } }, button('Send')] });
  });

  it('keeps the nodes a press is sent for as they came', () => {
    const go = button('Go');
    expect(JSON.stringify(shapedRow(box({ key: 'row' }, words('a'), go)))).toContain(JSON.stringify(go));
    expect(shapedRow(box({ key: 'row' }, words('a'), go))).toMatchObject({ type: 'Box', props: { key: 'row' } });
  });

  it('is left as the mod drew it where that is no words and controls', () => {
    const card: SurfaceNode = { type: 'Button', props: { key: 'card', label: 'card' }, press: { plugin: 'p', handle: 3 }, children: [words('a card')] };
    for (const row of [
      words('only words'),
      box({}, button('Go'), words('after')),
      box({}, words('a'), button('Go'), field),
      box({}, words('a'), card),
      box({}, words('a'), button('One'), button('Two', {}, 'other')),
      box({ width: 20 }, words('a'), button('Go')),
      box({ backgroundColor: 'red' }, words('a'), button('Go')),
      box({ flexDirection: 'column' }, field, button('Go')),
      box({ flexDirection: 'column' }, words('a'), box({}, words('b'), button('Go'))),
    ]) expect(shapedRow(row)).toBe(row);
  });

  it('loses a plain grey frame, which the band draws itself, and keeps any other', () => {
    expect(shapedRow(box({ borderStyle: 'round', paddingX: 1 }, words('a')))).toEqual(box({}, words('a')));
    expect(parts(shapedRow(box({ borderStyle: 'round', borderColor: 'gray' }, words('a'), button('Go'))))).toEqual(['a', 'Go']);
    const frames: StyleProps[] = [{ borderStyle: 'round', borderColor: 'success' }, { borderStyle: 'round', backgroundColor: 'red' }, { borderStyle: 'quote' }];
    for (const props of frames) {
      const row = box(props, words('a'), button('Go'));
      expect(shapedRow(row)).toBe(row);
    }
  });
});

describe('several mods’ rows in one band', () => {
  const row = (name: string) => box({}, words(name), button(`${name} go`, {}, name));
  it('are each laid out alone, also with one hidden; a row with nothing in it holds its place', () => {
    const band = (...rows: Kids) => shapedBand({ drawnBy: ['one', 'two', 'three'] }, box({ flexDirection: 'column' }, ...rows)) as Extract<SurfaceNode, { type: 'fragment' }>;
    expect(band(row('one'), box({}), row('two')).children.map(parts)).toEqual([['one', 'one go'], [], ['two', 'two go']]);
    expect(band(row('one')).children.map(parts)).toEqual([['one', 'one go']]);
    // words of one mod are never drawn beside another's Buttons
    expect(band(words('one'), box({}, button('two go', {}, 'two'))).children).toEqual([words('one'), box({}, button('two go', {}, 'two'))]);
  });
});

describe('the band on screen', () => {
  const BARE = 'app-shape' as AppSessionId;
  const ID = at(BARE);
  let fake: FakeClient;
  beforeEach(() => {
    Object.defineProperty(window, 'maws', { configurable: true, get: () => fake?.client });
    resetSurfaceRegistry();
    useHiddenRows.setState({ mods: [] });
  });
  afterEach(cleanup);

  const attached = () => act(() => useSessions.getState().applyStatus({ appSessionId: ID, status: { ...status(BARE), appSessionId: ID, uiSurface: { clientId: 'maws-main' } } }, TEST_MACHINE));

  it('keeps the field a person types in, and a focused Button, as Buttons come and go beside them', async () => {
    const send = button('Send'), close = button('Close', { role: 'dismiss' });
    let tree = box({}, field);
    fake = fakeClient({ 'session.ui.render': () => ({ tree, props: {}, rewritten: false, hooked: true, drawnBy: ['p'] }) });
    attached();
    let working = false;
    const view = render(<PluginBand appSessionId={ID} working={working} />);
    const draw = async (next: SurfaceNode) => {
      tree = next;
      view.rerender(<PluginBand appSessionId={ID} working={(working = !working)} />);
      await act(async () => {});
    };
    const input = await screen.findByRole('textbox', { name: 'reply' });
    act(() => input.focus());
    for (const buttons of [[send], [send, close], [close], []]) {
      await draw(box({}, field, ...buttons));
      expect(screen.queryAllByRole('button', { name: /Send|Close/ })).toHaveLength(buttons.length);
      expect(screen.getByRole('textbox', { name: 'reply' })).toBe(input);
      expect(document.activeElement).toBe(input);
    }
    await draw(box({}, words('Saved'), send));
    const pressed = screen.getByRole('button', { name: 'Send' });
    await draw(box({}, words('Saved'), send, close));
    expect(screen.getByRole('button', { name: 'Send' })).toBe(pressed);
  });

  it('sends a press for the Button as the mod drew it, and keeps the keyboard on it over a redraw', async () => {
    let turn = 1;
    fake = fakeClient({
      'session.ui.render': () => ({ tree: box({ gap: 'sm' }, words(`turn ${turn}`), { ...(button('Hide') as Extract<SurfaceNode, { type: 'Button' }>), press: { plugin: 'p', handle: turn } }), props: {}, rewritten: false, hooked: true, drawnBy: ['p'] }),
      'session.ui.press': () => ({ delivered: true }),
    });
    attached();
    const view = render(<PluginBand appSessionId={ID} working={false} />);
    const hide = await screen.findByRole('button', { name: 'Hide' });
    act(() => hide.focus());
    turn = 2;
    view.rerender(<PluginBand appSessionId={ID} working />);
    await screen.findByText('turn 2');
    expect(screen.getByRole('button', { name: 'Hide' })).toBe(hide);
    fireEvent.click(hide);
    await waitFor(() => expect(fake.invoked('session.ui.press')).toHaveLength(1));
    expect(fake.invoked('session.ui.press')[0]).toMatchObject({ plugin: 'p', handle: 2, key: 'Hide' });
  });
});
