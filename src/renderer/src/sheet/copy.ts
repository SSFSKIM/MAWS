// Every word the question sheet's components draw (the composite's §8; the C3 plan's "The look", L6, and §I's lists of
// strings). The strings the composite fixes and the ones the drawn example or the composite's writer settled are marked
// by where they come from; the rest are this child's own until the owner sees the built look (M6).
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const SHEET_WORDS = {
  tab: 'Sheet', // the side column's tool (the writer's settlement)
  empty: 'No open questions', // the empty side sheet (frame 6)
  unreadable: 'This sheet was written by a newer sminos.', // a record this build cannot read (frame 6)
  unavailable: 'Answers cannot be sent from here: sminos was not found on this Mac.', // frame 6
  // The question sheet's C6.2 (Z17): the same, for a sheet of another machine whose door is known not to run there
  unavailableOn: (machine: string) => `Answers cannot be sent from here: sminos was not found on ${machine}.`,
  // Send's label carries the count of questions it sends (the composite's §8): "Send 2 answers", "Send 1 answer", "Send"
  send: (n: number) => (n === 0 ? 'Send' : `Send ${plural(n, 'answer', 'answers')}`),
  rest: (n: number) => `${n} more after this`, // Send's rest: confirmed drafts past one Send's fifty inbox lines
  sendAgain: 'Send again', // a Send that failed, or whose answer never came: the same inbox lines again
  notSent: 'Not sent.', // beside Send again, the door's reason under it
  notSentNote: (reason: string) => `Not sent: ${reason}`, // a Send the door refused: its hold released, its drafts kept
  placeholder: 'Type your own answer',
  answerName: (id: string) => `Your answer to ${id}`, // the text field's accessible name
  recommended: 'Recommended',
  dismiss: 'Dismiss',
  updated: 'Updated', // the composite's §8
  from: (agent: string) => `from ${agent}`, // the composite's §8.1
  changed: 'Changed since asked', // the composite's §2.3 ("changed since asked"), capitalised as drawn
  stale: 'The question changed before your answer arrived. Your draft is kept.', // frame 2
  carried: 'You wrote this before the question changed.', // no frame: the carried draft (M6's built look)
  keep: 'Keep my answer', // no frame: the carried draft's one control
  // A queued answer's sentence: frame 2's only where the session is known to be stopped (`live === false`); while it
  // runs or is not known, the writer's (2026-11-27, provisional)
  queued: 'Queued. The session has not picked it up yet.',
  queuedStopped: 'Queued. The session is stopped and gets this when it resumes.', // frame 2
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
    tooLate: (id: string) => `${id}’s answer was already delivered and cannot be taken back`,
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
    close: 'Close', // the full size's close button
    play: (name: string) => `Play ${name}`, // a video's tile, its accessible name
    size: (bytes: number) => sizeOf(bytes),
  },
  video: 'video', // a video's row, where a text's says its lines
  // The question sheet's C6.1 (the composite's §4, Y2): a body, a question or an outcome a remote view could not send to
  // this device, drawn in its place with nothing to act on
  tooLarge: 'Too large to show on this device.',
  image: (n: number) => `Image ${n}`,
  removeImage: (n: number) => `Remove image ${n}`,
  imagesFull: 'An answer holds at most 8 images',
  pasteFailed: 'The image could not be saved.', // a paste the host could not save
  tooLong: 'An answer holds at most 20,000 characters.', // the inbox line's bound, beside a text past it
  // A draft whose card now shows another answer than the one it was written against, out of Send until the person chooses
  conflictQueued: 'Another answer was queued here while you wrote yours.',
  conflictGone: 'The queued answer you were editing is no longer there.',
  keepMine: 'Keep mine',
  discardMine: 'Discard mine',
  // The overview of a machine's sheets (C4's `/`)
  overview: {
    running: 'Running',
    stopped: 'Stopped',
    untitled: (session: string) => `Session ${session.slice(0, 8)}`,
    open: (n: number) => plural(n, 'question', 'questions'),
    queued: (n: number) => `${n} queued`,
    accepted: (n: number) => `${n} accepted`,
    hidden: (n: number) => `${n} dismissed`,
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
} as const;

// A file's size as the Task Board writes one (`sminos task show`; B7's §29 as built): bytes under 1 KB, whole KB under
// 1 MB, MB to a tenth under 10 MB, whole MB above. The board's own copy is not imported: the sheet takes nothing of it.
function sizeOf(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return mb < 10 ? `${mb.toFixed(1)} MB` : `${Math.round(mb)} MB`;
}
