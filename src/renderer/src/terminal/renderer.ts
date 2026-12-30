// The renderer adapter (C9 Interfaces *Terminal renderer adapter*): the one interface behind which the terminal
// emulator library sits. The spike (M1) ran xterm.js and ghostty-web behind it; ghostty-web was discarded at the M1
// verdict (`spikes/terminal-probe/findings.md`, first failure: scrollback) and its adapter deleted. The `ghostty`
// kind stays in the seam so a maintained libghostty package can re-run the same spike without touching the tool.

export type RendererKind = 'xterm' | 'ghostty';
export type Acceleration = 'webgl' | 'dom' | 'canvas2d';

export interface TerminalTheme {
  background: string;
  foreground: string;
  cursor: string;
  cursorAccent: string;
  selectionBackground: string;
  ansi: readonly string[]; // exactly 16, ANSI order: black red green yellow blue magenta cyan white, then their bright variants
}

export interface TerminalFont {
  family: string;
  size: number;
  lineHeight: number;
}

export interface TerminalModes {
  alternateScreen: boolean;
  bracketedPaste: boolean;
  applicationCursorKeys: boolean;
  mouseTracking: 'none' | 'x10' | 'vt200' | 'drag' | 'any';
}

// Tests and the spike read the buffer through this, never through library internals.
export interface TerminalProbe {
  cols: number;
  rows: number;
  cursorX: number;
  cursorY: number; // relative to the viewport's base (the screen's top row is 0)
  line(row: number): string; // row counted from the top of the whole buffer (scrollback first)
  wrapped(row: number): boolean; // the row continues the one above it (a soft wrap), counted as `line`
  lineCount(): number;
  modes(): TerminalModes;
}

export interface TerminalRenderer {
  readonly kind: RendererKind;
  readonly element: HTMLElement; // the container it draws into; the owner mounts it
  readonly acceleration: Acceleration;
  // onParsed fires when the bytes are in the buffer. `replayed`: bytes a terminal has already shown, written to rebuild
  // it; the program's queries in them were answered then, so the renderer sends no reply to them (a person's input goes)
  write(data: Uint8Array | string, onParsed: () => void, replayed?: boolean): void;
  onData(cb: (input: string, byPerson: boolean) => void): () => void; // keystrokes, paste, mouse reports and terminal replies bound for the pty
  onWriteParsed(cb: () => void): () => void; // the screen may have changed
  onTitle(cb: (title: string) => void): () => void;
  onBell(cb: () => void): () => void;
  onAccelerationChange(cb: (a: Acceleration) => void): () => void;
  fit(): { cols: number; rows: number } | null; // measures the container; null when it has no size
  resize(cols: number, rows: number): void;
  focus(): void;
  blur(): void;
  clear(): void;
  reset(): void; // full emulator reset (buffers, modes, attributes)
  serialize(): string | null; // the emulator's state as a byte string that rebuilds it; null when the renderer cannot
  setTheme(theme: TerminalTheme): void;
  setFont(font: TerminalFont): void;
  setKeyFilter(filter: (ev: KeyboardEvent) => boolean): void; // true: the terminal consumes the key; false: the app gets it
  setLinkHandler(handler: (url: string, ev: MouseEvent) => void): void;
  hasSelection(): boolean;
  getSelection(): string;
  // UX wave U6b-5a (decision 6): what the viewport shows now (not the buffer's end), as `screenTextOf` reads its rows
  screenText(): string;
  selectAll(): void;
  paste(text: string): void;
  setVisible(visible: boolean): void; // acquire or release acceleration (Residue *WebGL policy*)
  simulateContextLoss?(): void; // test hook, xterm only: WEBGL_lose_context.loseContext()
  probe(): TerminalProbe;
  dispose(): void;
}

export interface RendererOptions {
  scrollback: number;
  theme: TerminalTheme;
  font: TerminalFont;
  webgl: boolean;
}

// Async because a WASM-backed candidate needs its module initialised; the adapter is loaded lazily so a page that
// never asks for one never pays for its bundle.
export async function createRenderer(kind: RendererKind, opts: RendererOptions): Promise<TerminalRenderer> {
  switch (kind) {
    case 'xterm':
      return (await import('./xterm')).createXtermRenderer(opts);
    case 'ghostty':
      throw new Error('ghostty-web was discarded at the M1 verdict (spikes/terminal-probe/findings.md); no adapter is installed');
  }
}

// UX wave U6b-5a (decision 6; Claude Desktop's reading of "what the screen shows", the viewport's rows and not the
// scrollback): the rows a viewport shows, each as the emulator holds it (not trimmed) and whether it continues the row
// above it, as text: a soft-wrapped line as one line, each line without its trailing spaces, no blank line at the start
// or the end. Pure; every renderer reads its screen through it.
export function screenTextOf(rows: readonly { text: string; wrapped?: boolean }[]): string {
  const lines: string[] = [];
  for (const row of rows) {
    if (row.wrapped && lines.length > 0) lines[lines.length - 1] += row.text;
    else lines.push(row.text);
  }
  const trimmed = lines.map((line) => line.replace(/ +$/, ''));
  let start = 0;
  let end = trimmed.length;
  while (start < end && trimmed[start] === '') start++;
  while (end > start && trimmed[end - 1] === '') end--;
  return trimmed.slice(start, end).join('\n');
}

// A theme in the sixteen-colour form both libraries take.
export function ansiNamed(theme: TerminalTheme): Record<string, string> {
  const names = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];
  const out: Record<string, string> = {};
  names.forEach((name, i) => {
    out[name] = theme.ansi[i]!;
    out[`bright${name[0]!.toUpperCase()}${name.slice(1)}`] = theme.ansi[i + 8]!;
  });
  return out;
}
