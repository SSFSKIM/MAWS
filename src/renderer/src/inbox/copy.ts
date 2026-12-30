// The words of what waits for the person and what was said to them (docs/doperpowers/specs/2026-12-25-inbox-design.md), in
// the voice of the pages beside it. A question's are the sheet's own (../sheet/copy.ts), a task's the board's
// (../task-board/copy.ts).
const counted = (n: number, one: string, many: string) => (n === 1 ? one : many);

export const INBOX = {
  unread: (n: number) => `${n} unread ${counted(n, 'message', 'messages')}`, // for a reader that does not see the pill
  projects: 'Projects',
  all: 'All projects',
  // the messages
  readAll: 'Mark all read',
  inside: (n: number) => `${n} more from inside teams`,
  insideRead: 'Earlier from inside teams', // with none of them unread
  earlier: 'Show earlier',
  older: 'Show older',
  noMessages: 'No messages in the last 30 days.',
  unreadMessages: 'Messages could not be read. Trying again.',
  answerThere: 'Answer it under Questions',
  stillOpen: 'Waiting for your answer', // a question told in a message that is not on the list to be answered
  noRecord: 'MAWS has no record of this session.',
  // the questions
  asking: 'Sessions that ask',
  askers: 'All', // back to them, where there is no room for both
  openSession: (title: string) => `Open ${title}`,
  openAsker: 'Open session',
  open: 'Open',
  session: 'Untitled session',
  waits: 'Waiting for you',
  waiting: (n: number) => `${n} waiting`,
  notArrived: 'Not sent',
  inTerminal: 'It asks something in its terminal',
  more: (n: number) => `and ${n} more`,
  notSent: 'These words were not sent.',
  answeredDraft: 'The session took an earlier answer. These words were not sent.',
  dismissedDraft: 'Dismissed. These words were not sent.',
  unsureAnswer: 'The session may have taken your answer.',
  unsureDismissal: 'The session may have dismissed the question.',
  notTaken: 'The session did not take it.',
  settled: { questions: 'Answered', stopped: 'Settled' },
  noQuestions: 'No question waits for you.',
  noneYet: 'No questions here yet.', // while a machine is silent, before its name and what is said of it,
  maybeThere: ', so one may be waiting there.', // and after
  reading: 'Still reading what waits for you.',
  away: (n: number, mac: string, doing: string | null) => `${n} more ${counted(n, 'waits', 'wait')} on ${mac}, which ${doing === null ? 'doesn’t answer' : `is ${doing}`}.`, // `doing`: "being updated" (@shared/machine/condition's UnderWay)
} as const;
