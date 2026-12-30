// The xterm.js adapter (C9 Interfaces *Terminal renderer adapter*, Residue *Renderer*, *WebGL policy*): xterm 6.0.0
// with the fit, web-links, unicode-graphemes and serialize addons, and the WebGL addon held only while visible.
// Nothing from xterm's proposed API beyond what the graphemes addon needs. Its internals are touched in three guarded
// places: the dated exception of the M5 ruling (`scroll-up.ts`: `CSI S` rows into scrollback), a hidden terminal's
// selection (`paused-selection.ts`), and the event that tells a person's input from a reply, during a replay.
import { FitAddon } from '@xterm/addon-fit';
import { SerializeAddon } from '@xterm/addon-serialize';
import { UnicodeGraphemesAddon } from '@xterm/addon-unicode-graphemes';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal, type ITheme } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import './xterm-overrides.css'; // the composition view in the terminal tokens (C1, P2-F wave S)
import { version as xtermVersion } from '@xterm/xterm/package.json';
import {
  ansiNamed,
  screenTextOf,
  type Acceleration,
  type RendererOptions,
  type TerminalFont,
  type TerminalProbe,
  type TerminalRenderer,
  type TerminalTheme,
} from './renderer';
import { imeTraceRequested, installImeTrace } from './ime-trace'; // P2-F S ime-trace, temporary
import { holdSelectionWhilePaused } from './paused-selection';
import { installScrollUpIntoScrollback } from './scroll-up';

const FOCUS_IN = '\x1b[I';
const FOCUS_OUT = '\x1b[O';

const toXtermTheme = (theme: TerminalTheme): ITheme => ({
  background: theme.background,
  foreground: theme.foreground,
  cursor: theme.cursor,
  cursorAccent: theme.cursorAccent,
  selectionBackground: theme.selectionBackground,
  ...ansiNamed(theme),
});

