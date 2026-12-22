// Fleet View's words (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md, G4 to G10; look
// round 2 as the owner answered it, R35 to R39, with ux-wave's changes). What a door says is quoted as it said it; what
// the page says of a fate never claims more than the fate proves (G9: no "Delivered").
import type { PressRefusal } from 'org-protocol';
import { dateFormats } from '@shared/app/date-format';
import type { ActStanding, ReplyStanding } from '@shared/fleet/standing';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** A compact age: "now", "12m", "2h", "3d". */
export const ageOf = (iso: string, now: number): string => dateFormats().age(Math.max(0, now - Date.parse(iso)));
export const agoOf = (iso: string, now: number): string => {
  const age = ageOf(iso, now);
  return now - Date.parse(iso) < 60_000 ? 'just now' : `${age} ago`;
};

/** Why a machine refused a press before its door, in plain words (G9). */
export function causeOf(refusal: PressRefusal, detail: string | null, mac: string): string {
  switch (refusal) {
    case 'not-theirs':
      return `that session is gone from ${mac}, or this account may not reply to it`;
    case 'not-proven':
      return 'it could not verify this browser’s signature';
    case 'malformed':
      return 'it could not read what was sent';
    case 'not-here':
      return 'it was meant for another Mac';
    case 'read-only':
      return `${mac} is set read-only`;
    case 'switched-off':
      return `${mac} does not take this from Fleet now`;
    case 'old-door':
      return detail === 'no-door' ? `${mac}’s sminos has no door for this` : `${mac}’s sminos is too old for this`;
    case 'file-missing':
      return 'a file it names did not reach the hub';
    case 'too-old':
      return 'it was signed too long ago';
  }
}

const ENDS = { expired: 'the hub kept it 30 days and let it go', 'machine-gone': 'the Mac left Fleet, or was silent too long' } as const;

export const FLEET = {
  channels: 'Channels',
  channelsHeading: 'Channels',
  threads: (n: number) => plural(n, 'thread'),
  questions: (n: number) => plural(n, 'question'),
  tasks: (n: number) => plural(n, 'task'),
  messages: (n: number) => plural(n, 'message'),
  unchanneled: 'Unchanneled',
  noProject: 'No project',
  newChannel: 'New channel',
  find: 'Find a session',
  addThread: 'Add a thread',
  addShort: 'Add',
  noChannels: 'No channel yet. Every thread is under Unchanneled.',
  noSessions: 'No Mac shares its sessions with Fleet yet.',
  noChannel: 'This channel is not in the copy. It may have no member you can see.',
  behind: (mac: string, age: string) => `${mac} · copy from ${age}`,
  privateSessions: (n: number, mac: string) => `${n} more on ${mac}, from private sessions`,
  lead: 'lead',
  leadNote: (channel: string) => `Lead of ${channel}. The lead is set at a terminal: `,
  leadCommand: 'sminos channel lead',
  summaryFrom: (age: string) => `Summary from ${age}`,
  noSummary: 'No summary yet',
  on: (mac: string) => `on ${mac}`,
  project: (name: string) => `project ${name}`,
  stopped: (age: string | null) => (age === null ? 'Stopped' : `Stopped ${age}`),
  released: 'MAWS released it',
  wakes: 'A message wakes it.',
  runsIt: 'MAWS runs it, so it cannot join a channel.',
  mawsRuns: 'MAWS runs it',
  // The acts
  messagesAct: 'Messages',
  drop: (channel: string) => `Drop from ${channel}`,
  addTo: 'Add to a channel',
  retire: 'Retire',
  retireLater: 'Retire is offered once it is stopped.',
  retireConfirm: (alias: string) => `Retire ${alias}? This ends the thread: it is no longer woken, and leaves every channel.`,
  confirm: 'Retire',
  cancel: 'Cancel',
  tooOld: (mac: string) => `${mac}’s sminos is too old for this.`,
  machinesOpen: 'Machines',
  pin: 'Pin',
  unpin: 'Unpin',
  pinMachine: 'Pin a machine',
  pinned: 'pinned',
  vm: (age: string | null, cost: string | null) => `a devcloud VM${age === null ? '' : ` up ${age}`}${cost === null ? '' : ` (about ${cost})`}`,
  onMachines: 'On',
  // An act's fate (look round 2's q5-act-states)
  actNoun: { add: 'add', remove: 'drop', retire: 'retire', pin: 'pin', unpin: 'unpin', create: 'channel' } as Record<string, string>,
  actVerb: { add: 'Add', remove: 'Drop', retire: 'Retire', pin: 'Pin', unpin: 'Unpin', create: 'Make the channel' } as Record<string, string>,
  actDone: { add: 'added', remove: 'dropped', retire: 'retired', pin: 'pinned', unpin: 'unpinned', create: 'made' } as Record<string, string>,
  again: (verb: string) => `${verb} again`,
  sendAgain: 'Send again',
  // Messages
  inbox: 'Messages',
  markAllRead: 'Mark all read',
  inboxMenu: 'Messages menu',
  noMessages: 'No message yet.',
  privateMessages: (n: number, mac: string) => `${plural(n, 'message')} on ${mac}, from private sessions`,
  needsYou: 'Needs you',
  stub: 'This message is too large to send to Fleet. Its text is not available here.',
  noConversation: 'This conversation is not in the copy. Its messages may have aged out, or its session left its Mac.',
  showMore: 'Show all',
  reply: 'Reply',
  replyTo: (alias: string) => `Reply to ${alias}`,
  send: 'Send',
  replyTooLong: 'A reply is at most 20,000 characters.',
  replyBroken: 'This reply holds a character that cannot be sent. Retype the last characters.',
  youReplied: (time: string) => `You replied · ${time}`,
  sendHere: (alias: string) => `Send to the session ${alias} holds now`,
  sentHere: (alias: string) => `To the session ${alias} held:`,
  sentHereListed: 'sent; its standing comes with the next read.',
  allMessages: 'All messages',
  cutTo: (what: string, channel: string) => `${what} of ${channel}’s threads`,
  showAll: (what: string) => `All ${what}`,
  notSent: (why: string) => `Not sent: ${why}`,
};

