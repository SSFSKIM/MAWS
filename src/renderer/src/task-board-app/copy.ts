// The app's words around the Task Board (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md, "The look", N1 to
// N3). The board's own words are B2's (R/task-board/copy.ts); these are the row and the page's edges. "own" marks a
// string neither the frames nor the document give, for the owner's eye at M5.
export const TASKS = {
  row: 'Tasks', // N1: the sidebar's row, as frame 1 draws it
  // N2: what the row's count says beside its number, for a reader that does not see the mark or the tone (own)
  blocking: (n: number) => (n === 1 ? 'blocking task' : 'blocking tasks'),
  open: (n: number) => (n === 1 ? 'open task' : 'open tasks'),
  off: 'The task board is off on this Mac.', // own: the page opened while the board's switch is off (Q2)
  notRead: 'This task is being read again.', // B2's page's words for a new act on a task not yet read since the link came back (Q5)
  unsent: 'this Mac’s services were away; press it again once the task is read', // own: after B2's "Not sent: ", an act main never sent (Q5)
  // M3 (N9, N10): a task's line on a session's surfaces. "Open" is frame 6's; its accessible name is own
  openLine: 'Open',
  doneWakes: 'Done also wakes this session', // own: the card's Done where the page would draw its wake box ticked
  openLineName: (task: string) => `Open ${task} on the task board`,
  // A session's open tasks on its cards (its heading as the "Waiting for you" card's), and a task's number in its messages
  sessionCard: 'Tasks for you',
  moreName: (n: number) => `${n} more, on the Tasks page`,
  mentionName: (task: string, title: string) => `Open ${task}: ${title}`,
  // The hosted store's H8 (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 4): the notice that an act on
  // another Mac's task was not applied, told away from its card. `when`: of one pressed before MAWS last opened.
  notApplied: (mac: string, what: string) => `Not applied on ${mac}: ${what}`,
  notAppliedFrom: (act: string, when: string, mac: string, what: string) => `Your ${act} from ${when} was not applied on ${mac}: ${what}`,
  changedBefore: (title: string, act: string | null) => `“${title}” changed before ${act === null ? 'it' : `your ${act}`} arrived.`,
  answeredThere: (title: string) => `“${title}” was already answered there.`,
  because: (title: string, why: string) => `“${title}” · ${why}`,
  unreadable: (mac: string, act: string | null, when: string | null, title: string) => `${mac} answered your ${act ?? 'act'}${when === null ? '' : ` from ${when}`} on “${title}”, and this version cannot read the answer.`, // own: it may have been applied
  yesterday: 'yesterday',
  pathElsewhere: (mac: string) => `This file is on ${mac}`, // own: a path link on a card of a Mac that is not reached now, or none of whose sessions is here
} as const;
