// The shell's words (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5, M7b; ux-wave's answers 1, 2, 4
// and 5): the page's name and its places, the way back inside a record, the Band, the notifications' ask and the menu's
// entry for them, and what a place says where the components have nothing to draw. A Mac behind is the components'.
import type { PushState } from '../push/push';

export const SHELL = {
  name: 'Fleet',
  menu: 'Menu',
  who: (email: string) => `Signed in as ${email}`,
  signOut: 'Sign out',
  signOutConfirm: {
    heading: 'Sign out of Fleet?',
    what: 'You sign in again with your passkey.',
    notifications: 'Notifications on this phone stop too.',
    cancel: 'Cancel',
  },
  signingOut: 'Signing out…',
  places: 'Places',
  where: 'Where you are',
  band: 'Not connected to the hub. Fleet keeps trying, and shows what it read last.',
  none: 'No machine shares its tasks and questions with Fleet yet.',
  noneNamed: 'This machine is not in Fleet, or it does not share its tasks and questions.',
  allQuestions: 'All questions',
  allTasks: 'All tasks',
  sheetLeft: (mac: string) => `These questions are no longer on this site. They are still on ${mac}.`, // shown on this page a moment ago
  /** A sheet of a session that ended never reaches the hub, a terminal's link to one among them, and a closed question is there for 14 days. */
  noSheet: (mac: string) => `No questions from this session are here. Those of a session that has ended, or closed more than 14 days ago, are on ${mac} alone: open its questions there.`,
  closedSheets: (n: number) => `Nothing open, closed in the last 14 days (${n})`,
  closedCount: (n: number) => (n === 1 ? '1 question' : `${n} questions`),
  stopped: 'stopped', // in the bar, on a stopped session's sheet
  showOutline: 'Show questions',
  hideOutline: 'Hide questions',
} as const;

/** Why notifications are not registered, by `PushState`'s `why`, each offering a try again. */
const UNSYNCED: Record<Extract<PushState, { kind: 'unsynced' }>['why'], (said: string) => string> = {
  'no-kinds': () => 'Notifications are not ready. Reload Fleet · Try again',
  unreachable: () => 'Notifications: the hub did not answer · Try again',
  refused: (said) => `Notifications: the hub refused (${said}) · Try again`,
  browser: (said) => `Notifications: this browser would not subscribe (${said}) · Try again`,
};

export const NOTIFY = {
  ask: {
    what: 'Get a notification when a task waits for you or a session asks you a question.',
    on: 'Turn on notifications',
    notNow: 'Not now',
    turningOn: 'Turning on notifications…',
    retry: 'Try again',
    close: 'Close',
  },
  /** The menu's lasting entry: what the state is, and what a press does. */
  entry(state: PushState, busy: boolean): { label: string; acts: boolean } {
    if (busy) return { label: 'Notifications: working…', acts: false };
    switch (state.kind) {
      case 'reading':
        return { label: 'Notifications…', acts: false };
      case 'on':
        return { label: 'Notifications on · Turn off', acts: true };
      case 'off':
        return { label: 'Turn on notifications', acts: true };
      case 'denied':
        return { label: 'Notifications are blocked. Allow them for Fleet in Settings', acts: false };
      case 'needs-install':
        return { label: 'Add Fleet to your Home Screen for notifications', acts: false };
      case 'unsupported':
        return { label: 'This browser does not support notifications', acts: false };
      case 'unsynced':
        return { label: UNSYNCED[state.why](state.said ?? 'no reason given'), acts: true };
    }
  },
} as const;
