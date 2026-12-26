// R2: each element of the desktop surface's table as SurfaceTree draws it, and what each sends the engine, over a fake
// X2 bridge (the trees as 2.1.287 answered them in pass3/mods-surface-*).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { fakeClient } from '../../../../test/support/fake-client';
import { MOD } from '../../../../test/support/mod-colours';
import { DEFAULT_ACTIONS, registerTranscriptActions } from '../transcript';
import { setHostActions } from '../transcript/view/context';
import type { Site } from './actions';
import { fenced, SurfaceTree } from './SurfaceTree';
import { parseTree, type SurfaceNode } from './tree';

const offs: (() => void)[] = [];
afterEach(() => {
  cleanup();
  offs.splice(0).forEach((off) => off());
});

const ID = 'app-r2' as AppSessionId;
const ARTIFACT = '0b4f3c1e-6a2d-4c8e-9f1a-2b3c4d5e6f70';
function setup(raw: unknown, engine: React.ReactNode = <span>MAWS own</span>) {
  const fake = fakeClient({ 'session.ui.press': { handled: true, element: null }, 'session.ui.input': { handled: true, element: null, value: null }, 'session.ui.select': { handled: true, element: null, value: null }, 'layout.openExternal': undefined });
  const site: Site = { appSessionId: ID, component: 'Pane', instanceId: 'mods-probe-pane', client: fake.client };
  render(<SurfaceTree tree={parseTree(raw) as SurfaceNode} site={site} engine={engine} />);
  return fake;
}
const press = { plugin: 'mods-probe', handle: 6 };

