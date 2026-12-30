import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FitAddon } from '@xterm/addon-fit';
import type { ITerminalOptions, Terminal } from '@xterm/xterm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RendererOptions } from './renderer';
import { installScrollUpIntoScrollback } from './scroll-up';
import { createXtermRenderer } from './xterm';

const recorded = vi.hoisted(() => [] as ITerminalOptions[]);
const instances = vi.hoisted(() => [] as Terminal[]); // UX wave U6b-5a: the emulator under a renderer, to scroll its viewport
vi.mock('@xterm/xterm', async (importOriginal) => {
  const xterm = await importOriginal<typeof import('@xterm/xterm')>();
  class RecordingTerminal extends xterm.Terminal {
    constructor(options?: ITerminalOptions) {
      super(options);
      recorded.push(options ?? {});
      instances.push(this);
    }
  }
  return { ...xterm, Terminal: RecordingTerminal };
});

// The WebGL addon without WebGL: its canvas holds a context whose losses are counted, beside a 2D layer as it draws.
const contexts = vi.hoisted(() => [] as { losses: number }[]);
vi.mock('@xterm/addon-webgl', () => ({
  WebglAddon: class {
    private readonly drawn: HTMLCanvasElement[] = [];
    onContextLoss = () => ({ dispose() {} });
    activate(terminal: { element?: HTMLElement }) {
      const context = { losses: 0 };
      contexts.push(context);
      for (const kind of ['2d', 'webgl2']) {
        const canvas = document.createElement('canvas');
        const gl = { getExtension: (name: string) => (name === 'WEBGL_lose_context' ? { loseContext: () => void (context.losses += 1) } : null) };
        canvas.getContext = ((asked: string) => (asked === kind && kind === 'webgl2' ? gl : null)) as never;
        terminal.element!.append(canvas);
        this.drawn.push(canvas);
      }
    }
    dispose() {
      for (const canvas of this.drawn.splice(0)) canvas.remove();
    }
  },
}));

const options: RendererOptions = {
  scrollback: 100,
  webgl: false,
  font: { family: 'monospace', size: 13, lineHeight: 1.2 },
  theme: { background: 'white', foreground: 'black', cursor: 'black', cursorAccent: 'white', selectionBackground: 'grey', ansi: Array(16).fill('black') },
};

const sized = (el: HTMLElement, width: number, height: number) => {
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => width });
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => height });
};

