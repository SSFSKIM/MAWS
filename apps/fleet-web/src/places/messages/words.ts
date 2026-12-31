// The hosted Messages page's own words; what it shares with the local page is src/renderer/src/messages/words.ts.
import type { ReplyStanding } from '@shared/fleet/standing';
import { causeOf, ENDS } from '../../../../../src/renderer/src/fleet/copy';

export const HOSTED = {
  back: 'All projects',
  none: 'No messages yet',
  noneNote: 'What a session on any machine tells you appears here, once that machine sends its messages to Fleet.',
  older: (macs: string) => `Older messages are on ${macs}.`,
  off: (mac: string) => `${mac} does not send its messages to Fleet, so they are not here.`,
  gone: (mac: string) => `${mac} is not shown: not heard from for 30 days. It is shown again once ${mac} is on and online.`,
  toSheet: 'Answer it',
  answerOn: (mac: string) => `Answer it on ${mac}.`,
  replyOn: (mac: string) => `Its words are on ${mac}.`,
  cancel: 'Cancel',
  sendAgain: 'Send again',
  rewrite: 'Edit and send again',
  dismiss: 'Dismiss',
  moved: (from: string, to: string) => (from === to ? 'Your reply still goes to the session as it was when you began it. This message’s session has changed since.' : `Your reply still goes to ${from}, as when you began it. This message’s session is ${to} now.`),
  notMarked: (why: string) => `Not marked read. ${why}`,
  notCancelled: (why: string) => `Not cancelled. ${why}`,
  // A file a message links, which its Mac sends as it is opened
  getting: (mac: string) => `Getting it from ${mac}…`,
  away: (mac: string) => `${mac} can’t be reached just now. A file opens only while ${mac} is on and online.`,
  large: (mac: string) => `This file is too large to open here. Open it on ${mac}.`,
  unsendable: 'This message’s session cannot be replied to from here.',
} as const;

/** What a reply no head lists yet says under its message: where it is, or what the door answered; never that it arrived. */
export function sentWords(standing: ReplyStanding, mac: string): string {
  switch (standing.is) {
    case 'unknown':
      return 'Your reply may not have arrived. Sending it again is safe: it arrives once.';
    case 'waiting':
      return standing.handed ? `${mac} has your reply` : `Waiting for ${mac}`;
    case 'cancelled':
      return 'Cancelled';
    case 'ended':
      return `${mac} did not confirm your reply: ${ENDS[standing.end]}.`;
    case 'machine-refused':
      return `${mac} refused your reply: ${causeOf(standing.refusal, standing.detail, mac)}. It may have arrived before that, so check the session before you send it again.`;
    case 'unreadable':
      return `${mac} answered in words this page cannot read.`;
    case 'answered': {
      const { verdict } = standing;
      if (verdict.verdict === 'refused') return `Not sent. ${verdict.words}`;
      return verdict.delivery === 'held' ? `You replied. Held: ${verdict.words}` : 'You replied';
    }
  }
}