describe('SurfaceTree (R2)', () => {
  it('a Button presses its plugin handle with its key; primary, dismiss and plain draw as such', async () => {
    const fake = setup({ type: 'Box', children: [
      { type: 'Button', props: { key: 'press', label: 'Press', variant: 'primary' }, press: { plugin: 'mods-probe', handle: 1 } },
      { type: 'Button', props: { key: 'close', label: 'Close', role: 'dismiss' }, press: { plugin: 'mods-probe', handle: 9 } },
      { type: 'Button', props: { key: 'yes', label: 'Yes', plain: true, hotkey: '1' }, press: { plugin: 'mods-probe', handle: 3 } },
    ] });
    await userEvent.click(screen.getByRole('button', { name: 'Press' }));
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('button', { name: 'Close' }).textContent).toBe('×');
    expect(screen.getByRole('button', { name: 'Yes' }).textContent).toBe('1Yes'); // its key on a cap, which its name leaves out
    expect(screen.getByRole('button', { name: 'Yes' }).getAttribute('aria-keyshortcuts')).toBe('1');
    expect(screen.getByRole('button', { name: 'Press' }).className).toContain('bg-accent');
    expect(fake.invoked('session.ui.press')).toEqual([
      { appSessionId: ID, plugin: 'mods-probe', handle: 1, key: 'press' },
      { appSessionId: ID, plugin: 'mods-probe', handle: 9, key: 'close' },
    ]);
  });

  it('an Input sends each change and Enter with its site, and has its mod’s word for Enter on a button', async () => {
    const fake = setup({ type: 'Input', props: { key: 'reply', label: 'Reply', placeholder: 'Type here', value: '', submitLabel: 'Send' }, press: { plugin: 'mods-probe', handle: 7 } });
    const field = screen.getByRole('textbox', { name: 'Reply' });
    expect(field.getAttribute('placeholder')).toBe('Type here');
    await userEvent.type(field, 'hi{Enter}');
    const site = { component: 'Pane', instanceId: 'mods-probe-pane' };
    expect(fake.invoked('session.ui.input')).toEqual([
      { appSessionId: ID, plugin: 'mods-probe', handle: 7, kind: 'change', value: 'h', key: 'reply', ...site },
      { appSessionId: ID, plugin: 'mods-probe', handle: 7, kind: 'change', value: 'hi', key: 'reply', ...site },
      { appSessionId: ID, plugin: 'mods-probe', handle: 7, kind: 'submit', value: 'hi', key: 'reply', ...site },
    ]);
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(fake.invoked('session.ui.input')).toHaveLength(4);
    expect(document.activeElement).toBe(field);
  });

  it('a Select sends the picked value', async () => {
    const fake = setup({ type: 'Select', props: { key: 'pick', label: 'Pick', options: [{ value: 'one', label: 'One' }, { value: 'two', label: 'Two' }], value: 'one' }, press });
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Pick' }), 'two');
    expect(fake.invoked('session.ui.select')).toEqual([{ appSessionId: ID, plugin: 'mods-probe', handle: 6, value: 'two', key: 'pick', component: 'Pane', instanceId: 'mods-probe-pane' }]);
  });

  it('a Link opens through the app’s link handling, never navigating', async () => {
    const fake = setup({ type: 'Link', props: { href: 'https://example.com/mods-probe', label: 'Probe link' } });
    const link = screen.getByRole('link', { name: 'Probe link' });
    expect(fireEvent.click(link)).toBe(false); // default prevented
    expect(fake.invoked('layout.openExternal')).toEqual([{ url: 'https://example.com/mods-probe' }]);
  });

  it('Code and Markdown draw through the transcript’s markdown; a Markdown link opens, or presses when its plugin answers it', async () => {
    const fake = setup({ type: 'Box', children: [
      { type: 'Code', props: { source: 'const probe = 1', language: 'ts' } },
      { type: 'Markdown', props: { text: '**MODS_PROBE_MD** with [a link](https://example.com/md)' } },
      { type: 'Markdown', props: { text: '[pressed](https://example.com/p)', key: 'md' }, press: { plugin: 'mods-probe', handle: 12 } },
    ] });
    expect(await screen.findByText('MODS_PROBE_MD')).toBeTruthy();
    expect((await screen.findByText(/const probe = 1|const/)).closest('[data-surface="code"]')).not.toBeNull();
    fireEvent.click(await screen.findByText('a link'));
    fireEvent.click(await screen.findByText('pressed'));
    expect(fake.invoked('layout.openExternal')).toEqual([{ url: 'https://example.com/md' }]);
    expect(fake.invoked('session.ui.press')).toEqual([{ appSessionId: ID, plugin: 'mods-probe', handle: 12, key: 'md', href: 'https://example.com/p' }]);
  });

  // P3-F wave S (F14, the owner's obs 2): a plugin's Markdown names an artifact as the transcript does, and the chip
  // opens it for the surface's session
  it('a Markdown artifact link opens the artifact in the site session’s panel, and in its main tab on ⌘-click', () => {
    const openArtifact = vi.fn();
    const openArtifactTab = vi.fn();
    offs.push(registerTranscriptActions({ openArtifact, openArtifactTab }));
    // App.tsx's host actions, which a surface's Markdown reads outside any Transcript: the chip is drawn where they can
    // open a main tab (F14 review 2)
    setHostActions({ ...DEFAULT_ACTIONS, openArtifactTab });
    offs.push(() => setHostActions(DEFAULT_ACTIONS));
    const fake = setup({ type: 'Markdown', props: { text: `[the plan](maws-artifact:${ARTIFACT})`, key: 'md' }, press: { plugin: 'mods-probe', handle: 12 } });
    const chip = screen.getByRole('button', { name: 'the plan' });
    fireEvent.click(chip);
    expect(openArtifact).toHaveBeenCalledWith(ID, ARTIFACT);
    fireEvent.click(chip, { metaKey: true });
    expect(openArtifactTab).toHaveBeenCalledWith(ARTIFACT);
    expect(openArtifact).toHaveBeenCalledTimes(1);
    expect(fake.invoked('session.ui.press')).toEqual([]); // MAWS's own chip: nothing is pressed in the plugin
  });

  // card C5 ("Show that tab"): the surface's click follows the same rule as the transcript's (Link.tsx's
  // openArtifactMention), so a main tab that already shows the artifact comes forward, at the link's place
  it('a Markdown artifact link shows the main tab that already holds the artifact, and opens nothing beside the chat', () => {
    const openArtifact = vi.fn();
    const showOpenArtifactTab = vi.fn(() => true);
    offs.push(registerTranscriptActions({ openArtifact, openArtifactTab: vi.fn(), showOpenArtifactTab }));
    setHostActions({ ...DEFAULT_ACTIONS, openArtifactTab: vi.fn() });
    offs.push(() => setHostActions(DEFAULT_ACTIONS));
    setup({ type: 'Markdown', props: { text: `[the plan](maws-artifact:${ARTIFACT}) and [the block](maws-artifact:${ARTIFACT}#block=b7)`, key: 'md' } });
    fireEvent.click(screen.getByRole('button', { name: 'the plan' }));
    fireEvent.click(screen.getByRole('button', { name: 'the block' }));
    expect(showOpenArtifactTab.mock.calls).toEqual([[ID, ARTIFACT], [ID, ARTIFACT, { block: 'b7' }]]);
    expect(openArtifact).not.toHaveBeenCalled();
  });

  // decision 12: a click that ends a selection in the link's text opens nothing under a surface either
  it('a Markdown artifact link opens nothing on a click that ends a selection in its text', () => {
    const openArtifact = vi.fn();
    offs.push(registerTranscriptActions({ openArtifact, openArtifactTab: vi.fn() }));
    setHostActions({ ...DEFAULT_ACTIONS, openArtifactTab: vi.fn() });
    offs.push(() => setHostActions(DEFAULT_ACTIONS));
    const fake = setup({ type: 'Markdown', props: { text: `[the long plan](maws-artifact:${ARTIFACT})`, key: 'md' }, press: { plugin: 'mods-probe', handle: 12 } });
    const link = screen.getByRole('button', { name: 'the long plan' });
    const selection = document.getSelection()!;
    const range = document.createRange();
    range.setStart(link.firstChild!, 2);
    range.setEnd(link.firstChild!, 6);
    selection.removeAllRanges();
    selection.addRange(range);
    try {
      fireEvent.click(link, { detail: 1 });
      expect(openArtifact).not.toHaveBeenCalled();
      expect(fake.invoked('session.ui.press')).toEqual([]);
    } finally {
      selection.removeAllRanges();
    }
    fireEvent.click(link, { detail: 1 });
    expect(openArtifact).toHaveBeenCalledWith(ID, ARTIFACT);
  });

  it('an Svg is a data: image, or a frame with an empty sandbox when interactive', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="6"/></svg>';
    setup({ type: 'Box', children: [{ type: 'Svg', props: { source: svg, alt: 'Probe dot', width: 16, height: 16 } }, { type: 'Svg', props: { source: svg, alt: 'Live dot', isInteractive: true } }] });
    const image = screen.getByRole('img', { name: 'Probe dot' }) as HTMLImageElement;
    expect(image.src.startsWith('data:image/svg+xml')).toBe(true);
    const frame = screen.getByTitle('Live dot') as HTMLIFrameElement;
    expect(frame.getAttribute('sandbox')).toBe('');
    expect(frame.getAttribute('srcdoc')).toMatch(/^<!doctype html><style>/);
    expect(frame.getAttribute('srcdoc')!.endsWith(svg)).toBe(true);
  });

  it('a field keeps what was typed in it when the plugin draws another field before it', async () => {
    const fake = fakeClient({ 'session.ui.input': { handled: true, element: null, value: null } });
    const site: Site = { appSessionId: ID, component: 'AbovePrompt', instanceId: 'above-prompt', client: fake.client };
    const field = (key: string, handle: number) => ({ type: 'Input', props: { key, label: key, value: '' }, press: { plugin: 'mods-probe', handle } });
    const view = render(<SurfaceTree tree={parseTree({ type: 'Box', children: [field('first', 1)] }) as SurfaceNode} site={site} />);
    await userEvent.type(screen.getByRole('textbox', { name: 'first' }), 'typed');
    view.rerender(<SurfaceTree tree={parseTree({ type: 'Box', children: [field('second', 2), field('first', 3)] }) as SurfaceNode} site={site} />);
    expect((screen.getByRole('textbox', { name: 'first' }) as HTMLInputElement).value).toBe('typed');
    expect((screen.getByRole('textbox', { name: 'second' }) as HTMLInputElement).value).toBe('');
  });

  it('a root field replaced by another field does not carry what was typed into it', async () => {
    const fake = fakeClient({ 'session.ui.input': { handled: true, element: null, value: null } });
    const site: Site = { appSessionId: ID, component: 'AbovePrompt', instanceId: 'above-prompt', client: fake.client };
    const field = (key: string) => parseTree({ type: 'Input', props: { key, label: key, value: '' }, press: { plugin: 'mods-probe', handle: 1 } }) as SurfaceNode;
    const view = render(<SurfaceTree tree={field('first')} site={site} />);
    await userEvent.type(screen.getByRole('textbox', { name: 'first' }), 'typed');
    view.rerender(<SurfaceTree tree={field('second')} site={site} />);
    expect((screen.getByRole('textbox', { name: 'second' }) as HTMLInputElement).value).toBe('');
  });
});

