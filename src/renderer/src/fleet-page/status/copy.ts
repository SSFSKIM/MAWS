// The words of a session's status at the side of the Fleet page (docs/doperpowers/specs/2026-12-27-fleet-page-design.md,
// "A session's status, at the side"); those of its reply and its waits are the older ones (../../projects/copy.ts).
export const SIDE = {
  messages: 'New messages',
  last: 'Its last message',
  ago: (age: string) => (age === 'now' ? age : `${age} ago`),
  readAgo: (age: string) => (age === 'now' ? `${age}, read` : `${age} ago, read`),
  elsewhere: (machine: string) => `It runs on ${machine}, and messages from there are not listed here yet.`,
  unlisted: 'Its messages could not be read. MAWS tries again by itself.',

  stands: 'Where the work stands',
  written: (age: string) => `written ${age} ago`,
  said: (age: string) => `its own words, ${age} ago`,
  own: 'its own words',
  write: 'Write it',
  again: 'Write again',
  writing: 'Reading its conversation',
  failed: (why: string) => `It could not be written. ${why}`,
  nothing: 'Nothing is written yet.',
  noSubagents: 'No subagents',
  subagentsUnknown: 'Subagents not known',
} as const;
