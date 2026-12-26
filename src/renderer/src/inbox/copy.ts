// The Inbox's words (docs/doperpowers/specs/2026-12-25-inbox-design.md), in the voice of the pages beside it. A question's
// are the sheet's own (../sheet/copy.ts), a task's the board's (../task-board/copy.ts).
import type { Kind } from './model';

const counted = (n: number, one: string, many: string) => (n === 1 ? one : many);

export const INBOX = {
  row: 'Inbox',
  // what the row's two numbers say, for a reader that sees neither the tone nor the pill
  waiting: (n: number) => `${n} waiting for you`,
  unread: (n: number) => `${n} unread ${counted(n, 'message', 'messages')}`,
  projects: 'Projects',
  all: 'All projects',
  kinds: { all: 'All', messages: 'Messages', questions: 'Questions', tasks: 'Tasks' } satisfies Record<Kind, string>,
  kindsName: 'Show',
  readAll: 'Mark all read',
  waits: 'Waiting for you',
  messages: 'Messages',
  unreadNote: (n: number) => `${n} unread`,
  blocking: 'Blocking',
  open: 'Open',
  openSession: (title: string) => `Open ${title}`,
  openTask: (title: string) => `Open the task: ${title}`,
  session: 'Untitled session',
  inTerminal: 'It asks something in its terminal',
  more: (n: number) => `and ${n} more`,
  moreTasks: (n: number) => `Show ${n} more tasks`, // never one
  notSent: 'These words were not sent.',
  answeredDraft: 'The session took an earlier answer. These words were not sent.',
  dismissedDraft: 'Dismissed. These words were not sent.',
  unsureAnswer: 'The session may have taken your answer.',
  unsureDismissal: 'The session may have dismissed the question.',
  notTaken: 'The session did not take it.',
  settled: { questions: 'Answered', stopped: 'Settled', task: 'Closed' },
  answerAbove: 'Answer it above',
  answerThere: 'Answer it under Questions',
  stillOpen: 'Waiting for your answer', // a question told in a message that is not on the list to be answered
  noRecord: 'MAWS has no record of this session.',
  allTasks: 'All tasks', // the ways back, from a task's card
  back: 'Back',
  // nothing to show
  nothing: 'Nothing waits for you, and nothing is unread.',
  noMessages: 'No messages in the last 30 days.',
  noQuestions: 'No question waits for you.',
  // what could not be read
  reading: 'Still reading what waits for you.',
  unreadMessages: 'Messages could not be read. Trying again.',
  unreadTasks: 'Tasks could not be read. Trying again.',
  away: (n: number, mac: string) => `${n} more ${counted(n, 'waits', 'wait')} on ${mac}, which is offline.`,
  older: 'Show older',
} as const;