describe('accepted tree safety (FX1)', () => {
  it('fences a bounded source with many separate backtick runs without exhausting call arguments', () => {
    const source = '` '.repeat(125_000) + '````';
    expect(parseTree({ type: 'Code', props: { source } })).not.toBeNull();
    expect(fenced(source, 'text')).toBe('`````text\n' + source + '\n`````');
  });

  it('normalizes lone SVG surrogates before forming the image URI', () => {
    setup({ type: 'Svg', props: { source: '<svg>\ud800</svg>', alt: 'Malformed source' } });
    expect(screen.getByRole('img').getAttribute('src')).toBe('data:image/svg+xml;charset=utf-8,%3Csvg%3E%EF%BF%BD%3C%2Fsvg%3E');
  });
});

// UX wave U6b-4b (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4b-links.md, R4, L6): a path chip in a plugin's Markdown
// opens the file through the registered opener for the surface's own session; the surface's capture handler is not given
// the chip, and nothing is pressed in the plugin.
describe('a path in a surface’s Markdown (U6b-4b)', () => {
  const draw = (text: string) => {
    const fake = fakeClient({ 'session.ui.press': { handled: true, element: null }, 'layout.openExternal': undefined });
    const site: Site = { appSessionId: ID, component: 'Pane', instanceId: 'mods-probe-pane', client: fake.client };
    render(<SurfaceTree tree={parseTree({ type: 'Box', children: [{ type: 'Markdown', props: { text, key: 'md' }, press }, { type: 'Code', props: { source: 'const probe = 1', language: 'ts' } }] }) as SurfaceNode} site={site} />);
    return fake;
  };

  it('a click opens the file at its line for the site’s session, ⌘ in the main area; nothing pressed, nothing opened externally', async () => {
    const openFile = vi.fn();
    offs.push(registerTranscriptActions({ openFile }));
    const fake = draw('See [a](/work/a.ts#L12).');
    const chip = await screen.findByRole('button', { description: '/work/a.ts' }); // ticket 815: a path link's path is its tip
    fireEvent.click(chip);
    fireEvent.click(chip, { metaKey: true });
    expect(openFile.mock.calls).toEqual([
      ['/work/a.ts', 12, ID, { main: false }],
      ['/work/a.ts', 12, ID, { main: true }],
    ]);
    expect(fake.invoked('session.ui.press')).toEqual([]);
    expect(fake.invoked('layout.openExternal')).toEqual([]);
  });

  // The medium review's finding 5: the surface takes a web link's click before its contents, so an image chip inside a web
  // link is left to open its own file, as it does in a transcript
  it('an image chip inside a web link opens its file, and neither the link nor the plugin is asked', async () => {
    const openFile = vi.fn();
    offs.push(registerTranscriptActions({ openFile }));
    const fake = draw('[![shot](/work/shot.png)](https://example.com/page)');
    const image = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('button[data-chip="image"]');
      expect(found).not.toBeNull();
      return found!;
    });
    fireEvent.click(image);
    expect(openFile.mock.calls).toEqual([['/work/shot.png', undefined, ID, { main: false }]]);
    expect(fake.invoked('session.ui.press')).toEqual([]);
    expect(fake.invoked('layout.openExternal')).toEqual([]);
  });

  // The medium review's finding 4: where the app registered no file opener (the desk), an image chip stays inert here too
  it('with no file opener registered, an image chip is no control', async () => {
    draw('![shot](/work/shot.png)');
    const chip = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-chip="image"]');
      expect(found).not.toBeNull();
      return found!;
    });
    expect(chip.tagName).toBe('SPAN');
  });
});

