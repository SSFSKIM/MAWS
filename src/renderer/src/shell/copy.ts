// The words of a session's space (docs/doperpowers/specs/2026-12-22-session-tabs-design.md): its two places, the moves
// between them, and another session as a tab.
export const SPACE_COPY = {
  mainSpace: 'Main space',
  rightSidebar: 'Right sidebar',
  split: 'Open beside',
  toMain: 'Move to main space',
  toSide: 'Move to right sidebar',
  everywhere: 'Show in every session',
  onlyHere: 'Keep only in this session',
  goTo: 'Go to session',
  openMain: 'Open here, in the main space',
  openSide: 'Open here, in the right sidebar',
  otherSession: 'Another session',
  noOtherSession: 'No other session',
  close: 'Close',
  recent: 'Recent sessions',
  chatStays: 'The chat always stays',
  // refusals
  alone: 'Open something else first, so the main space is not empty',
  closing: 'The tab is closing',
  loading: 'Loading…',
  gone: 'The tab is no longer open',
  holdsFile: 'A file belongs to its session',
  // what opened in a session that is not on screen
  openedIn: (title: string) => `Opened in ${title}`,
} as const;
