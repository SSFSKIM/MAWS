// The plugin pane tool's words (R2; PaneTool.tsx): its title, the panel "+" group of open panes, the placeholder until
// the plugin draws (one line since the word cut, P511) and a pane whose session is at rest.
export const PANE_COPY = {
  title: 'Plugin pane',
  menu: 'Plugin panes',
  notDrawn: (plugin: string) => `${plugin} has not drawn here yet`,
  resting: 'Shows again when the session runs',
} as const;

// What a mod has said, or MAWS knows, of a place its mod drew nothing in (mod client repair, U3): each is the engine's or
// the mod's own words under a plain name, and none is offered where nobody said one.
export const REASON_COPY = {
  failed: (why: string) => `MAWS could not get its drawing: ${why}`,
  unreadable: 'What it drew is too large, or not a drawing MAWS can read',
  loadIssue: (level: 'error' | 'warning', message: string) => `${level === 'error' ? 'It failed to load' : 'It warned while loading'}${message === '' ? '' : `: ${message}`}`,
  log: (text: string) => `Its last log line: ${text}`,
  band: (why: string) => `A mod’s drawing here failed: ${why}`,
} as const;

// A mod's own live drawing (U5; client-instance.ts), when it is not there
export const CLIENT_COPY = {
  ended: (plugin: string, reason: string) => `${plugin}’s live drawing stopped: ${reason}`,
  asleep: (plugin: string) => `${plugin}’s live drawing runs again when the session starts`,
  noCode: 'the mod has no code loaded for it',
  undrawable: 'it drew what MAWS cannot draw',
  tooMany: 'too many mods draw live in this window',
} as const;

// An act on the drawing of a session at rest (U3; wake.ts)
const DONE = { press: 'pressed', submit: 'sent', pick: 'picked', type: 'sent' } as const;
export const WAKE_COPY = {
  starting: 'Starting…',
  notDone: (act: keyof typeof DONE, why: string) => `Nothing was ${DONE[act]}. ${why}`,
  late: 'The session did not start in time',
  stopped: 'The session stopped again',
  unreached: 'The session could not be reached',
  gone: 'The mod has drawn this differently since the session started',
  paneGone: (plugin: string) => `${plugin} has not opened this pane again`,
  first: 'What was typed before it did not arrive',
  wentOn: 'You went on typing elsewhere',
  retype: 'The field has changed since the session started, so type it again',
  unknown: (act: keyof typeof DONE) => `It is not known whether that was ${DONE[act]}: the session did not answer`,
} as const;