const write = (renderer: ReturnType<typeof createXtermRenderer>, data: string, replayed?: boolean) => new Promise<void>((resolve) => renderer.write(data, resolve, replayed));

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('xterm adapter', () => {
  it('measures nothing for a detached or zero-sized container, where the fit addon would propose 2×1', () => {
    vi.spyOn(FitAddon.prototype, 'proposeDimensions').mockReturnValue({ cols: 2, rows: 1 });
    const renderer = createXtermRenderer(options);
    sized(renderer.element, 800, 400);
    expect(renderer.fit()).toBeNull(); // detached
    document.body.append(renderer.element);
    sized(renderer.element, 0, 400);
    expect(renderer.fit()).toBeNull(); // connected, no width (a hidden panel)
    sized(renderer.element, 800, 0);
    expect(renderer.fit()).toBeNull();
    sized(renderer.element, 800, 400);
    expect(renderer.fit()).toEqual({ cols: 2, rows: 1 });
    renderer.dispose();
  });

  it('lets OSC 8 links of any scheme reach the link handler, main being the one scheme check', () => {
    const renderer = createXtermRenderer(options);
    const opened: string[] = [];
    renderer.setLinkHandler((url) => opened.push(url));
    const linkHandler = recorded.at(-1)!.linkHandler!;
    expect(linkHandler.allowNonHttpProtocols).toBe(true);
    linkHandler.activate(new MouseEvent('mouseup'), 'mailto:owner@example.com', { start: { x: 1, y: 1 }, end: { x: 1, y: 1 } });
    expect(opened).toEqual(['mailto:owner@example.com']);
    renderer.dispose();
  });

  // The M5 ruling's guard, against the shipped build: an xterm bump that moves the internals fails here instead of
  // silently falling back to discarding the rows (the headless pins cover the behaviour on @xterm/headless).
  it('finds the internals its CSI S handler needs on the shipped xterm, and keeps scrolled-out rows', async () => {
    const warn = vi.spyOn(console, 'warn');
    const { Terminal } = await vi.importActual<typeof import('@xterm/xterm')>('@xterm/xterm');
    const { version } = await import('@xterm/xterm/package.json');
    expect(version).toBe('6.0.0');
    const bare = new Terminal();
    expect(installScrollUpIntoScrollback(bare, { version })).toBe(true);
    bare.dispose();

    const renderer = createXtermRenderer(options);
    expect(warn.mock.calls.filter(([message]) => String(message).includes('CSI S'))).toEqual([]);
    const lines = Array.from({ length: 30 }, (_, i) => `${i + 1}`);
    await new Promise<void>((resolve) => renderer.write(`${lines.join('\r\n')}\r\n\x1b[1;23r\x1b[5S\x1b[r`, resolve));
    const probe = renderer.probe();
    const buffer = Array.from({ length: probe.lineCount() }, (_, i) => probe.line(i).trim());
    expect(lines.filter((line) => !buffer.includes(line))).toEqual([]);
    renderer.dispose();
  });

  // UX wave U6b-5a (decision 6): "what the screen shows" for an attach with nothing selected is the rows the viewport
  // shows now, not the buffer's end; a soft-wrapped line reads as one line; each line without its trailing spaces; no
  // blank line at the start or the end.
  it('reads the rows its viewport shows, a soft-wrapped line as one, without trailing spaces or blank edge lines', async () => {
    const renderer = createXtermRenderer(options);
    renderer.resize(10, 4);
    const lines = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`);
    await new Promise<void>((resolve) => renderer.write(lines.join('\r\n'), resolve));
    expect(renderer.screenText()).toBe(['line 9', 'line 10', 'line 11', 'line 12'].join('\n')); // the screen at the end
    // a person's scroll up, as it leaves the buffer: happy-dom lays nothing out, so xterm's own viewport cannot move it
    (instances.at(-1) as unknown as { _core: { _bufferService: { scrollLines(rows: number): void } } })._core._bufferService.scrollLines(-5);
    expect(renderer.screenText()).toBe(['line 4', 'line 5', 'line 6', 'line 7'].join('\n')); // scrolled up: what it shows, not the end
    renderer.dispose();

    const wrapping = createXtermRenderer(options);
    wrapping.resize(10, 5);
    await new Promise<void>((resolve) => wrapping.write('\r\nhello wonderful world   \r\nnext  ', resolve));
    expect(wrapping.screenText()).toBe('hello wonderful world\nnext'); // the wrap kept whole, its space at the edge included
    wrapping.dispose();

    // a wide character that does not fit at a row's end goes to the next row, and the cell it left is not text
    for (const [written, read] of [
      ['abcd界ef', 'abcd界ef'],
      ['가나다라마', '가나다라마'],
      ['abc 한글', 'abc 한글'],
      ['abc界ef', 'abc界ef'], // the wide character fits at the row's end: nothing to drop
      ['abcdeX\x1b[1;5H\x1b[X', 'abcd X'], // a cell erased in place before a narrow wrap is a blank, kept
    ]) {
      const wide = createXtermRenderer(options);
      wide.resize(5, 5);
      await new Promise<void>((resolve) => wide.write(written, resolve));
      expect(wide.screenText()).toBe(read);
      wide.dispose();
    }

    const empty = createXtermRenderer(options);
    expect(empty.screenText()).toBe('');
    empty.dispose();
  });

  // Ticket 1049: a context the page only drops is freed at its next garbage collection, about 33 MiB later.
  it('gives a hidden or closed terminal’s WebGL context back at once, and takes a new one when shown again', () => {
    contexts.length = 0;
    const renderer = createXtermRenderer({ ...options, webgl: true });
    const changes: string[] = [];
    renderer.onAccelerationChange((a) => changes.push(a));
    renderer.setVisible(true);
    expect(contexts).toEqual([{ losses: 0 }]);
    renderer.setVisible(false);
    expect(contexts).toEqual([{ losses: 1 }]);
    renderer.setVisible(true);
    expect(contexts).toEqual([{ losses: 1 }, { losses: 0 }]);
    expect(changes).toEqual(['webgl', 'dom', 'webgl']);
    renderer.dispose();
    expect(contexts).toEqual([{ losses: 1 }, { losses: 1 }]);
  });

  // Against the shipped xterm, as the CSI S case: a bump that moves these internals fails here, not silently on a hidden tab.
  it('draws no row of a terminal out of view as its output scrolls, and all of them, with the selection, once in view', async () => {
    const renderer = createXtermRenderer(options);
    const terminal = instances.at(-1)!;
    interface Drawing {
      renderRows(start: number, end: number): void;
      handleSelectionChanged(start: unknown, end: unknown, columnSelectMode: boolean): void;
    }
    const service = (terminal as unknown as { _core: { _renderService: { _renderer: { value: Drawing }; _handleIntersectionChange(entry: { isIntersecting: boolean }): void } } })._core._renderService;
    const frames = () => new Promise((resolve) => setTimeout(resolve, 60));
    const rows = vi.spyOn(service._renderer.value, 'renderRows');
    const selection = vi.spyOn(service._renderer.value, 'handleSelectionChanged');
    const output = (from: number) => write(renderer, Array.from({ length: 40 }, (_, i) => `line ${from + i}\r\n`).join(''));

    await output(0);
    await frames();
    expect(rows, 'in view it draws').toHaveBeenCalled();

    service._handleIntersectionChange({ isIntersecting: false });
    await frames();
    rows.mockClear();
    selection.mockClear();
    await output(40);
    terminal.select(0, terminal.buffer.active.baseY, 4);
    await output(80);
    await frames();
    expect(rows).not.toHaveBeenCalled();
    expect(selection).not.toHaveBeenCalled();

    service._handleIntersectionChange({ isIntersecting: true });
    await frames();
    expect(rows).toHaveBeenCalledWith(0, terminal.rows - 1);
    const { start, end } = terminal.getSelectionPosition()!;
    expect(selection).toHaveBeenLastCalledWith([start.x, start.y], [end.x, end.y], false);
    renderer.dispose();
  });

  // A tab shown again is given its size before the screen is in view, and xterm draws it at that size only then. Output
  // that came in between was measured against the taller screen, which reads as a person scrolling up.
  it('goes on following its output when it was made shorter out of view while a program was writing', async () => {
    const renderer = createXtermRenderer(options);
    const terminal = instances.at(-1)!;
    interface Internals {
      _charSizeService: { width: number; height: number; measure(): void };
      _renderService: { _handleIntersectionChange(entry: { isIntersecting: boolean }): void };
    }
    const { _charSizeService: char, _renderService: service } = (terminal as unknown as { _core: Internals })._core;
    Object.assign(char, { width: 10, height: 20, measure() {} }); // nothing is laid out here
    renderer.resize(80, 25);
    const frames = () => new Promise((resolve) => setTimeout(resolve, 60));
    const output = (from: number) => write(renderer, Array.from({ length: 40 }, (_, i) => `line ${from + i}\r\n`).join(''));
    const above = () => terminal.buffer.active.baseY - terminal.buffer.active.viewportY;
    await output(0);
    await frames();
    expect(above()).toBe(0);

    service._handleIntersectionChange({ isIntersecting: false });
    renderer.resize(80, 10);
    await output(40);
    service._handleIntersectionChange({ isIntersecting: true });
    await frames();
    expect(above(), 'in view again').toBe(0);
    await output(80);
    expect(above(), 'as more comes').toBe(0);

    // a person who scrolls before the new size is drawn is not taken back
    renderer.resize(80, 9);
    renderer.element.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }));
    terminal.scrollLines(-5);
    await frames();
    expect(above()).toBe(5);
    // and who had scrolled up to read stays there
    service._handleIntersectionChange({ isIntersecting: false });
    renderer.resize(80, 8);
    await output(120);
    service._handleIntersectionChange({ isIntersecting: true });
    await frames();
    expect(above()).toBeGreaterThan(5);
    renderer.dispose();
  });

  // Every query xterm 6.0.0 answers with what the pty would read as typing: device attributes, status and cursor
  // reports, mode and setting requests, colours.
  const QUERIES = ['\x1b[c', '\x1b[>c', '\x1b[5n', '\x1b[6n', '\x1b[?6n', '\x1b[?2004$p', '\x1b[4$p', '\x1bP$qm\x1b\\', '\x1b]4;1;?\x07', '\x1b]10;?\x07', '\x1b]11;?\x07', '\x1b]12;?\x07'];

  it('a bracketed paste is one user input; a terminal reply is not the person typing again', async () => {
    const renderer = createXtermRenderer(options);
    const sent = vi.fn();
    renderer.onData(sent);
    await write(renderer, '\x1b[?2004h');
    renderer.paste('one\ntwo');
    await write(renderer, '\x1b[5n');
    expect(sent.mock.calls).toEqual([['\x1b[200~one\rtwo\x1b[201~', true], ['\x1b[0n', false]]);
    renderer.dispose();
  });

  it('forwards SGR pointer reports without counting them as fresh typing', async () => {
    const renderer = createXtermRenderer(options);
    const sent = vi.fn();
    renderer.onData(sent);
    await write(renderer, '\x1b[?1003h\x1b[?1006h');
    const terminal = instances.at(-1)!;
    terminal.input('\x1b[<35;2;3M', true); // xterm marks even motion without a button as user input
    terminal.input('x', true);
    expect(sent.mock.calls).toEqual([['\x1b[<35;2;3M', false], ['x', true]]);
    renderer.dispose();
  });

  it('answers a program’s queries, and none of them in a replay', async () => {
    const renderer = createXtermRenderer(options);
    const sent: string[] = [];
    renderer.onData((data) => sent.push(data));
    for (const query of QUERIES) {
      sent.length = 0;
      await write(renderer, query, true);
      expect(sent, `replayed ${JSON.stringify(query)}`).toEqual([]);
      await write(renderer, query);
      expect(sent, `live ${JSON.stringify(query)}`).toHaveLength(1);
    }
    renderer.dispose();
  });

  it('sends what a person types while a replay is being parsed', async () => {
    const renderer = createXtermRenderer(options);
    const sent: string[] = [];
    renderer.onData((data) => sent.push(data));
    const terminal = instances.at(-1)!;
    terminal.parser.registerOscHandler(7777, () => (terminal.input('typed', true), true)); // a keystroke inside the parse
    await write(renderer, '\x1b[c\x1b]7777;\x07\x1b[c', true);
    expect(sent).toEqual(['typed']);
    renderer.dispose();
  });

  it('reports the focus once after a replay that leaves focus reporting on, and not after one that turned it off', async () => {
    const renderer = createXtermRenderer(options);
    const sent: string[] = [];
    renderer.onData((data) => sent.push(data));
    void write(renderer, '\x1b[?1004h', true); // a checkpoint of a program that had it on
    await write(renderer, 'bye\x1b[?1004l', true); // which then ended, the shell reading again
    expect(sent).toEqual([]);
    void write(renderer, '\x1b[?1004h', true);
    await write(renderer, 'still here', true);
    expect(sent).toEqual(['\x1b[O']);
    renderer.dispose();
  });

  // C1 (P2-F wave S): the IME's composing text is drawn in the terminal's tokens, never xterm's stock white text on black.
  // The sheets are the ones xterm.ts imports (happy-dom applies no imported CSS), in the bundle's order.
  it('draws the composition view in the terminal tokens', () => {
    const sheets = ['../../../../node_modules/@xterm/xterm/css/xterm.css', '../styles/tokens.css', ...imported(/^\.\/.+\.css$/)];
    const style = document.createElement('style');
    style.textContent = sheets.map((sheet) => readFileSync(resolve(__dirname, sheet), 'utf8')).join('\n');
    document.head.append(style);
    document.documentElement.dataset.theme = 'light';
    try {
      const renderer = createXtermRenderer(options);
      document.body.append(renderer.element);
      const view = renderer.element.querySelector<HTMLElement>('.composition-view')!;
      const swatch = document.createElement('div');
      swatch.style.background = 'var(--term-bg)';
      swatch.style.color = 'var(--term-fg)';
      document.body.append(swatch);
      const drawn = getComputedStyle(view);
      expect(drawn.backgroundColor).toBe(getComputedStyle(swatch).backgroundColor);
      expect(drawn.color).toBe(getComputedStyle(swatch).color);
      expect(drawn.backgroundColor).not.toBe(getComputedStyle(swatch).color); // the tokens resolved: background and text differ
      renderer.dispose();
    } finally {
      style.remove();
      delete document.documentElement.dataset.theme;
    }
  });
});

// The stylesheets of this directory xterm.ts imports, as paths relative to this file.
function imported(pattern: RegExp): string[] {
  const source = readFileSync(resolve(__dirname, 'xterm.ts'), 'utf8');
  return [...source.matchAll(/^import '([^']+)';/gm)].map((match) => match[1]!).filter((path) => pattern.test(path));
}
