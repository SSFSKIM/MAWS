// A terminal nobody sees draws nothing: the one path by which xterm.js 6.0.0 still does (ticket 1049). Its render service
// pauses while the screen is not in view, and holds every refresh until it is again; but each scroll also re-announces
// the selection, on an animation frame, and `RenderService.handleSelectionChanged` passes that to the renderer paused or
// not. The DOM renderer, which a hidden terminal has, then rebuilds every row, and measures every character of it, as a
// width measured outside the page is 0 and never cached: 93% of the page's script at ten hidden terminals writing
// twenty lines a second each.
//
// While paused, the announcement is held as xterm holds one that comes with a new renderer: the state kept, a selection
// and a full refresh owed, both paid when the screen is in view. Like `scroll-up.ts`, against the exact pin's internals,
// checked for shape: on another xterm its own behaviour stands. Reported upstream as xterm.js issue 6208, open as of
// December 2026: an xterm bump checks whether that is fixed, and this file goes when it is.

interface RenderService {
  _isPaused: boolean;
  _needsSelectionRefresh: boolean;
  _selectionState: { start: unknown; end: unknown; columnSelectMode: boolean };
  handleSelectionChanged(start: unknown, end: unknown, columnSelectMode: boolean): void;
  refreshRows(start: number, end: number): void;
}

function renderServiceOf(terminal: object): RenderService | null {
  const service = (terminal as { _core?: { _renderService?: Partial<RenderService> } })._core?._renderService;
  if (typeof service?._isPaused !== 'boolean' || typeof service._needsSelectionRefresh !== 'boolean' || typeof service._selectionState !== 'object') return null;
  if (typeof service.handleSelectionChanged !== 'function' || typeof service.refreshRows !== 'function') return null;
  return service as RenderService;
}

// On an opened terminal; returns false (and warns, naming `version`) when the internals are not there.
export function holdSelectionWhilePaused(terminal: { readonly rows: number }, version: string): boolean {
  const service = renderServiceOf(terminal);
  if (!service) {
    console.warn(`[terminal] xterm ${version}: the render service is not laid out as 6.0.0's; a hidden terminal draws its rows at every scroll`);
    return false;
  }
  const announce = service.handleSelectionChanged.bind(service);
  service.handleSelectionChanged = (start, end, columnSelectMode) => {
    if (!service._isPaused) return announce(start, end, columnSelectMode);
    Object.assign(service._selectionState, { start, end, columnSelectMode });
    service._needsSelectionRefresh = true;
    service.refreshRows(0, terminal.rows - 1); // paused: it only notes that a full refresh is owed
  };
  return true;
}
