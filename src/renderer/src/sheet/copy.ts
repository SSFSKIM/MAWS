// Every word the question sheet's components draw (the composite's §8; the C3 plan's "The look", L6, and §I's lists of
// strings). The strings the composite fixes and the ones the drawn example or the composite's writer settled are marked
// by where they come from; the rest are this child's own until the owner sees the built look (M6).
import { silentWords } from '@shared/machine/link-phase';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** A reason as a sentence of its own: a machine's or the hub's may come with its full stop or without. */
const sentence = (why: string) => (/[.!?]$/.test(why) ? why : `${why}.`);

export const SHEET_WORDS = {
  tab: 'Sheet', // the side column's tool (the writer's settlement)
  empty: 'No open questions', // the empty side sheet (frame 6)
  unreadable: 'This sheet was written by a newer sminos.', // a record this build cannot read (frame 6)
  unavailable: 'Answers cannot be sent from here: sminos was not found on this Mac.', // frame 6
  // The question sheet's C6.2 (Z17): the same, for a sheet of another machine whose door is known not to run there
  unavailableOn: (machine: string) => `Answers cannot be sent from here: sminos was not found on ${machine}.`,
  // Send's label carries the count of questions it sends (the composite's §8): "Send 2 answers", "Send 1 answer", "Send"
  keys: { choose: 'choose', pick: 'pick', question: 'question', send: 'send' }, // at the sheet's foot
  send: (n: number) => (n === 0 ? 'Send' : `Send ${plural(n, 'answer', 'answers')}`),
  rest: (n: number) => `${n} more after this`, // Send's rest: confirmed drafts past one Send's fifty inbox lines
  sendAgain: 'Send again', // a Send that failed, or whose answer never came: the same inbox lines again
  notSent: 'Not sent.', // beside Send again, the door's reason under it
  unsure: (why: string) => `${sentence(why)} Sending again is safe.`, // own (H8), in place of the two above: a Send its Mac may have taken, `why` being "‹Mac› hasn’t confirmed this yet"
  notSentNote: (reason: string) => `Not sent: ${reason}`, // a Send the door refused: its hold released, its drafts kept
  placeholder: 'Type your own answer',
  // The question sheet's C11 (the composite's §8): the session's previous questions. The line is the owner's; the rest
  // are this child's own, until the owner sees the built look
  previous: {
    line: (n: number) => `Previous questions (${n})`,
    withdrawn: 'Withdrawn', // a line's word where an answer would stand; a dismissed one's is `dismissed`
    images: 'Images only', // an answer of pasted images, with no pick and no text
    picked: 'Picked', // beside an option that was in the answer
    closed: { answered: (when: string) => `Answered ${when}`, dismissed: (when: string) => `Dismissed ${when}`, withdrawn: (when: string) => `Withdrawn ${when}` },
    start: 'Only this much of the question was kept.', // one closed before sminos kept whole questions, or whose file cannot be read
    recording: 'A recording is kept only while its question is open.', // in the place of a previous question's recording
    unread: 'The previous questions could not be read.',
    unreadOne: 'This question could not be read.',
    again: 'Try again', // beside either
    // The hosted page (docs/doperpowers/specs/2026-12-31-hosted-page-whole-design.md, section 3): the hub keeps them 14 days
    cut: (mac: string) => `The whole question is on ${mac}.`, // one too large for the hub, under its start
    older: (mac: string) => `Older ones are on ${mac}.`,
    allOlder: (mac: string) => `Earlier questions are shown on ${mac}.`,
  },
  // A question asked with the tool before the sheet (docs/doperpowers/specs/2026-12-25-other-questions-design.md)
  ask: {
    mark: 'Not a sheet question', // the owner: "we can mark those from previous ask tool that they're not sheet tool"
    waits: 'The session is waiting for this answer.',
    subagent: 'from a subagent',
    send: 'Send answer',
    answerName: (header: string) => `Your answer to ${header}`,
    skipped: 'Left unanswered', // one of several, in an answer that was sent
    sent: 'Sent to the session.',
    gone: 'This question is no longer waiting in its session.',
    goneAnswer: 'Your answer was not sent.',
    unsure: 'The session has not confirmed this answer. If the question stays here, send it again.',
    closedUnsure: 'The question closed, but it is not known whether the session took your answer.',
  },
  answerName: (id: string) => `Your answer to ${id}`, // the text field's accessible name
  recommended: 'Recommended',
  dismiss: 'Dismiss',
  updated: 'Updated', // the composite's §8
  from: (agent: string) => `from ${agent}`, // the composite's §8.1
  changed: 'Changed since asked', // the composite's §2.3 ("changed since asked"), capitalised as drawn
  stale: 'The question changed before your answer arrived. Your draft is kept.', // frame 2
  carried: 'You wrote this before the question changed.', // no frame: the carried draft (M6's built look)
  keep: 'Keep my answer', // no frame: the carried draft's one control
  // Only a stopped session may need a wake; older versions may not try one and a wake can be refused.
  queued: 'Queued. The session has not picked it up yet.',
  queuedStopped: 'Queued. The session may start automatically to pick up your answer.',
  queuedWord: 'queued', // a queued dismissal's line (frame 2)
  takeBack: 'Take back',
  edit: 'Edit',
  dismissed: 'Dismissed', // the composite's §8.1
  accepted: 'Accepted. Not delivered yet.', // frame 2
  // The question sheet's C8 (its N23: proposed, the owner's to change): a moved conversation's four
  moved: {
    withdrawn: 'Withdrawn: the conversation moved to another session.', // a question the fallback withdrew
    notDelivered: 'Not delivered: the conversation moved on before this answer reached it.', // an accepted answer the conversation does not hold
    held: 'Accepted before the session moved. It is delivered once it is known not to have arrived already.', // held at the seam, under its receipt
    notDeliveredSent: 'Not delivered to the conversation. The subagent that asked may have received it before the session moved.', // a subagent's
    others: 'Other sheets of this conversation', // C8: the side sheet's entries for the session's other records (the dispatcher's ruling)
  },
  // The notes at the sheet's head (S15; frame 6), each standing until the person closes it
  notes: {
    answered: (id: string) => `${id} was already answered`,
    dismissed: (id: string) => `${id} was already dismissed`,
    withdrawn: (id: string) => `${id} was withdrawn`,
    unknown: (id: string) => `${id} is no longer open`, // a verdict `closed` whose question the record never had
    // of an answer or a dismissal, whose session is told nothing: which of the two is not always known where this is said
    tooLate: (id: string) => `Too late to take back what you sent for ${id}`,
  },
  closeNote: 'Close',
  openFile: 'Open file', // a reference's file as it is now
  opensInApp: 'Opens in the MAWS app', // MAWS issue 1073, B7c's words: the title of a path link on a surface that opens no file (C4's page, desk-web)
  sessionNotHere: 'Its session isn’t on this Mac', // MAWS issue 1073, B7c's words: a relative path link whose session this window does not hold
  loading: 'Loading…',
  notRun: 'Not run here.', // C9 (E9, E13): above an HTML preview drawn as its text; the composite's §8, the board's sentence
  gone: 'No longer available', // a body the record no longer holds
  // C9, Track V (E13): a placed file and a video's row, in the Task Board's sentences (B7's K29 to K34), one person
  // reading the same part on the board and on the sheet
  files: {
    loading: 'Loading…', // a video read after its press
    cannotPlay: 'This video can’t be played here.',
    cannotShow: 'This file can’t be shown here.', // its bytes not had, or a surface with no way to read them (E8)
    again: 'Try again',
    close: 'Close', // the full size's close button
    play: (name: string) => `Play ${name}`, // a video's tile, its accessible name
    size: (bytes: number) => sizeOf(bytes),
    watchOn: (mac: string) => `Watch this recording on ${mac}.`,
  },
  video: 'video', // a video's row, where a text's says its lines
  // The question sheet's C6.1 (the composite's §4, Y2): a body, a question or an outcome a remote view could not send to
  // this device, drawn in its place with nothing to act on
  tooLarge: 'Too large to show on this device.',
  image: (n: number) => `Image ${n}`,
  removeImage: (n: number) => `Remove image ${n}`,
  imagesFull: 'An answer holds at most 8 images',
  pasteFailed: 'The image could not be saved.', // a paste the host could not save
  pasteTooLarge: 'The image is over 5 MB after resizing and can’t be attached.',
  tooLong: 'An answer holds at most 20,000 characters.', // the inbox line's bound, beside a text past it
  // A draft whose card now shows another answer than the one it was written against, out of Send until the person chooses
  conflictQueued: 'Another answer was queued here while you wrote yours.',
  conflictGone: 'The queued answer you were editing is no longer there.',
  keepMine: 'Keep mine',
  discardMine: 'Discard mine',
  // The outline (C4's F9): a sheet's open questions at a glance, beside it
  outline: {
    name: 'Questions', // this child's own: the panel's accessible name, never drawn
    count: (n: number) => `${n} ${n === 1 ? 'question' : 'questions'}`, // "8 questions", "1 question"
    drafted: (n: number) => `${n} drafted`, // after the count: "8 questions · 3 drafted"
    queued: 'queued', // before a stopped session's queued answer
  },
  // The overview of a machine's sheets (C4's `/`)
  overview: {
    questions: 'Questions', // own: the name, for a screen reader, of the rows whose sessions are not known to run or not
    running: 'Running',
    stopped: 'Stopped',
    untitled: (session: string) => `Session ${session.slice(0, 8)}`,
    open: (n: number) => plural(n, 'question', 'questions'),
    queued: (n: number) => `${n} queued`,
    accepted: (n: number) => `${n} accepted`,
    hidden: (n: number) => `${n} dismissed`,
    // own: a row's Dismiss, which takes its questions off the list; several take a second press
    dismiss: (n: number) => (n === 1 ? 'Dismiss' : `Dismiss ${n}`),
    dismissAll: (n: number) => `Dismiss all ${n}?`,
    dismissing: 'Dismissing…',
    // own: the sheets with nothing left for the person, folded, where a surface keeps no list of closed ones
    settled: (n: number) => `Answered or dismissed (${n})`,
    answered: (n: number) => `${n} answered`,
    waits: 'not picked up yet', // by its session, which is stopped, busy or on a Mac that is away
    notDelivered: (n: number) => `${n} not delivered`, // C8 (N23)
    conversationMoved: 'conversation moved', // C8: a record that fell back (the dispatcher's ruling, as the withdrawn card says it)
    unreadable: 'Unreadable',
    age: (ms: number) => {
      const minutes = Math.floor(ms / 60_000);
      if (minutes < 1) return 'now';
      if (minutes < 60) return `${minutes}m`;
      const hours = Math.floor(minutes / 60);
      return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
    },
    empty: 'No session has open questions',
  },
  // The hosted store's H7 (docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, "The look", KS3, KS6 and
  // KS9 to KS13): a sheet drawn from a machine's copy, its answers pressed at the hub. Words the composite, an owner's
  // answer or H4's table ("What a page is told") fixed are marked by their source; the rest are that document's own, for
  // the owner to see at its pictures (M2). A sentence that names a Mac takes its name; with no machine it is `thisMac`
  store: {
    thisMac: 'this Mac', // own (S15): the Mac's name where a store's sheet is given no machine
    copyFrom: (mac: string, age: string) => `${mac} · copy from ${age} ago`, // KS3, ux-wave's answer 5 to Fleet Web
    copyJustNow: (mac: string) => `${mac} · copy from just now`, // own (KS3): a copy listed within the minute
    offline: (mac: string, age: string | null | undefined) => `${silentWords(mac)}${age === undefined ? '' : ` · as of ${age === null ? 'just now' : `${age} ago`}`}`, // H8, the board's words: where the surface knows it; undefined: since when is not known
    noCopy: (mac: string) => `${mac} · no copy yet`, // own (KS3): the hub holds no list of the Mac's sheets
    waitingFor: (mac: string) => `Sent · waiting for ${mac}`, // KS11: the owner's F4
    handedTo: (mac: string) => `Sent · ${mac} has it`, // own (KS11; ux-wave): an answer its Mac has taken and not answered; proposed to the owner in place of F4's words there
    appliedUpdating: (mac: string) => `Applied on ${mac} · updating`, // own (KS11): an applied line the copy does not show yet
    updatingFrom: (mac: string) => `Updating from ${mac}`, // own (KS11): a hidden row whose dismissal has a verdict the copy does not show yet
    notKnown: 'The connection dropped, so it is not known whether this was sent. Sending again is safe.', // KS6, ux-wave's, as the board's
    // the owner's (2026-12-07): a Send whose call this page no longer has (a reload while it was out), drawn whole and not as
    // "Not sent", since it may have arrived; its press, if it did, shows on its card
    lost: 'This page lost track of it, so it is not known whether it was sent. If it arrived, its card will say so.',
    // own (M4; the composite's writer's 9): a Take back of a waiting Send of several answers cancels the Send whole, which
    // the card says before it does
    takeBackAll: (n: number) => `This was sent with ${plural(n - 1, 'other answer', 'other answers')}, which ${n === 2 ? 'goes' : 'go'} back with it.`,
    takeBackAllConfirm: 'Take back all', // own
    unsureWaits: (why: string) => sentence(why), // H8: over `againWaits`, in place of "Not sent.", for a Send its Mac may have taken
    againWaits: (mac: string) => `Send again once ${mac} is back.`, // own (H8): a Send over the link that its copy cannot carry as it was answered
    unreadReply: (mac: string, when: string | null, title: string) => `${mac} replied to your answer${when === null ? '' : ` from ${when}`} on “${title}”, and this version cannot read the reply.`, // own, as the board's (H8): a notice; it may have been applied
    beside: (mac: string) => `Only ${mac} can take an answer to this one. It can be answered once ${mac} is back.`, // own (H8): a question asked too late to reach the hub
    pictureWaits: (mac: string) => `Its picture is at the hub, which does not have this question from ${mac} as you answered it yet.`, // own (H8): a picture pasted while the Mac was offline, sent once it is back
    // own, as the board's (H8): in Send's place while the hub cannot be used
    hubDown: { unreachable: 'Nothing can be sent until the hub is back.', clock: 'Nothing can be sent until this Mac’s clock is right.', refused: 'Nothing can be sent until the hub accepts this Mac again.' },
    keepSent: 'Keep', // own: leaves the Send as it waits
    movedOn: 'Open the sheet it moved to', // own (H4's table: the successor linked only where the `fell-back` receipt names it)
    // KS12, H4's table: a line appended to a running session whose last start's step cannot apply a press's line
    startWait: (mac: string) => `Queued on ${mac}. The session may need to restart to pick up your answer.`,
    // KS12: why a Send was not applied, as a note at the sheet's head
    notApplied: {
      closed: (mac: string) => `Not applied: already answered at ${mac}`, // the owner's F4, H4's table
      'old-door': (mac: string) => `Not sent: sminos on ${mac} needs an update to take answers from here.`, // H4's table
      none: (mac: string) => `Not sent: this sheet is no longer on ${mac}.`, // H4's table: the receipt `none`
      'fell-back': 'Not sent: the conversation moved to another session.', // own, after the sheet's `moved.withdrawn`: the receipt `fell-back`
      'read-only': (mac: string) => `Not applied: ${mac} is set read-only.`, // own, as the board's
      'switched-off': (mac: string) => `Not applied: questions are switched off on ${mac}.`, // own
      'no-record': (mac: string) => `Not applied: ${mac} no longer shares this sheet.`, // own: `switched-off` with the detail `no-record`
      'not-theirs': (mac: string) => `Not applied: you are no longer an owner of this session on ${mac}.`, // own
      moved: (to: string) => `Not sent: this session has moved to ${to}. Answer it there.`, // own: `not-theirs` with the detail `@<machine>`
      'not-proven': (mac: string) => `Not applied: ${mac} does not list this device. Pair it again at a Mac.`, // own, as the board's
      'file-missing': (mac: string) => `Not applied: ${mac} did not get the pictures this answer brings. Paste them again.`, // own
      'too-old': (mac: string) => `Not applied: ${mac} was not reached within 30 days.`, // own: a machine's `too-old`, and the hub's `expired`
      'machine-gone': (mac: string) => `Not applied: ${mac} has not been heard from for 30 days.`, // own: the hub's end
      neverArrived: (mac: string) => `Not applied: it never reached ${mac}.`, // own, as the board's (H8): the hub refused it as it came in, or never had it
      unread: (mac: string) => `Not applied: ${mac} could not read it.`, // own: `malformed`, `not-here`
      unreadable: (mac: string) => `${mac} answered, and this version cannot read the answer.`, // own: a receipt this build cannot read
      takenBack: 'Taken back. Its field holds another answer.', // own (H8): over the answer that was sent
      tooLateElsewhere: 'A Take back sent from another page came too late.', // KS12: a retract's `too-late` that names no question here
    },
    // KS10's kin on a sheet (S14): in Send's place, where the part takes no press
    takesNone: {
      'read-only': (mac: string) => `Nothing can be sent to ${mac} from here: it is set read-only.`, // own, as the board's
      off: (mac: string) => `Questions are switched off on ${mac}.`, // own
      gone: (mac: string) => `${mac} is not shown: not heard from for 30 days. It is shown again once ${mac} is on and online.`, // own, as the board's (ux-wave)
      'old-door': (mac: string) => `Answers cannot be sent from here: sminos on ${mac} needs an update.`, // own, after H4's `old-door`
    },
    tooLargeRow: 'Too large to show here', // KS13: a stub's row in the overview, among the counts (ux-wave: no full stop)
    stub: (mac: string) => `Too large to show here. Open it on ${mac}.`, // own (KS13): a stub in the sheet's place, as the board's
  },
} as const;

// A file's size as the Task Board writes one (`sminos task show`; B7's §29 as built): bytes under 1 KB, whole KB under
// 1 MB, MB to a tenth under 10 MB, whole MB above. The board's own copy is not imported: the sheet takes nothing of it.
function sizeOf(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return mb < 10 ? `${mb.toFixed(1)} MB` : `${Math.round(mb)} MB`;
}