// U1 of the mod client repair: the rest of the element table.
describe('everything of the desktop surface’s table', () => {
  const box = (children: unknown[], props: Record<string, unknown> = {}) => ({ type: 'Box', props, children });
  const draw = (raw: unknown, component: Site['component'] = 'Pane') => {
    const fake = fakeClient({ 'session.ui.input': { handled: true, element: null, value: null }, 'session.ui.press': { handled: true, element: null } });
    const site: Site = { appSessionId: ID, component, instanceId: 'place', client: fake.client };
    render(<SurfaceTree tree={parseTree(raw) as SurfaceNode} site={site} engine={<span>MAWS own</span>} />);
    return fake;
  };

  it('a drawing is cut at its place, a scrolling place at its scroller, and inline text needs no bound', () => {
    draw(box(['x'], { position: 'absolute', top: -5 }), 'UserMessage');
    draw(box(['y']), 'Pane');
    draw({ type: 'Text', children: ['z'] }, 'PromptHint');
    expect([...document.querySelectorAll('[data-surface-place]')].map((place) => place.getAttribute('data-surface-place'))).toEqual(['cut', 'open']);
  });

  it('around the question card a mod’s Box can neither move, hide, blur, cut nor squeeze it', () => {
    draw(box([{ type: 'engine', ref: 0 }, 'after'], { position: 'absolute', top: 40, blur: 3, display: 'none', height: 1, width: 4, overflow: 'hidden', flexDirection: 'row', alignItems: 'center', paddingX: 90, backgroundColor: MOD.black }), 'AskUserQuestion');
    const around = document.querySelector<HTMLElement>('[data-surface="box"]')!;
    expect(around.style).toMatchObject({ display: 'flex', position: '', filter: '', height: '', width: '', overflow: '', flexDirection: 'column', alignItems: '', backgroundColor: MOD.black });
    expect(screen.getByText('MAWS own')).toBeTruthy();
    expect(document.querySelector('[data-surface-place]')!.getAttribute('data-surface-place')).toBe('open');
  });

  it('whatever stands beside the question card is held to its own box, and the card to none', () => {
    const own = { type: 'engine', ref: 0 };
    const beside = [
      'words', { type: 'Text', children: ['a text'] }, { type: 'Markdown', props: { text: '$\\smash{\\rule[-20em]{60em}{20em}}$' } }, { type: 'Code', props: { source: 'code' } },
      { type: 'Svg', props: { source: '<svg/>', alt: 'svg' } }, { type: 'Image', props: { source: { png: '' }, columns: 4, rows: 2, alt: 'image' } }, { type: 'Link', props: { href: 'https://example.com', label: 'link' } },
      { type: 'Client', props: { key: 'c', module: 'm' }, client: { plugin: 'p' } }, { type: 'Button', props: { key: 'b', label: 'button' }, press }, { type: 'Input', props: { key: 'f' }, press },
      box(['boxed'], { position: 'absolute', top: 3 }),
    ];
    for (const raw of [box([...beside, box([own, ...beside])]), { type: 'Later', children: [own, ...beside] }]) {
      draw(raw, 'AskUserQuestion');
      const card = screen.getByText('MAWS own');
      expect(card.closest('[data-beside-card]')).toBeNull();
      // at each step from the card out to its place, all that is not on that path
      let steps = 0;
      for (let at: Element = card; !at.matches('[data-surface-place]'); at = at.parentElement!)
        for (const sibling of at.parentElement!.children) if (sibling !== at) {
          steps += 1;
          expect(sibling.hasAttribute('data-beside-card'), sibling.outerHTML.slice(0, 80)).toBe(true);
        }
      expect(steps).toBe(raw.type === 'Box' ? beside.length * 2 : beside.length);
      cleanup();
    }
    expect(readFileSync(join(__dirname, 'surface.css'), 'utf8')).toMatch(/\[data-beside-card\] \{[^}]*contain: paint;/);
  });

  it('a hover follows the nearest keyed Box, and a scope lights its whole group, its mod’s alone, until its element goes', () => {
    const text = (label: string, hover: Record<string, unknown>, plugin?: string) => ({ type: 'Text', props: {}, hover, ...(plugin && { group: { plugin } }), children: [label] });
    draw(box([box([text('row', { bold: true }), box(['shown'], { display: 'none' })].map((node, i) => (i === 1 ? { ...node, hover: { display: 'flex' } } : node)), { key: 'one' }), text('a', { scope: 'g', underline: true }, 'p')]));
    draw(box([text('b', { scope: 'g', underline: true }, 'p'), text('c', { scope: 'g', underline: true }, 'other')]));
    const row = screen.getByText('row');
    const reveal = screen.getByText('shown').parentElement!;
    expect([row.style.fontWeight, reveal.style.display]).toEqual(['', 'none']);
    fireEvent.mouseEnter(row.parentElement!);
    expect([row.style.fontWeight, reveal.style.display]).toEqual(['600', 'flex']);
    fireEvent.mouseLeave(row.parentElement!);
    expect(reveal.style.display).toBe('none');
    const lit = () => ['a', 'b', 'c'].filter((label) => screen.getByText(label).style.textDecoration === 'underline');
    fireEvent.mouseEnter(screen.getByText('a'));
    expect(lit()).toEqual(['a', 'b']);
    fireEvent.mouseLeave(screen.getByText('a'));
    expect(lit()).toEqual([]);
  });

  it('a Button is a card of still content, without the controls it may not hold', () => {
    const control = { type: 'Button', props: { key: 'in', label: 'Inner' }, press };
    const fake = draw({ type: 'Button', props: { key: 'card', label: 'Open it' }, press, children: [box([{ type: 'Text', props: { weight: 'semibold' }, children: ['Title'] }, 'line two', control, box(['gone'], { position: 'absolute' })], { flexDirection: 'column' })] });
    const card = screen.getByRole('button', { name: 'Open it' });
    expect(card.hasAttribute('data-card')).toBe(true);
    expect(card.textContent).toBe('Titleline two');
    fireEvent.click(screen.getByText('line two'));
    expect(fake.invoked('session.ui.press')).toHaveLength(1);
  });

  it('a field of several lines sends on Enter and breaks the line on Shift and Enter', async () => {
    const fake = draw({ type: 'Input', props: { key: 'notes', label: 'Notes', rows: 4 }, press });
    const field = screen.getByRole('textbox', { name: 'Notes' }) as HTMLTextAreaElement;
    expect([field.tagName, field.getAttribute('rows')]).toEqual(['TEXTAREA', '4']);
    await userEvent.type(field, 'a{Shift>}{Enter}{/Shift}b');
    expect(field.value).toBe('a\nb');
    await userEvent.type(field, '{Enter}');
    expect(fake.invoked('session.ui.input').at(-1)).toMatchObject({ kind: 'submit', value: 'a\nb' });
    expect(field.value).toBe('a\nb');
  });

  it('Code numbers its lines from startLine, and a diff says what was removed and added', () => {
    draw(box([{ type: 'Code', props: { source: 'first\nsecond', startLine: 40 } }, { type: 'Code', props: { source: '@@ -1,2 +1,2 @@\n-a = 1\n+a = 2\n b', format: 'diff' } }]));
    const [numbered, diff] = [...document.querySelectorAll('[data-surface="code"]')];
    expect([...numbered!.querySelectorAll('[data-line]')].map((line) => line.textContent)).toEqual(['40first', '41second']);
    expect([...diff!.querySelectorAll('[data-line]')].map((line) => [line.getAttribute('data-line'), line.textContent])).toEqual([['del', '1−a = 1'], ['add', '1+a = 2'], ['same', '2b']]);
  });
});
