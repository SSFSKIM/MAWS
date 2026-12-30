// The words of the last step of adding a machine, and of the terminal its setup is done in. What is there and what is
// missing is @shared/machine/ready's to say, in @shared/machine/condition's words.
export const READY = {
  addTitle: (machine: string) => `Add ${machine}`,
  setUpTitle: (machine: string) => `Set up ${machine}`,
  waiting: (machine: string) => `Added. Waiting for ${machine} to answer…`,
  looking: (machine: string) => `Looking at ${machine}…`,
  // said once the wait has lasted: nothing of it is lost by closing
  goesOn: (machine: string) => `It goes on by itself, also with this closed: ${machine} is in the sidebar, and can be chosen for a chat once it answers.`,
  before: 'Before you can chat there',
  sessions: 'If you start sessions in a terminal there',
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
  ended: (fault: string) => `That ended. ${fault}.`,
  // under it
  terminal: (machine: string) => `A terminal on ${machine}. MAWS looks again when the command ends.`,
  signIn: (machine: string) => `A terminal on ${machine}. ⌘-click the link it gives, sign in, and paste the code back here.`,
  byHand: (machine: string) => `Run this on ${machine}:`,
  stillRuns: (machine: string) => `Something still runs in the terminal on ${machine}. Closing this ends it.`,
  keep: 'Keep it open',
  endAndClose: 'End it and close',
} as const;