/** What a channel act's standing says, under the row (look round 2's q5-act-states). */
export function actWords(act: string, standing: ActStanding, at: { mac: string; channel: string | null; alias: string }): string {
  const verb = FLEET.actVerb[act] ?? act;
  const noun = FLEET.actNoun[act] ?? act;
  const done = FLEET.actDone[act] ?? 'done';
  const head = act === 'remove' && at.channel !== null ? `Drop from ${at.channel}` : act === 'add' && at.channel !== null ? `Add to ${at.channel}` : verb;
  switch (standing.is) {
    case 'unknown':
      return `${head}: not known whether it reached the hub. If it did, ${at.mac} answers it as usual.`;
    case 'waiting':
      return `${head}: Sent · waiting for ${at.mac}`;
    case 'pending':
      return `${head}: ${at.mac} has the request and has not carried it out yet`;
    case 'applied':
      return act === 'remove' && at.channel !== null ? `Dropped from ${at.channel}. Nothing was ended.` : act === 'add' && at.channel !== null ? `Added to ${at.channel}.` : `${done[0]!.toUpperCase()}${done.slice(1)}.`;
    case 'refused':
      return `Not ${done}. ${at.mac} says: “${standing.words}”`;
    case 'request-refused':
      return `Not ${done}. ${at.mac} refused the request${standing.reason === null ? '' : ` (${standing.reason})`}.`;
    case 'not-carried':
      return standing.why === 'duplicate' ? `Not ${done}: another request in this channel used its id first.` : `Not ${done}: the request never reached the thread’s Mac.`;
    case 'superseded':
      return `Not ${done}: a later act for ${at.alias}${at.channel === null ? '' : ` in ${at.channel}`} overtook this one.`;
    case 'aged-out':
      return `No word from ${at.mac} on this ${noun}, and the request has aged out. It may or may not have been carried out.`;
    case 'cancelled':
      return `${head}: cancelled before ${at.mac} had it.`;
    case 'ended':
      return `${at.mac} did not confirm it: ${ENDS[standing.end]}.`;
    case 'machine-refused':
      return `${at.mac} refused it: ${causeOf(standing.refusal, standing.detail, at.mac)}.`;
    case 'unreadable':
      return `${at.mac} answered in words this page cannot read.`;
  }
}

/** What a reply's standing says under it (G9), the ageing of `waking` aside. */
export function replyWords(standing: ReplyStanding, at: { mac: string; alias: string }): string {
  const { mac, alias } = at;
  switch (standing.is) {
    case 'unknown':
      return `Not known whether this reached the hub. If it did, ${mac} answers it as usual.`;
    case 'waiting':
      return `Sent · waiting for ${mac}`;
    case 'cancelled':
      return `Cancelled before ${mac} had it.`;
    case 'ended':
      return `${mac} did not confirm it: ${ENDS[standing.end]}. Check the conversation before sending it again.`;
    case 'machine-refused':
      return `${mac} refused it: ${causeOf(standing.refusal, standing.detail, mac)}. Check the conversation before sending it again.`;
    case 'unreadable':
      return `${mac} answered in words this page cannot read.`;
    case 'answered': {
      const { verdict } = standing;
      if (verdict.verdict === 'refused') return `Not delivered: “${verdict.words}”.`;
      if (verdict.delivery === 'running') return `${mac} took it. ${alias} was running.`;
      if (verdict.delivery === 'waking') return `${mac} took it and is waking ${alias}.`;
      return `${mac} took it and holds it: “${verdict.words}”. ${alias} gets it when it next runs.`;
    }
  }
}

export const noAnswerYet = (alias: string) => `No answer from ${alias} yet`;
