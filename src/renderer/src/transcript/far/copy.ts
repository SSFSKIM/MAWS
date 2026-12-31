// What the way to a place says (RW10 P2, P4, P5, P9), in the spec's words.
import type { PlaceGone } from '@shared/graph/history-place';

/** Why a place came to nothing: the host's reasons, and the window's own. */
export type NoPlace = PlaceGone['why'] | 'unavailable' | 'moved-on' | 'elsewhere' | 'older' | 'no-maws' | 'agent';

/** A machine's name inside a sentence. */
const inside = (machine: string): string => (machine === 'This Mac' ? 'this Mac' : machine);

export const FAR = {
  heading: 'Earlier in this conversation',
  headingOther: 'From this session’s earlier conversation',
  headingAgent: (name: string | null) => (name === null ? 'Subagent, as it was' : `Subagent · ${name}`),
  headingEnded: (title: string | null) => title ?? 'Conversation',
  tab: 'Conversation', // to be read, in a tab of its own
  on: (machine: string) => `on ${inside(machine)}`,
  ended: (when: string | null, machine: string) => (when === null ? `Ended · on ${inside(machine)}` : `Ended ${when} · on ${inside(machine)}`),
  goesOnAt: (machine: string) => `It can go on in a terminal on ${inside(machine)}, in its folder`,
  openSession: 'Open the session',
  back: 'Back to now',
  backToConversation: 'Back to the conversation',
  newMessages: 'New messages',
  waiting: 'Waiting for you',
  startedOver: 'This session started over here',
  goesOn: 'The conversation goes on now',
  away: (words: string) => `${words}. This goes on once it answers.`, // `words`: the machine's own, of its link
  loading: 'Loading…',
  finding: (share: number | null) => `Finding the message${share === null ? '…' : ` · ${Math.round(share * 100)}%`}`,
  findingAway: (machine: string) => `Finding the message · waiting for ${inside(machine)}`,
  cancel: 'Cancel',
  open: 'Open',
  dismiss: 'Dismiss',
  close: 'Close',
} as const;

export function noPlaceWords(why: NoPlace, machine: string): string {
  switch (why) {
    case 'rewound': return 'This message was taken back. It isn’t in this conversation any more.';
    case 'replaced': return 'This message was replaced by a later one.';
    case 'absent': return 'This message isn’t in this conversation any more.';
    case 'not-here': return 'This message isn’t in this session’s present conversation.';
    case 'cleaned': return `This conversation’s history is no longer kept on ${inside(machine)}.`;
    case 'moved-on': return 'This session has started over since. The message is in its earlier conversation.';
    case 'elsewhere': return 'This conversation has moved.';
    case 'older': return `${machine} needs a newer MAWS for this.`;
    case 'no-maws': return `MAWS isn’t running on ${inside(machine)}, so its conversations can’t be read from here.`;
    case 'agent': return 'This subagent’s transcript can’t be opened.';
    case 'unavailable': return 'This conversation can’t be opened.';
  }
}
