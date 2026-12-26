// The words of a message, wherever it is listed (./Message.tsx).
export const MESSAGE = {
  unread: 'Unread',
  question: 'Question',
  yourAnswer: 'You answered',
  untitled: 'Untitled session',
  reply: 'Reply',
  replyTo: (title: string) => `Reply to ${title}`,
  replyPlaceholder: 'Reply to this session',
  replied: 'You replied',
  send: 'Send',
  sending: 'Sending…',
  cancel: 'Cancel',
  notSent: (why: string) => `Not sent. ${why}`,
  noAnswer: 'MAWS did not hear back, so this may have been sent. Sending again is safe: it arrives once.',
  held: (why: string) => `Held: ${why}`,
  mayNotHaveArrived: 'This may not have arrived.',
} as const;
