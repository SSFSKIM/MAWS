// The Peers tool's words (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md, Interfaces → Copy; R8, R11), after
// the word cut's pattern (docs/doperpowers/specs/2026-11-16-word-cut-design.md). The drill-in's and the input's words are
// M3's and M4's.
export const PEERS_COPY = {
  title: 'Peers', // the tool, its tab and its menu rows
  noSession: 'Open a session to see its peers', // a pinned tab while no session is shown, as the agent tools say it
  startedBy: 'Started by',
  started: (n: number) => `Started · ${n}`,
  ended: (n: number) => `Ended · ${n}`,
  unnamed: 'Unnamed session', // a row sminos printed with no alias
  working: 'Working',
  stopped: 'Stopped',
  // a peer whose listing or digest reads waiting while this window holds no request of it to name
  needsYou: 'Needs you',
  under: (n: number) => `(+${n})`, // a row's disclosure, closed
  underLabel: (n: number, alias: string) => (n > 0 ? `${n} ${n === 1 ? 'session' : 'sessions'} started by ${alias}` : `Sessions started by ${alias}`),
  showMore: (n: number) => `${n} more`, // as the Agents lists say it (the word cut, T174)
  empty: 'No peer sessions',
  withheld: 'Started by a session not shared with you',
  failed: 'Peers could not be read',
  tryAgain: 'Try again',
  tooOld: 'Peers needs a newer sminos',
  unreached: 'MAWS could not reach the listing.', // a `peers.list` the window's client could not have answered
} as const;
