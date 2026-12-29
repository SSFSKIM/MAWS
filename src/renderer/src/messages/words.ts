// The words of a message, wherever it is listed (./Message.tsx), and of the page that lists them by project
// (./MessagesView.tsx).
export const MESSAGE = {
  unread: 'Unread',
  question: 'Question',
  yourAnswer: 'You answered',
  untitled: 'Untitled session',
  coming: 'Loading this message',
  reply: 'Reply',
  replyTo: (title: string) => `Reply to ${title}`,
  replyPlaceholder: 'Reply to this session',
  replied: 'You replied',
  replyUnsure: 'Your reply may not have arrived',
  replyFailed: 'Your reply was not delivered',
  // where nothing here says who wrote it
  someReplied: 'Replied',
  someReplyUnsure: 'A reply may not have arrived',
  someReplyFailed: 'A reply was not delivered',
  sendAgain: 'Send again',
  send: 'Send',
  sending: 'Sending…',
  cancel: 'Cancel',
  notSent: (why: string) => `Not sent. ${why}`,
  noAnswer: 'MAWS did not hear back, so this may have been sent. Sending again is safe: it arrives once.',
  noAnswerChanged: 'MAWS did not hear back, so your first words may have been sent. These would go as a second reply.',
  held: (why: string) => `Held: ${why}`,
} as const;

export const MESSAGES = {
  projects: 'Projects',
  noProject: 'No project', // the sessions that belong to none
  unread: 'Unread',
  all: 'All',
  count: (n: number) => `${n} unread`,
  readAll: 'Mark all read',
  older: 'Show older',
  choose: 'Choose a project.',
  allRead: 'Nothing unread here',
  noneHere: 'No messages from this project in the last 30 days',
} as const;
