// Every sentence the panel host shows (C8a execution document, Interfaces *Copy*; the exact strings are decisions).
// M2 adds the summary's section copy here.
import type { TerminalStanding } from '@shared/ipc/schema/remote';

export const COPY = {
  add: 'Add a tool',
  addNoSession: 'Open a session to add a tool',
  // ticket 815: why the surface row's glyphs are greyed
  toolNoSession: 'Open a session to use this tool',
  cardsNoSession: 'Select a session’s tab to show its cards',
  noTools: 'No tools registered yet',
  allOpen: 'Every tool is already open here', // every registered tool is single-instance and has a tab in the shown scope
  footer: 'Tools stay with this session. Pin a tab to keep it with you as you switch.',
  pin: (title: string) => `Pin ${title}`,
  unpin: (title: string) => `Unpin ${title}`,
  close: (title: string) => `Close ${title}`,
  // the word cut (P11): a tab glyph's tooltip is its verb alone; its accessible name above keeps the tab's title
  pinTip: 'Pin',
  unpinTip: 'Unpin',
  closeTip: 'Close',
  // session tabs: what a pin on a tab says
  pinnedTip: 'Shown in every session',
  pinnedFirst: 'Pinned: stays at the front of its row',
  // the menu of a tab pinned before session tabs
  unpinTab: 'Unpin tab',
  // UX wave U8b (its execution document, Interfaces §F): the control at the strip's right end, and an icon's context menu
  hideColumn: 'Hide side column',
  hideSurface: 'Hide surface',
  // M3: a tab's menu, and the bar between the two groups
  moveBelow: 'Move below',
  moveAbove: 'Move above',
  resizeGroups: 'Resize groups',
} as const;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// The summary card (Interfaces *Copy*).
export const SUMMARY_COPY = {
  title: 'Session overview',
  sections: { environment: 'Environment', push: 'Push state', subagents: 'Agents', background: 'Background' /* UX wave U8b (M8): the card takes the tool's name; the word cut (P66, P72) */, sources: 'Sources', plugins: 'Plugins' /* R1 */, artifacts: 'Artifacts' /* E2's Deliverables; P3-L M6b */ },
  // Environment
  movedFrom: (name: string) => `moved from ${name}`, // UX wave U8c-2 (§H): the launch folder's last segment, while the agent works elsewhere
  branch: (branch: string) => `⎇ ${branch}`,
  detached: (head: string) => `detached at ${head.slice(0, 7)}`,
  notRepository: 'Not a git repository',
  gitUnavailable: 'Git unavailable',
  pending: '…', // git has not answered yet; the change line while its diff has not
  cardFailed: (card: string) => `${card} could not be shown`, // a card that threw while drawing (CardBoundary)
  clean: 'Clean',
  // the word cut (P36): the change line is its counts and its files, "+12 −3 · 4 files"; the untracked and binary counts
  // are its tooltip, "2 untracked · 1 binary" (empty when there are none)
  files: (files: number) => `· ${plural(files, 'file')}`,
  uncounted: (untracked: number, binary: number) => [untracked > 0 && `${untracked} untracked`, binary > 0 && `${binary} binary`].filter(Boolean).join(' · '),
  changeUnavailable: 'Change unavailable',
  modelUnknown: 'model unknown', // W9 (H4): the row names the model by its alias (`<alias> <effort>`, the composer chip's words)
  sessionInfo: 'Session info',
  openChanges: 'Open changes', // UX wave U8b (l5-code-16): the change line's accessible name; its counts are its description
  // Push state
  notPushed: 'Not pushed',
  ahead: (n: number, upstream: string) => `${n} ahead of ${upstream}`,
  upToDate: (upstream: string) => `Up to date with ${upstream}`,
  behind: (n: number) => ` · ${n} behind`,
  behindOnly: (n: number, upstream: string) => `${n} behind ${upstream}`, // nothing ahead (the word cut: the ↓N mark's name)
  // the word cut (P39): the push row's marks, "↑2 ↓1"; the sentences above are their name and tooltip
  aheadMark: (n: number) => `↑${n}`,
  behindMark: (n: number) => `↓${n}`,
  openOnGitHub: 'Open on GitHub',
  // E6 start: the push-state row's PR line (E6 execution document, Design §6) and the push text that opens the tool
  openSourceControl: 'Open Source control',
  prUntrusted: 'Trust this folder to see PR state',
  ghMissing: 'GitHub CLI not installed',
  ghUnsure: { shell: 'MAWS is still reading your shell’s settings', gh: 'GitHub CLI not answering yet' },
  install: 'Install',
  ghSignedOut: 'GitHub CLI not signed in',
  signIn: 'Sign in',
  noPr: (branch: string) => `No PR for ${branch}`,
  prNumber: (n: number) => `PR #${n}`,
  prState: { open: 'Open', draft: 'Draft', merged: 'Merged', closed: 'Closed' },
  reviewDecision: { APPROVED: 'Approved', CHANGES_REQUESTED: 'Changes requested' } as Record<string, string | undefined>,
  // gh's buckets in the order the line counts them
  checkBuckets: [['pass', 'passed'], ['fail', 'failed'], ['cancel', 'cancelled'], ['pending', 'pending'], ['skipping', 'skipped']] as const,
  noChecks: 'No checks reported yet',
  checksUnavailable: 'Checks unavailable',
  prUnavailable: (reason: string) => `PR state unavailable · ${reason}`,
  refreshPrState: 'Refresh PR state',
  checkedAt: (time: string) => `Checked ${time}`,
  // E6 end
  // UX wave U8b (M8; its execution document, Interfaces §F): the two cards for running work, their heading's count, the
  // overflow that opens the panel and the tail that opens its Done
  count: (n: number, words: string) => `${n} ${words}`, // a heading's or the line's count: "3 running"
  running: (n: number) => `${n} running`, // the word cut (P67): the heading's bare count's meaning, its name and tooltip
  more: (n: number) => `${n} more`,
  finished: (n: number) => `${n} finished`,
  // The owner's decision (2026-12-06): the card of another machine's session that runs outside MAWS (a listed lane A row,
  // no record here), its title, its facts' labels and the line that says why it holds no more
  listedCard: 'Session',
  listedMachine: 'Machine',
  listedProject: 'Project',
  listedState: 'State',
  machineAt: (machine: string, short: string | null) => (short === null ? machine : `${machine} · ${short}`), // the Environment card's machine row says it so too
  runsOutside: (machine: string) => `Runs outside MAWS on ${machine}, so this window holds no record of it.`,
  // 2026-12-23: why its machine gave no record of it (`useTerminalStanding`); a held one draws the cards instead
  noRecord: {
    reading: (machine: string) => `Reading its details from ${machine}.`,
    away: (machine: string) => `Its details come back when ${machine} does.`,
    'too-old': (machine: string) => `MAWS on ${machine} is too old to send this session’s files, changes and steps. Update it there to see them here.`,
    'no-access': (machine: string) => `You can’t see this session’s files on ${machine}.`,
    'not-known': (machine: string) => `MAWS on ${machine} has not found this session yet.`,
    failed: (machine: string) => `${machine} could not say which files this session works in. Asking again.`,
  } satisfies Record<Exclude<TerminalStanding, 'held'>, (machine: string) => string>,
  // Sources
  noSources: 'No sources yet',
  openSession: 'Open the session to list its sources',
  loading: 'Loading…',
  sourcesUnavailable: 'Sources unavailable', // the transcript's hydration failed (C6's phase 'failed')
  sourceOnly: 'Source only', // the word cut (P58): a connector tool row's tooltip
  // Plugins (E8 D-9): the plugins the session loaded, beside Reload plugins and Reload skills
  pluginsLoaded: (n: number) => plural(n, 'plugin'), // the word cut (P65): "3 plugins", its age only when it is not now
  // the word cut (P63): the Connectors card's two buttons, the first named in full; greyed, each says why
  manage: 'Manage…',
  manageName: 'Manage connectors…', // the accessible name the shorter label stands for
  pluginsButton: 'Plugins…',
  manageUnavailable: 'Open the session to manage its connectors',
  pluginsUnavailable: 'Open the session to manage its plugins',
} as const;

