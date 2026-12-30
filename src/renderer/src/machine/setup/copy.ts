import type { Press } from '@shared/machine/condition';

// The words of the last step of adding a machine, and of the terminal its setup is done in. What is there and what is
// missing is @shared/machine/ready's to say, in @shared/machine/condition's words.
export const READY = {
  addTitle: (machine: string) => `Add ${machine}`,
  setUpTitle: (machine: string) => `Set up ${machine}`,
  added: 'Added. ',
  waiting: (machine: string) => `Waiting for ${machine} to answer…`,
  // said once the wait has lasted: nothing of it is lost by closing
  goesOn: (machine: string) => `It goes on by itself, also with this closed: ${machine} is in the sidebar, and can be chosen for a chat once it answers.`,
  // the link was cut while something they started there runs
  runsOn: 'What you started there goes on meanwhile.',
  before: 'Before you can chat there',
  sessions: 'If you start sessions in a terminal there',
  // the last row, once a chat can be had there (RW10 G11, P6)
  likeTitle: 'Make it like this Mac',
  like: (machine: string) => `Your chats on ${machine} can have the plugins, skills, connectors and instructions they have here. It can wait.`,
  seeList: 'See the list…',
  far: (ended: number, all: number) => `${ended} of ${all} done. It goes on with this closed too.`,
  howItWent: 'How it went',
  done: 'Done',
  useInChat: 'Use in this chat',
  newChat: 'New chat there',
  checking: 'Checking…',
  connecting: 'Waiting for sminos to connect…',
  stop: 'Stop',
  close: 'Close',
  tryAgain: 'Try again',
  copy: 'Copy',
  copied: 'Copied',
  // beside the row while its terminal is open
  opening: 'Opening a terminal there…',
  pressReturn: 'Press Return in the terminal to run it.',
  running: (machine: string) => `Running on ${machine}`,
  paste: 'The terminal wasn’t ready for the line, so it wasn’t typed. Paste it yourself:',
  ended: (press: Press): string =>
    press === 'install-claude' ? 'It ended without Claude Code.'
    : press === 'sign-in-claude' ? 'It ended without a sign-in.'
    : press === 'install-sminos' ? 'It ended without sminos.'
    : 'It ended, and sminos isn’t connected yet.',
  title: (press: Press): string => (press === 'install-claude' ? 'Install Claude Code' : press === 'sign-in-claude' ? 'Sign in to Claude Code' : press === 'update-maws' ? 'Update MAWS' : 'Terminal sessions'),
  notEnded: (machine: string) => `${machine} didn’t end this terminal: it is still open there. Try again.`,
  elsewhere: (machine: string) => `Another MAWS window is setting ${machine} up. Go on there, or close it there first.`,
  // an update waits for what was begun there before it
  otherRuns: (machine: string, press: Press) => `Something else still runs in the terminal on ${machine}: ${READY.title(press)}. Finish it first, then update MAWS.`,
  showIt: 'Show it',
  // under it
  terminal: (machine: string) => `A terminal on ${machine}. MAWS looks again when the command ends.`,
  signIn: (machine: string) => `A terminal on ${machine}. ⌘-click the link it gives, sign in, and paste the code back here.`,
  gone: (machine: string) => `The terminal on ${machine} ended before it was ready.`,
  byHand: (machine: string) => `Run this on ${machine}:`,
  stillRuns: (machine: string) => `Something still runs in the terminal on ${machine}. Closing this ends it.`,
  keep: 'Keep it open',
  endAndClose: 'End it and close',
} as const;
