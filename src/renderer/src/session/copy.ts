// The held session's line (docs/doperpowers/specs/2026-11-16-word-cut-design.md, C128), kept here as the spec's build
// constraint asks.
export const HOLDER_NOTICE = {
  terminal: 'Live in Terminal · read-only',
  backgroundJob: 'Live as background job · read-only',
  pid: (pid: number) => `pid ${pid}`, // not drawn at rest: the line's tooltip and description
};

// A restored tab whose session is not read yet.
export const LOADING_SESSION = 'Loading session…';

// What waits in a session whose Mac is offline (the hosted store's H8), beside the sheet's own words and the phase's.
export const OFFLINE = {
  session: (mac: string) => `A session on ${mac}`, // one nothing lists, whose only name is its question
  request: (mac: string) => `It can be answered once ${mac} is back.`,
  other: (mac: string) => `It can go on once ${mac} is back.`, // an error, an interrupted turn
  task: (mac: string) => `It can be opened once ${mac} is back.`,
  beside: (n: number) => (n === 1 ? 'Its question is open beside this.' : 'Its questions are open beside this.'),
  unseen: (mac: string) => `It waits for you. What it asks shows once ${mac} is back.`,
} as const;