// The cards that say how a session goes, and the line over a tab that stands for them
// (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md).
export const CARDS_COPY = {
  now: {
    title: 'Now',
    step: (at: number, of: number, what: string) => `Step ${at} of ${of}: ${what}`,
    steps: (done: number, of: number) => (done === of ? `${plural(of, 'step')} done` : `${done} of ${plural(of, 'step')} done`),
    openSteps: 'Open the steps',
    told: (when: string) => `Told you ${when}`,
    last: (when: string | null) => (when === null ? 'Its last line' : `Its last line, ${when}`),
    at: (clock: string) => `at ${clock}`,
    goTo: 'Go to it in the conversation',
    ended: (ago: string, took: string | null) => (took === null ? ago : `${ago} · took ${took}`),
    silent: 'That terminal does not say whether it is working.',
    reading: 'Reading the conversation',
    unread: 'The conversation could not be read',
    returns: 'This card is current again when it is back.',
  },
  agents: {
    title: 'Agents',
    running: 'running',
    waiting: 'waiting',
    done: 'done',
    failed: 'failed',
    failedEarlier: 'failed earlier',
    moreDone: (n: number) => `${n} more done`,
    failedNow: 'Failed',
    under: (n: number) => `+${n}`,
    openAll: 'Open every branch',
    closeAll: 'Close every branch',
    couldNot: 'The agents could not be read',
  },
  made: {
    title: 'Made',
    earlier: (n: number) => `${n} earlier`,
    reading: 'Reading what it made',
    couldNot: 'The list could not be read',
  },
  pulls: {
    title: 'Pull requests',
    open: 'open',
    reading: 'Reading the pull requests',
    couldNot: 'They could not be read',
    asOf: (clock: string, why: string) => `As of ${clock}. ${why}`,
    finished: (merged: number, closed: number) => [merged > 0 && `${merged} merged`, closed > 0 && `${closed} closed`].filter(Boolean).join(' · '),
    unread: 'not read',
  },
  background: {
    title: 'Background',
    running: 'running',
    scheduled: 'scheduled',
    failed: 'failed',
    finished: (n: number, failed: number) => [n > failed ? `${n - failed} finished` : null, failed > 0 ? `${failed} failed earlier` : null].filter((part) => part !== null).join(', '),
    more: (n: number) => `${n} more`,
    ended: 'finished',
    atRest: 'at rest',
    retry: 'Try again',
    stop: 'Stop',
    stopping: 'Stopping',
    stopName: (what: string) => `Stop ${what}`,
    next: (when: string) => `next ${when}`,
    withSession: 'when it opens',
    failedWord: 'failed',
    output: (what: string) => `Last output of ${what}`,
    readingOutput: 'Reading its output',
    noOutput: 'No output yet',
    outputGone: 'Its output file is gone.',
    noPath: 'It has not said where its output goes yet.',
    couldNotOutput: 'The output could not be read',
    whole: 'Open all of it',
    details: 'Open its details',
    prompt: 'Prompt',
    on: (name: string, machine: string) => `${name} on ${machine}`,
  },
  environment: {
    words: { subject: 'Folder and branch', open: 'Open a session to see where it works', none: 'It was started outside any folder, so there is no branch.' },
    returns: 'Its branch and changes are read again when it is back.',
    reading: 'Reading the branch',
    gitFailed: 'Git could not be read',
  },
  limits: {
    session: '5-hour limit',
    weekly: 'Weekly limit',
    model: (model: string) => `${model} weekly limit`,
    used: (percent: number, resets: string | null) => `${percent}% used${resets === null ? '' : ` · resets ${resets}`}`,
  },
  connectors: {
    broken: (name: string, words: string) => `${name}: ${words}`,
    reconnect: 'Reconnect',
    reconnecting: 'Reconnecting',
    signIn: 'Sign in…',
  },
  line: {
    label: 'How this session goes',
    open: 'Show its cards',
    wait: (n: number) => plural(n, 'thing waits for you', 'things wait for you'),
    agents: (n: number) => plural(n, 'agent'),
    running: (n: number) => `${n} running`,
    failed: (n: number) => `${n} failed`,
    dialog: 'Session cards',
  },
} as const;

// A tab or a summary button whose tool the host has no registration for: a restored tab before its tool registers, or a
// tool id no build registers any more.
export const unavailable = (toolId: string): string => `${toolId} is not available`;
