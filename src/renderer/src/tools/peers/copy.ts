// The Peers tool's words (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md, Interfaces → Copy; R8, R11), after
// the word cut's pattern (docs/doperpowers/specs/2026-11-16-word-cut-design.md). The drill-in's and the input's are M3's;
// a wake's are M4's.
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
  reading: 'Reading the peers of this session', // the list before its first answer
  empty: 'No peer sessions',
  emptyDetail: 'Sessions this one starts are listed here, and the session that started it.',
  returns: 'Its peers are listed again when it is back.', // its machine is away, and the listing names none
  withheld: 'Started by a session not shared with you',
  failed: 'Peers could not be read',
  tryAgain: 'Try again',
  tooOld: 'Peers needs a newer sminos',
  unreached: 'MAWS could not reach the listing.', // a `peers.list` the window's client could not have answered
  // M3: the drill-in and its input
  back: '‹ Peers',
  goToSession: 'Go to session',
  tabRestarts: 'Typing in its tab restarts it in MAWS, which runs it from then on', // beside Go to session, a stopped thread of this Mac
  openInItsTab: 'Open in its tab', // a tab of the peer is open in this window
  goToTab: 'Go to tab',
  input: (alias: string) => `Message ${alias}`,
  inputToWake: (alias: string) => `Message ${alias} to wake it`, // M4: the input, a stopped thread of this Mac
  send: 'Send',
  stop: 'Stop',
  stopping: 'Stopping…', // the Stop while one is out past 300 ms, as the tab's
  stoppedCommand: 'Stopped. Send a message to wake it, then run the command', // a command typed to a stopped thread of this Mac
  stoppedOn: (machine: string) => `Stopped on ${machine}`, // the input's place, a stopped thread of another machine
  notSent: 'The message was not sent', // a refusal that named no reason
  tooLong: 'The message is longer than sminos takes (64 KiB); shorten it to send it', // M4: a wake's message past sminos's bound
  held: 'Held: delivered when it next runs',
  recorded: 'Recorded: sminos delivers it', // M4: a wake's message sminos recorded, until its receipt is seen
  discard: 'Discard', // an unknown message's line
  mayBeOnItsWay: 'It may already be on its way',
  sendAgain: 'Send again',
  dismiss: 'Dismiss',
} as const;
