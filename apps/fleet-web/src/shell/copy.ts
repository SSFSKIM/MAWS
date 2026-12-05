// The shell's words (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5; ux-wave's answers 1, 2, 4 and
// 5): the page's name and its places, the way back inside a record, the Band, the notifications' ask and the menu's
// entry for them, and a sleeping Mac's copy.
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
  none: 'No Mac shares its tasks and questions with Fleet yet.',
  noneNamed: 'This Mac is not in Fleet, or it does not share its tasks and questions.',
  allMacs: 'All Macs',
  elsewhere: {
    heading: 'Nothing at this address',
    what: 'Fleet has no page at this address. The address may be wrong, or this part of Fleet is not built yet.',
    to: (place: string) => `Go to ${place}`,
  },
  /** A sleeping Mac's line: the time of its copy, relative; exact on a press. */
  copyFrom: (when: string) => `copy from ${when}`,
  noCopy: 'no copy yet',
  record: {
    task: 'Fleet cannot show tasks yet. This task will open here when it can.',
    sheet: 'Fleet cannot show questions yet. This session’s questions will open here when it can.',
  },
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