export function createXtermRenderer(opts: RendererOptions): TerminalRenderer {
  const element = document.createElement('div');
  element.dataset.renderer = 'xterm';
  element.style.width = '100%';
  element.style.height = '100%';

  let linkHandler: (url: string, ev: MouseEvent) => void = () => {};
  let keyFilter: (ev: KeyboardEvent) => boolean = () => true;
  const terminal = new Terminal({
    scrollback: opts.scrollback,
    allowProposedApi: true,
    macOptionIsMeta: true,
    macOptionClickForcesSelection: true,
    cursorBlink: false,
    fontFamily: opts.font.family,
    fontSize: opts.font.size,
    lineHeight: opts.font.lineHeight,
    theme: toXtermTheme(opts.theme),
    // xterm drops OSC 8 links whose scheme is not http(s) before any handler runs unless this is set; main's
    // `openExternalUrl` is the one scheme check (Residue *Copy, paste and links*).
    linkHandler: { activate: (ev, text) => linkHandler(text, ev), allowNonHttpProtocols: true },
  });
  const fit = new FitAddon();
  const serializer = new SerializeAddon();
  terminal.loadAddon(fit);
  terminal.loadAddon(new UnicodeGraphemesAddon()); // sets unicode.activeVersion = '15-graphemes' on activate
  terminal.loadAddon(new WebLinksAddon((ev, uri) => linkHandler(uri, ev)));
  terminal.loadAddon(serializer);
  terminal.attachCustomKeyEventHandler((ev) => keyFilter(ev));
  installScrollUpIntoScrollback(terminal, { version: xtermVersion, refresh: () => terminal.refresh(0, terminal.rows - 1) });
  terminal.open(element);
  holdSelectionWhilePaused(terminal, xtermVersion);
  installImeTrace(terminal.textarea!, (cb) => terminal.onData(cb), imeTraceRequested(location.search)); // P2-F S ime-trace, temporary

  // What the emulator sends the pty. In a replay it is asked again what the program's terminal has already answered, so
  // while one is being parsed only a person's input goes out: xterm says input is one just before it sends it, on an
  // internal event (without which, on another xterm, a replay's few milliseconds would drop typing too). A mode a replay
  // restores is no question, though: with focus reporting left on, the program hears the focus as it is now.
  const dataListeners = new Set<(input: string, byPerson: boolean) => void>();
  const send = (data: string, byPerson: boolean) => dataListeners.forEach((cb) => cb(data, byPerson));
  let replays = 0; // written and not yet parsed
  let replaying = false; // one is being parsed
  let typed = false;
  let focusReport: string | null = null;
  (terminal as unknown as { _core?: { coreService?: { onUserInput?(cb: () => void): void } } })._core?.coreService?.onUserInput?.(() => (typed = true));
  terminal.onData((data) => {
    const byPerson = typed;
    typed = false;
    // xterm marks SGR mouse reports as user input too. Forward them, but moving the pointer shouldn't erase a refusal.
    const pointer = data.startsWith('\x1b[<') && terminal.modes.mouseTrackingMode !== 'none' && /^\d{1,3};\d{1,10};\d{1,10}[Mm]$/.test(data.slice(3));
    if (!replaying || byPerson) send(data, byPerson && !pointer);
    else if (data === FOCUS_IN || data === FOCUS_OUT) focusReport = data;
  });
  const replay = (data: Uint8Array | string, onParsed: () => void) => {
    replays += 1;
    terminal.write('', () => (replaying = true));
    terminal.write(data, () => {
      replaying = false;
      replays -= 1;
      if (replays === 0) {
        if (focusReport !== null && terminal.modes.sendFocusMode) send(focusReport, false);
        focusReport = null;
      }
      onParsed();
    });
  };

  // xterm takes a new size into its buffer at once and into its screen when it next draws. Out of view, where a tab
  // still is as it is shown again, that is a frame or more later, and output in between is placed by the old, taller
  // screen: the view stops short of the end, which xterm takes for a person scrolling up, and it stays there for good.
  // So a view that was at the end when its size changed goes back to it once the new size is drawn.
  let following = false;
  terminal.onRender(() => {
    if (!following) return;
    following = false;
    queueMicrotask(() => terminal.scrollToBottom()); // after the scroll area has the new size too, which this frame gives it next
  });
  for (const type of ['wheel', 'keydown'] as const) element.addEventListener(type, () => (following = false), { capture: true, passive: true }); // unless the person scrolled first

  let acceleration: Acceleration = 'dom';
  const accelerationListeners = new Set<(a: Acceleration) => void>();
  const setAcceleration = (a: Acceleration) => {
    if (acceleration === a) return;
    acceleration = a;
    accelerationListeners.forEach((cb) => cb(a));
  };

  // The WebGL addon is loaded after open() and only while the terminal is visible. The addon itself waits three
  // seconds for the browser to restore a lost context before it fires onContextLoss (Residue *WebGL policy*); then
  // it is dropped at once and the DOM renderer continues (the next show retries).
  // A released context is lost on purpose (ticket 1049): a context merely dropped keeps its GPU memory, about 33 MiB,
  // until the page's next garbage collection. The addon is disposed first, so it hears no loss to report or to wait out.
  let webgl: WebglAddon | null = null;
  let visible = false;
  const webglContext = (): WebGL2RenderingContext | null => {
    // Asking a canvas for the kind of context it already holds returns that context; the addon's other canvases are 2D
    // and answer null.
    for (const canvas of element.querySelectorAll('canvas')) {
      const gl = canvas.getContext('webgl2');
      if (gl) return gl;
    }
    return null;
  };
  const releaseWebgl = () => {
    const context = webgl && webglContext();
    webgl?.dispose();
    webgl = null;
    context?.getExtension('WEBGL_lose_context')?.loseContext();
    setAcceleration('dom');
  };
  const acquireWebgl = () => {
    if (webgl || !opts.webgl) return;
    try {
      const addon = new WebglAddon();
      addon.onContextLoss(() => {
        if (webgl === addon) releaseWebgl();
      });
      terminal.loadAddon(addon);
      webgl = addon;
      setAcceleration('webgl');
    } catch (error) {
      console.warn('[terminal] WebGL addon failed to load; staying on the DOM renderer', error);
      releaseWebgl();
    }
  };

  const probe: TerminalProbe = {
    get cols() {
      return terminal.cols;
    },
    get rows() {
      return terminal.rows;
    },
    get cursorX() {
      return terminal.buffer.active.cursorX;
    },
    get cursorY() {
      return terminal.buffer.active.cursorY;
    },
    line: (row) => terminal.buffer.active.getLine(row)?.translateToString(true) ?? '',
    wrapped: (row) => terminal.buffer.active.getLine(row)?.isWrapped ?? false,
    lineCount: () => terminal.buffer.active.length,
    modes: () => ({
      alternateScreen: terminal.buffer.active.type === 'alternate',
      bracketedPaste: terminal.modes.bracketedPasteMode,
      applicationCursorKeys: terminal.modes.applicationCursorKeysMode,
      mouseTracking: terminal.modes.mouseTrackingMode,
    }),
  };

  return {
    kind: 'xterm',
    element,
    get acceleration() {
      return acceleration;
    },
    write: (data, onParsed, replayed = false) => (replayed ? replay(data, onParsed) : terminal.write(data, onParsed)),
    onData(cb) {
      dataListeners.add(cb);
      return () => dataListeners.delete(cb);
    },
    onWriteParsed: (cb) => terminal.onWriteParsed(cb).dispose,
    onTitle: (cb) => terminal.onTitleChange(cb).dispose,
    onBell: (cb) => terminal.onBell(cb).dispose,
    onAccelerationChange(cb) {
      accelerationListeners.add(cb);
      return () => accelerationListeners.delete(cb);
    },
    fit() {
      // The fit addon clamps a hidden or detached container to 2×1 instead of refusing it, so the layout is checked
      // first: a size is only measured for a connected element with a non-zero client box.
      if (!element.isConnected || element.clientWidth === 0 || element.clientHeight === 0) return null;
      const dims = fit.proposeDimensions();
      if (!dims || !Number.isFinite(dims.cols) || !Number.isFinite(dims.rows) || dims.cols < 1 || dims.rows < 1) return null;
      return { cols: dims.cols, rows: dims.rows };
    },
    resize(cols, rows) {
      const { viewportY, baseY } = terminal.buffer.active;
      if (viewportY === baseY) following = true;
      terminal.resize(cols, rows);
    },
    focus: () => terminal.focus(),
    blur: () => terminal.blur(),
    clear: () => terminal.clear(),
    reset: () => terminal.reset(),
    serialize: () => serializer.serialize(),
    setTheme(theme) {
      terminal.options.theme = toXtermTheme(theme);
    },
    setFont(font: TerminalFont) {
      terminal.options.fontFamily = font.family;
      terminal.options.fontSize = font.size;
      terminal.options.lineHeight = font.lineHeight;
    },
    setKeyFilter(filter) {
      keyFilter = filter;
    },
    setLinkHandler(handler) {
      linkHandler = handler;
    },
    hasSelection: () => terminal.hasSelection(),
    getSelection: () => terminal.getSelection(),
    screenText() {
      // untrimmed, so a row that wraps keeps the space at its edge; `screenTextOf` trims each whole line
      const buffer = terminal.buffer.active;
      return screenTextOf(
        Array.from({ length: terminal.rows }, (_, i) => {
          const line = buffer.getLine(buffer.viewportY + i);
          const text = line?.translateToString(false) ?? '';
          // a wide character that did not fit at the row's end went to the next row, leaving its last cell unwritten:
          // that cell is no text of the line (a written space reads as ' ', an unwritten cell as ''; the second half of a
          // wide character that fits is a cell of width 0, and reads as nothing)
          const last = line?.getCell(terminal.cols - 1);
          // only before a continuation that starts with a wide character: a blank before a narrow one is a blank
          const next = buffer.getLine(buffer.viewportY + i + 1);
          const padded = last !== undefined && last.getChars() === '' && last.getWidth() === 1 && next?.isWrapped === true && next.getCell(0)?.getWidth() === 2;
          return { text: padded ? text.slice(0, -1) : text, wrapped: line?.isWrapped ?? false };
        }),
      );
    },
    selectAll: () => terminal.selectAll(),
    paste: (text) => terminal.paste(text),
    setVisible(next) {
      visible = next;
      if (visible) acquireWebgl();
      else releaseWebgl();
    },
    simulateContextLoss() {
      // While the addon still draws with it, losing the context fires `webglcontextlost` like a real eviction.
      webglContext()?.getExtension('WEBGL_lose_context')?.loseContext();
    },
    probe: () => probe,
    dispose() {
      releaseWebgl();
      terminal.dispose();
      element.remove();
    },
  };
}
