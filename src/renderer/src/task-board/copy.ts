// Every word the board's components draw (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md, "The look",
// K2 to K18; the word cut's rules, docs/doperpowers/specs/2026-11-16-word-cut-design.md). The words the frames and "The
// look" give are marked by the settlement that gives them; the rest are this child's own, marked "own", for the owner to
// see on the built board (M5). Text an agent wrote (a title, an alias, an agent's name, a tag, sminos's reason) is
// passed in and drawn as text.
import { silentWords } from '@shared/machine/link-phase';

const onMac = (mac: string | null) => (mac === null ? '' : ` on ${mac}`);

export const BOARD_WORDS = {
  open: 'Open', // K2: the list's first tab, with the count of open tasks
  closed: 'Closed', // K2
  choose: 'Select a task to read it', // the card's place with none chosen
  tabs: 'Tasks', // own: the tab list's accessible name
  classes: { blocking: 'Blocking', needed: 'Needed', optional: 'Optional' }, // K3, K7
  updated: 'Updated', // K4, K7, K11
  new: 'new', // K11: an agent's comment new since the task was last seen
  due: (day: string) => `due ${day}`, // K4, K7
  from: (agent: string) => `from ${agent}`, // K4, K7: where a subagent asked
  session: (id: string) => `session ${id.slice(0, 8)}`, // K5: an asker with no alias
  states: { running: 'running', stopped: 'stopped', ended: 'ended' }, // K5
  askedBy: 'Asked by', // K7
  today: 'today', // K6, K7: a day that is today
  // K6, K14: what became of a closed task
  closedHow: { done: 'Done by you', declined: 'Declined by you', withdrawn: 'Withdrawn by its session' },
  keptList: 'A closed task is kept for 30 days.', // K6: under the closed rows
  keptDone: 'The asker can reopen it. It is kept for 30 days.', // K14
  kept: 'It is kept for 30 days.', // K14: a declined or a withdrawn one
  noClosed: 'No task was closed here in the last 30 days.', // own: the Closed tab with nothing in it
  // K16: nothing open, two lines in the list's place
  empty: (named: boolean) => (named ? 'No open tasks' : 'No open tasks on this Mac'), // `named`: the board draws machines by their names (S15)
  emptyNote: 'A session’s tasks for you appear here when it assigns one.',
  // K15: an act that came second, a note at the list's head until the person closes it; `mac` (H8), where the board draws
  // more than one Mac's tasks, whose ids can be the same
  second: {
    done: (id: string, mac: string | null) => `${id} was already completed${onMac(mac)}`,
    declined: (id: string, mac: string | null) => `${id} was already declined${onMac(mac)}`,
    withdrawn: (id: string, mac: string | null) => `${id}${onMac(mac)} was withdrawn by its session`,
    open: (id: string, mac: string | null) => `${id} was already reopened${onMac(mac)}`, // B6's K28: a Reopen of a task already open
  },
  closeNote: 'Close', // own: the note's close button, its accessible name
  // K8: one field for the three acts
  field: 'A note, a comment, or the reason you decline',
  fieldName: (id: string) => `Your note on ${id}`, // own: the field's accessible name
  decline: 'Decline',
  comment: 'Comment',
  done: 'Done',
  // K9, K10: what the card says of its asker above the buttons, and the wake's box
  wake: (asker: string) => `Wake ${asker}`,
  running: (asker: string) => `${asker} is running and hears of a Done or a comment at once.`,
  stoppedWoken: (asker: string) => `${asker} is stopped. It is started in the background to read what you did.`,
  stoppedResumes: (asker: string) => `${asker} is stopped. It reads what you did when it next resumes.`,
  held: (asker: string, why: string, mac: string | null) => `${asker} is stopped, and ${mac ?? 'this Mac'} holds its wake: ${why}. It reads what you did when it is next resumed.`, // the frame's, with sminos's own reason
  heldNoWhy: (asker: string, mac: string | null) => `${asker} is stopped, and ${mac ?? 'this Mac'} holds its wake. It reads what you did when it is next resumed.`, // own: a held wake sminos gave no reason for
  ended: (project: string | null) => `The conversation that asked has ended, so nobody is told. The task is still yours to close; one line goes to ${project === null ? 'its project’s' : `${project}’s`} log.`, // K10; "its project" own, where no name is known
  maws: (asker: string) => `MAWS runs ${asker}, and it is not running. It reads what you did when it is next opened.`, // K10
  mawsWoken: (asker: string) => `MAWS runs ${asker}, and it is not running. MAWS starts it to read what you did.`, // own: the same box, ticked
  noProject: (asker: string) => `${asker} is stopped and in no project, so it cannot be woken. It reads what you did when it next resumes.`, // own (P12)
  gone: (asker: string) => `${asker} is not running. It reads what you did at its next start.`, // own: a terminal session that is gone
  unknown: (asker: string, mac: string | null) => `${mac ?? 'This Mac'} cannot tell whether ${asker} is running. It reads what you did at its next start.`, // own: an `unknown` target
  // K12: a stale refusal, above the task's new text; the typed note stays
  // B6's K28: a Reopen's, which keeps its reason in the field
  stale: { done: 'The task changed before your Done arrived, so nothing was applied. Your note is kept. Read it again, then choose Done.', decline: 'The task changed before your Decline arrived, so nothing was applied. Your reason is kept. Read it again, then choose Decline.', reopen: 'The task changed before your Reopen arrived, so nothing was applied. Read it again, then choose Reopen.', defer: 'The task or its deferral changed before your Defer arrived, so nothing was applied. Look at it again, then choose Defer.', undefer: 'The task’s deferral changed before your Move to Open arrived, so nothing was applied. Look at it again, then choose Move to Open.', dismiss: 'The task changed before your Dismiss arrived, so nothing was applied. Your note is kept. Read it again, then choose Dismiss.' }, // the decline's own; the Defer's B8's own (K50); the Defer's and the Move to Open's say the deferral, which moves no revision and no word of the task (H8's T7); the Dismiss's B8's own (K57)
  unknownTask: 'This task is no longer on this Mac’s board, so nothing was applied.', // own: a verdict `unknown`
  keyReused: 'Nothing was applied. Press it again to send it anew.', // own: a verdict `refused` (a key used before)
  // An act that did not reach the door, or that it never answered (P11): the same line is offered again
  notSent: 'Not sent.', // own
  answerLost: 'The answer to what you sent was not received.', // own: no verdict came for the act, which may have been applied (on a closed card, the act that closed it)
  sendAgain: 'Send again', // own
  refused: (why: string) => (why.endsWith(': nothing was sent.') ? why : `Not sent: ${why}`), // own: a call the board refused whole; the note stays for a new press
  notRead: 'Reading this task again before it can be sent.', // own (P21): a card not yet read on the present connection
  // K16: where no act can be sent, the reason in the buttons' place
  cannot: {
    'not-installed': 'Tasks cannot be completed from here: sminos was not found on this Mac.', // K16
    'not-runnable': 'Tasks cannot be completed from here: sminos cannot run on this Mac.', // own
    'old-sminos': 'Tasks cannot be completed from here: the sminos on this Mac is older than the task board.', // own
  },
  // The board that cannot be read, in the list's place (own)
  unreadable: {
    'not-installed': 'sminos was not found on this Mac, so its tasks cannot be shown.',
    'not-runnable': 'sminos cannot run on this Mac, so its tasks cannot be shown.',
    'old-sminos': 'The sminos on this Mac is older than the task board. Update it to see tasks here.',
    unreadable: 'The task board on this Mac could not be read.',
    failed: 'Tasks cannot be shown yet. Trying again.',
  },
  reading: 'Reading the tasks…', // own: the first read's quiet wait, its spinner's name
  servicesDown: 'MAWS’s session services are not available right now. Trying again.', // own: the board's reads not had
  noAnswer: 'MAWS did not answer. Trying again.', // own
  noTask: (mac: string | null) => `This task is not on ${mac ?? 'this Mac'}’s board.`, // own: an address naming a task the store does not hold
  // K7, K13: the history, and under each of the person's acts one faint line on what was sent
  history: 'History', // own: the history's accessible name
  you: 'You', // K7: the person's acts in the history
  acted: { done: 'marked it done', declined: 'declined it', comment: 'commented', reopen: 'reopened it' }, // "reopened it": B6's K27
  sentTo: (who: string) => `Sent to ${who}`, // K13
  woken: (asker: string) => `${asker} was woken for it`, // K13
  owed: (who: string) => `A notice to ${who} was recorded; its delivery was not confirmed then`, // own: sminos appended it, and its delivery had not answered when the sending was recorded
  nextStart: (asker: string) => `${asker} reads it at its next start`, // K13
  sending: (asker: string) => `Being sent to ${asker}`, // own: the sending still due
  nothingSent: (asker: string) => `Nothing could be sent; ${asker} reads it at its next start`, // own
  shownAtStart: (asker: string) => `Shown to ${asker} at its start`, // own: the start line printed it
  endedLine: 'One line was written to the log of the project the conversation ended in', // own: an ended asker; the outcome records the append's time, not its project
  subagent: 'its subagent', // own: a subagent told whose name sminos did not give
  // The Task Board's B6 (docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md, "The look"): the
  // toolbar (K19 to K21), the times on a row and the card's head (K22, K23), and what a view hides (K24, K25). The
  // preview's words are marked by their settlement; the rest are B6's own, for the owner to see in its pictures.
  search: 'Search', // own: the search field's placeholder
  searchName: 'Search tasks', // own: the search field's accessible name
  project: 'Project', // K19
  priority: 'Priority', // K19: the class's filter
  tag: 'Tag', // K19
  all: 'All', // K21: each filter's first choice
  chosen: (control: string, value: string) => `${control}: ${value}`, // own: a control's accessible name once its chosen value stands in its name's place (K19)
  sort: (name: string) => `Sort: ${name}`, // K19
  sorts: { board: 'Board order', updated: 'Recently updated', newest: 'Newest', oldest: 'Oldest', due: 'Due date', closed: 'Recently closed' }, // K20; "Recently closed" own
  shownOf: (shown: number, total: number) => `${shown} of ${total} shown`, // own (K24)
  blockingHidden: (count: number) => `${count} blocking hidden`, // own (K24)
  showAll: 'Show all', // own (K24, K25)
  sortBy: 'Sort', // the same menu's
  task: 'Task', // the popup's accessible name until the task is read
  viewMenu: 'Filter and sort', // the Fleet page's: the filters and the sort behind one press
  comments: (count: number) => `${count} ${count === 1 ? 'comment' : 'comments'}`, // the Fleet page's rows
  noMatch: 'No task matches.', // own (K25)
  updatedAge: (age: string) => `updated ${age}`, // K22: a row's first line, once its task changed after it was created
  updatedBadge: (age: string) => `Updated ${age}`, // own (K22): "Updated" (K11) carrying the age
  createdAge: (age: string) => `created ${age}`, // K22: a row's second line
  closedAge: (age: string) => `closed ${age}`, // own (K22): a closed row's second line
  createdAt: (when: string) => `Created ${when}`, // K23: the card's head
  updatedAt: (when: string) => `Updated ${when}`, // K23
  // Reopen on a closed card (K26 to K28; the second K15 note and the stale note are with their kin above)
  reopenField: 'Why you reopen it (optional)', // K26: the one-line field's placeholder
  reopenFieldName: (id: string) => `Your reason to reopen ${id}`, // own: the field's accessible name
  reopen: 'Reopen', // K26
  tooManyOpen: 'The board holds its most open tasks. Close one, then reopen this.', // K28: a refusal `too-many-open`
  reopenNotRead: 'Reading the board again before a Reopen can be sent.', // own: a host that no longer knows the door takes one, at the press (W19)
  opensInApp: 'Opens in the MAWS app', // own (B7c, MAWS issue 1055): the title of a path link on a surface that opens no file of the Mac
  sessionNotHere: 'Its session isn’t on this Mac', // own (B7c): the title of a relative path link whose writer's session this Mac does not hold
  // The Task Board's B7 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, "The look", K29 to K34): the words
  // of a task's files, all its own, for the owner to see in its pictures (M8)
  attached: 'Attached', // own (K32): the row of the files the body does not place
  files: {
    loading: 'Loading…', // own (K31): a video read after its press
    cannotPlay: 'This video can’t be played here.', // own (K31)
    cannotShow: 'This file can’t be shown here.', // own (K34)
    again: 'Try again', // own
    close: 'Close', // own: the full size's close button
    play: (name: string) => `Play ${name}`, // own: a video's tile, its accessible name
    size: (bytes: number) => sizeOf(bytes), // own: as `sminos task show` prints a file's size
  },
  // The Task Board's B7 (§36, "The look" K37): a block of HTML that is not run, its source under this
  frames: {
    notRun: 'Not run here.', // own (K37)
  },
  // The Task Board's B7 (§37, "The look" K38, K39, K41): the person's attaching, and what the door answered an act with files
  attaching: {
    attach: 'Attach', // K38
    attaching: 'Attaching…', // K38: a file being staged
    remove: 'Remove', // K38
    removeName: (name: string) => `Remove ${name}`, // own: a tile's Remove, its accessible name
    imageTooLarge: 'Larger than 16 MB.', // K38
    videoTooLarge: 'Larger than 64 MB.', // K38
    kind: 'Not a picture or a video the board takes.', // K38
    full: 'The board’s files are full.', // K38
    failed: 'Could not be attached; try again.', // K38
  },
  fileMissing: 'A file was no longer held, so nothing was applied. Attach it again, then choose again.', // K39
  filesWait: 'Waiting to send: the board here can’t take files right now.', // K41: in Send again's place, with no button
  // The Task Board's B8 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md, "The look", K43 to K52): the Later tab,
  // Defer and its menu, a deferred task's row, card and history, and what the door answered a Defer. The owner's words
  // are marked by their settlement; the rest are this document's own, for the owner to see in its pictures (M3)
  later: 'Later', // K43, the owner's: the tab between Open and Closed
  nothingDeferred: 'Nothing is deferred.', // own (K43): Later with no task under it
  defer: 'Defer', // K44, the owner's: beside Decline; and the date field's button (K45)
  deferMenu: (id: string) => `Defer ${id}`, // own: the menu's accessible name
  tomorrow: 'Tomorrow', // K45, the owner's
  nextWeek: 'Next week', // K45, the owner's
  pickDate: 'Pick a date…', // K45, the owner's
  noDate: 'No date', // K45, the owner's
  dayName: 'The day it comes back', // own: the date field's accessible name
  filesStay: 'Attached files stay on the card.', // own (K45, L23): the menu's first line while a file is attached
  deferWake: (asker: string) => `Wake ${asker} to tell it`, // own (K46): the menu's own wake box
  untilRow: (day: string) => `until ${day}`, // own (K47): a row under Later
  noDateRow: 'no date', // own (K47)
  deferredUntil: (day: string) => `Deferred until ${day}`, // own (K48): a deferred task's card
  deferredNoDate: 'Deferred, no date', // own (K48)
  moveToOpen: 'Move to Open', // own (K48)
  deferredIt: (day: string | null) => (day === null ? 'deferred it, no date' : `deferred it until ${day}`), // own (K49), after "You"
  untilPast: 'That day has already come. Pick a later one.', // own (K50)
  deferNotRead: 'Reading the board again before a Defer or a Move to Open can be sent.', // own: a host that no longer knows the door takes one, at the press (L16)
  // The Task Board's B8, M6 ("The look", K53 to K59): Dismiss, and who closed a task. The owner's words are marked by
  // their settlement; the rest are the plan's own, for the owner to see in its pictures (M6)
  dismiss: 'Dismiss', // K53, the owner's ("silently dismiss"): directly before Done
  dismissTitle: 'Close it as done. Nobody is told.', // own (K53): Dismiss's title
  dismissFiles: 'A dismissal carries no file. Remove it, or choose Done.', // own (K53, L39): its title while a file is attached
  doneBy: (name: string) => `Done by ${name}`, // K54: a task a session marked done, by the name the board draws for it
  dismissed: 'Dismissed', // K54: a task the person dismissed
  nobodyTold: 'Nobody was told.', // own (K55): under a dismissal's note
  dismissedIt: 'dismissed it', // own (K56), after "You": a dismissal a reopen undid
  keptAnySession: 'Any session can reopen it. It is kept for 30 days.', // K58, after the owner's R49: a done card that offers no Reopen, over the set's version 9
  dismissNotRead: 'Reading the board again before a Dismiss can be sent.', // own: a host that no longer knows the door takes one, at the press (L36)
  // The hosted store's H7 (docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, "The look", KS1 to KS10): a
  // board of several machines, drawn from copies. Words the composite or an owner's answer fixed are marked by their
  // source; the rest are that document's own, for the owner to see at its pictures (M2). A sentence that names a Mac takes
  // its name; the words above that say "this Mac" stay for a board of one with no machine (S15)
  allMachines: 'All machines', // own (KS2): the machine filter's first choice, and the control's words while it chooses none
  machine: 'Machine', // own: the machine filter's name, in its accessible name once one is chosen
  copyFrom: (mac: string, age: string) => `${mac} · copy from ${age} ago`, // KS3, ux-wave's answer 5 to Fleet Web
  // H8 (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, sections 3 to 5). `age` null: under a minute
  offline: silentWords, // since when is not known
  offlineCopy: (mac: string, age: string | null) => `${silentWords(mac)} · as of ${age === null ? 'just now' : `${age} ago`}`, // on a card of the Mac's
  offlineTasks: (mac: string, age: string | null) => `${silentWords(mac)} · its tasks as of ${age === null ? 'just now' : `${age} ago`}`, // at the list's head, where it speaks of several
  unreadCopy: (mac: string, age: string | null) => `${mac}’s tasks can’t be read just now · as of ${age === null ? 'just now' : `${age} ago`}`, // the Mac is up and its sminos is away; at the list's head and on a card
  loadingPart: (mac: string) => `Loading ${mac}’s tasks…`, // the hub's records of the Mac not all read yet
  // The hub cannot be used, by its cause: `why` leads the list's line, the card's, and the one before anything was read
  hubWhy: { unreachable: 'The hub can’t be reached', clock: 'This Mac’s clock is off, so the hub takes nothing from it', refused: 'The hub doesn’t accept this Mac’s sign-in' }, // the first is the design's; own: the other two
  hubDown: (why: string, at: string) => `${why} · other Macs’ tasks as of ${at}`,
  hubDownCard: (why: string, at: string) => `${why} · as of ${at}`,
  hubDownAtStart: (why: string) => `${why}, so tasks on your other Macs aren’t shown.`,
  hubDownActs: { unreachable: 'Nothing can be sent until the hub is back.', clock: 'Nothing can be sent until this Mac’s clock is right.', refused: 'Nothing can be sent until the hub accepts this Mac again.' }, // own: beside another Mac's acts, disabled meanwhile
  copyJustNow: (mac: string) => `${mac} · copy from just now`, // own (KS3): a copy listed within the minute
  noCopy: (mac: string) => `${mac} · no copy yet`, // own (KS3): the hub holds no list of the Mac's tasks
  waitingFor: (mac: string) => `Sent · waiting for ${mac}`, // KS4, KS5: the owner's F4
  handedTo: (mac: string) => `Sent · ${mac} has it`, // KS4, KS5: the owner's ruling of 2026-12-07 (ux-wave's proposal): a press its Mac has taken and not answered
  appliedUpdating: (mac: string) => `Applied on ${mac} · updating`, // own (KS4): an applied act the copy does not show yet
  // KS4 on a row, the same words in three parts: where the row has no room, the Mac's part is left out first and whole
  // (ux-wave), and the rest is never cut; the row names its Mac already
  waitingRow: (mac: string) => ({ lead: 'Sent · waiting', mac: ` for ${mac}`, tail: '' }),
  handedRow: (mac: string) => ({ lead: 'Sent', mac: ` · ${mac} has it`, tail: '' }),
  notAppliedRow: 'Not applied', // own (ux-wave): a row whose press was not applied, its note not closed yet
  notConfirmedRow: 'Not confirmed', // own (ux-wave): a row whose press's arrival is not known
  answerUnreadRow: 'Answer unread', // own: a row whose press's answer this version cannot read, which may have applied it
  appliedRow: (mac: string) => ({ lead: 'Applied', mac: ` on ${mac}`, tail: ' · updating' }),
  cancel: 'Take back', // own (KS5; ux-wave, the sheet's word for the same act): a press that waits at the hub
  movedToOpen: 'moved it to Open', // own (KS5), after "You": a Move to Open that waits, in the history
  notKnown: 'The connection dropped, so it is not known whether this was sent. Sending again is safe.', // KS6, ux-wave's (the same signed press again, under its key: never a second)
  putBack: 'Use this note', // own (KS7; ux-wave): the sent note in the field's words' place, on the sent line
  fieldComment: 'A comment', // own (KS5; ux-wave): the field's words while a done or a decline waits, when Comment is its one act
  filesNotKept: 'Its files were not kept: attach them again.', // own (KS7)
  stub: (mac: string) => `Too large to show here. Open it on ${mac}.`, // own (KS8)
  stubRow: 'too large to show here', // own (KS8; ux-wave): a stub row's second line, after its Mac
  stubRowAlone: 'Too large to show here', // own (KS8): the same, on a board with no Mac to name
  stubsHeading: 'Too large to show', // own (KS8; ux-wave): the heading of the stubs that are no blocking task's, after the class headings
  unreadOn: (count: number, mac: string) => `${count} ${count === 1 ? 'task' : 'tasks'} on ${mac} can’t be shown here. Open ${count === 1 ? 'it' : 'them'} on ${mac}.`, // own (KS9; ux-wave)
  partReadOnly: (mac: string) => `Nothing can be sent to ${mac} from here: it is set read-only.`, // own (KS10)
  partOff: (mac: string) => `Tasks are switched off on ${mac}.`, // own (KS10)
  partGone: (mac: string) => `${mac} is not shown: not heard from for 30 days. It is shown again once ${mac} is on and online.`, // own (KS10; ux-wave)
  partUnreadable: (mac: string) => `The tasks of ${mac} could not be read.`, // own: a part whose read failed, beside parts that read
  // KS7: why a press was not applied. A door's verdict keeps the card's words for it (above), "this Mac" given the Mac's name
  // Each leads with "Not applied:" (ux-wave), so a door's verdict reads in the store's own words here, not the card's
  notApplied: {
    closed: (mac: string) => `Not applied: already answered at ${mac}`, // the owner's F4
    unknownTask: (mac: string) => `Not applied: this task is no longer on ${mac}’s board.`, // own: `unknownTask` with the Mac's name
    stale: {
      done: 'Not applied: the task changed before your Done arrived. Your note is kept. Read the task again, then choose Done.',
      decline: 'Not applied: the task changed before your Decline arrived. Your reason is kept. Read the task again, then choose Decline.',
      reopen: 'Not applied: the task changed before your Reopen arrived. Read the task again, then choose Reopen.',
      defer: 'Not applied: the task or its deferral changed before your Defer arrived. Look at it again, then choose Defer.',
      undefer: 'Not applied: the task’s deferral changed before your Move to Open arrived. Look at it again, then choose Move to Open.',
      dismiss: 'Not applied: the task changed before your Dismiss arrived. Your note is kept. Read the task again, then choose Dismiss.',
    }, // own, after the card's (ux-wave: "Read the task again")
    open: (id: string) => `Not applied: ${id} was already reopened.`, // own, after B6's K28
    keyReused: 'Not applied: press it again to send it anew.', // own
    tooManyOpen: 'Not applied: the board holds its most open tasks. Close one, then reopen this.', // own, after K28
    full: (mac: string) => `Not applied: the task board on ${mac} has no room for this file.`,
    fileMissing: 'Not applied: a file was no longer held. Attach it again, then choose again.', // own, after K39
    untilPast: (day: string | null) => (day === null ? 'Not applied: that day has already come. Pick a later day.' : `Not applied: ${day} has already come. Pick a later day.`), // own (ux-wave): the day the press named, where its line is held
    'read-only': (mac: string) => `Not applied: ${mac} is set read-only.`, // own
    'switched-off': (mac: string) => `Not applied: tasks are switched off on ${mac}.`, // own
    'no-record': (mac: string) => `Not applied: ${mac} no longer shares this task.`, // own: `switched-off` with the detail `no-record`
    'old-door': (mac: string) => `Not applied: sminos on ${mac} needs an update to take this from here.`, // own
    'not-theirs': (mac: string) => `Not applied: you are no longer an owner of ${mac}.`, // own
    'not-proven': (mac: string) => `Not applied: ${mac} does not list this device. Pair it again at a Mac.`, // own
    'too-old': (mac: string) => `Not applied: ${mac} was not reached within 30 days.`, // own: a machine's `too-old`, and the hub's `expired`
    'machine-gone': (mac: string) => `Not applied: ${mac} has not been heard from for 30 days.`, // own: the hub's end
    unread: (mac: string) => `Not applied: ${mac} could not read it.`, // own: `malformed`, `not-here`
    unreadable: (mac: string) => `${mac} answered, and this version cannot read the answer. The task below is as ${mac} has it.`, // own: a receipt this build cannot read
    neverArrived: (mac: string) => `Not applied: it never reached ${mac}.`, // own (H8): the hub refused it as it came in, or never had it
    cancelled: 'Not applied: taken back.', // own: the hub's `cancelled`, where the sent note could not go back into the field by itself
  },
  // The Task Board's B9 (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md, "The look", K60 to K66): a
  // link's copy, its control in the app and the reader, all the plan's own, for the owner to see in its pictures (M3).
  // `made` is the copy's time as the board writes one with its day (formatDayTime)
  copies: {
    opensCopy: (made: string) => `Opens a copy made ${made}`, // own (K60): the title of a link that opens its copy
    openCopy: (made: string) => `Open the copy made ${made}`, // own (K61): the control beside a link that opens the file itself, its accessible name
    copied: (made: string) => `Copied ${made}`, // own (K62, K64): the reader's head and a picture's dialog
    download: 'Download', // own (K62)
    tooLong: 'This copy is too long to show here.', // own (K62): text past 1 MiB
    unshown: 'This copy can’t be shown here.', // own (K63): a copy of another kind where the surface cannot save one
    gone: 'This copy is no longer held.', // own (K65)
    failed: 'This copy couldn’t be read just now. Open it again to try again.', // own: a read that failed, not a copy gone
    loading: 'Loading…', // own: the reader while the copy is read
    close: 'Close', // own: the reader's close button, its accessible name
    linkInside: 'Links inside a file don’t open here.', // own (K66): the title of a link inside a copy's Markdown that is no web link
  },
  // The Task Board's B10 (docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md, "The look", K68 to K72): the line
  // under an act once the reader says what became of its notice. "Delivered" is the owner's (R53); the rest is the plan's
  // own, for the owner to see in its pictures (M2). A time is drawn as the history's are, its day where it is not today
  delivered: (who: string, at: string | null) => (at === null ? `Delivered to ${who}` : `Delivered to ${who} at ${at}`), // K68: "Delivered" the owner's; the rest own
  wokenAt: (asker: string, at: string | null) => (at === null ? `${asker} was woken for it` : `${asker} was woken for it at ${at}`), // own (K69), after K13's
  waiting: (who: string) => `A notice to ${who} is waiting to be delivered`, // own (K70)
  notDelivered: (who: string) => `Not delivered to ${who}; it reads it at its next start`, // own (K71): settled with nothing pushed, and no start has shown it yet
  noLongerWaiting: (who: string) => `A notice to ${who} is no longer waiting; what became of it was not recorded`, // own (K72): an older sminos settled it
} as const;

// A file's size as `sminos task show` prints it (the Task Board's B7, §29 as built): bytes under 1 KB, whole KB under
// 1 MB, MB to a tenth under 10 MB, whole MB above
function sizeOf(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return mb < 10 ? `${mb.toFixed(1)} MB` : `${Math.round(mb)} MB`;
}
