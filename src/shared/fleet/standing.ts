// Where one of the owner's channel acts and replies stands (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md,
// G9 and G10; the composite's D11 and V4): a press's fate, then the door's verdict, then, for a channel act the door
// answered `pending`, the request that verdict names in the channel's merged record. Pure; the words are the package's.
//
// A request the copy no longer lists is unknown, never "not carried out": from set 3 `channel show` stops listing one
// past its lifetime whatever became of it (V4). A press of unknown arrival is D11's: its key is kept and only the same
// bytes are offered again.
import type { PressEnd, PressRefusal } from 'org-protocol';
import { isWordsVerdict, type WordsVerdict } from '@shared/message-store/reply';
import { isActLine, isActVerdict, type ActLine } from './acts';
import type { FleetPress } from './parts';
import type { ChannelBody } from './records';

/** What every press can be before a door's word: sent and not yet answered, or answered by the hub or the machine. */
export type PressPhase =
  | { is: 'unknown' } // sent with no answer, and not found by its key (D11)
  | { is: 'waiting'; handed: boolean }
  | { is: 'cancelled' }
  | { is: 'ended'; end: Exclude<PressEnd, 'cancelled'> }
  | { is: 'machine-refused'; refusal: PressRefusal; detail: string | null };

export type ActStanding =
  | PressPhase
  | { is: 'applied' }
  | { is: 'refused'; words: string } // the door's own refusal, in sminos's words
  | { is: 'pending' } // the request is written and not carried out yet
  | { is: 'superseded' }
  | { is: 'request-refused'; reason: string | null } // the request settled refused at the thread's machine
  | { is: 'not-carried'; why: 'duplicate' | 'withheld' } // settled, carried by no Mac: another request took its id, or its target never read it
  | { is: 'aged-out' } // pending, and the copy no longer lists its request: unknown
  | { is: 'unreadable' }; // a receipt that is no verdict of the set

export type ReplyStanding = PressPhase | { is: 'answered'; verdict: WordsVerdict; at: string } | { is: 'unreadable' };

function phase(press: Pick<FleetPress, 'standing'>): PressPhase | null {
  const { standing } = press;
  switch (standing.state) {
    case 'unknown':
      return { is: 'unknown' };
    case 'waiting':
      return { is: 'waiting', handed: false };
    case 'handed':
      return { is: 'waiting', handed: true };
  }
  if ('end' in standing) return standing.end === 'cancelled' ? { is: 'cancelled' } : { is: 'ended', end: standing.end };
  if ('refusal' in standing) return { is: 'machine-refused', refusal: standing.refusal, detail: standing.detail ?? null };
  return null;
}

/** A channel press's one line, where it holds one the door takes. */
export function actLineOf(press: Pick<FleetPress, 'lines'>): ActLine | null {
  const line = press.lines?.length === 1 ? press.lines[0] : null;
  return isActLine(line) ? line : null;
}

/** Where a channel act stands. `requests`: the merged requests of every channel, by the channel's id. */
export function actStanding(press: FleetPress, requests: (channel: string) => ChannelBody['requests'] | null): ActStanding {
  const first = phase(press);
  if (first !== null) return first;
  const standing = press.standing as Extract<FleetPress['standing'], { receipt: unknown }>;
  const verdict = standing.receipt;
  if (!isActVerdict(verdict)) return { is: 'unreadable' };
  if (verdict.verdict === 'applied') return { is: 'applied' };
  if (verdict.verdict === 'refused') return { is: 'refused', words: verdict.words };
  // `pending`: the request the verdict names, in the channel's record as the copy merges it
  const request = verdict.channel === undefined || verdict.request === undefined ? undefined : requests(verdict.channel)?.find((r) => r.id === verdict.request);
  if (request === undefined) return { is: 'aged-out' };
  // sminos's words for a request's states (`sminos_channels.py`): `duplicate` is "not carried out: another request in
  // this channel used its id first"; `withheld`, the hub withheld it or its target's endpoint refused its stream, so its
  // target never read it. Both are settled and neither was carried out.
  switch (request.state) {
    case 'applied':
      return { is: 'applied' };
    case 'refused':
      return request.reason === 'superseded' ? { is: 'superseded' } : { is: 'request-refused', reason: request.reason };
    case 'duplicate':
    case 'withheld':
      return { is: 'not-carried', why: request.state };
    case 'pending':
      return { is: 'pending' };
  }
}

/** Whether an act's standing says nothing more will come of it here, so the row offers its acts again. */
export const actSettled = (standing: ActStanding): boolean => !(standing.is === 'waiting' || standing.is === 'pending' || standing.is === 'unknown');

/** Where a reply stands: its press's fate, else the words door's verdict. */
export function replyStanding(press: Pick<FleetPress, 'standing'>): ReplyStanding {
  const first = phase(press);
  if (first !== null) return first;
  const standing = press.standing as Extract<FleetPress['standing'], { receipt: unknown }>;
  return isWordsVerdict(standing.receipt) ? { is: 'answered', verdict: standing.receipt, at: standing.at } : { is: 'unreadable' };
}
