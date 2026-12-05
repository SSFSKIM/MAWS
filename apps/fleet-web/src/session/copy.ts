// The gate screens' words (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M3): adding to the Home
// Screen, pairing at a Mac, comparing the fingerprint, paired; and why the page cannot go on.
import type { HubError } from './hub';
import { PairingError } from './pairing';
import { PasskeyError } from './passkey';

export const GATE = {
  loading: 'Opening Fleet…',
  install: {
    heading: 'Add Fleet to your Home Screen',
    what: 'Fleet notifies you, and keeps you signed in, as an app on your Home Screen. Pair it from there.',
    steps: ['Tap Share in Safari’s toolbar.', 'Choose Add to Home Screen.', 'Open Fleet from your Home Screen.'],
    continue: 'Continue in the browser',
  },
  pair: {
    heading: 'Pair this browser',
    what: 'You pair once, at a Mac of your org. After that your passkey signs you in.',
    where: 'At your Mac, open Settings › Org in MAWS, choose Pair a device… and A browser with a passkey. Or run:',
    command: 'deployment admin pair --class web-cards',
    label: 'Pairing code',
    placeholder: 'smns-pair-v1.…',
    submit: 'Pair',
    pairing: 'Pairing…',
    expired: 'The last code ran out before a Mac approved it. Make a new one.',
    removed: 'A Mac removed this browser from the org. Forget it, then pair again.',
  },
  pending: {
    heading: 'Compare at your Mac',
    what: 'Your Mac shows the same characters. Approve there only if the two match.',
    waiting: (time: string) => `Waiting for the Mac’s approval, until ${time}.`,
    cancel: 'Cancel pairing',
  },
  listed: {
    heading: 'Paired',
    what: (org: string) => `This browser is a device of ${org}.`,
    signIn: 'Sign in with your passkey',
    signingIn: 'Signing in…',
  },
  /** On the pairing step: a browser that lost its record still holds its passkey, which signs it in with no Mac. */
  passkeyHeld: 'Paired already? Sign in with your passkey',
  foreign: {
    heading: 'Another person’s pairing',
    what: 'This browser holds the pairing of someone other than who is signed in. Forget it to pair your own.',
  },
  forget: 'Forget this pairing',
  /** After a sign-out whose drop of this browser's notifications the hub did not take. */
  pushNote: 'Notifications may still arrive on this browser until it is signed in again or the device is removed at a Mac.',
  failed: {
    'signed-out': 'Your sign-in has ended. Reload to sign in again.',
    'not-a-member': 'The hub doesn’t hold this sign-in as a member of its org.',
    unavailable: 'The hub didn’t answer.',
    refused: 'The hub refused.',
    site: 'This site couldn’t say which hub it is backed by.',
  },
  retry: 'Try again',
  reload: 'Reload',
} as const;

/** The states of a session that are neither the gate nor the signed-in page (M4). */
export const SESSION = {
  notEnded: {
    heading: 'Still signed in at the hub',
    what: 'This browser couldn’t reach the hub to end its session, so it is still signed in there. Try again to end it.',
    trying: 'Ending…',
  },
  anotherIdentity: {
    heading: 'Signed in as someone else',
    what: (email: string) => `Access signed this browser in as ${email}, but it holds a Fleet session of another sign-in. Only that sign-in can end it.`,
    how: 'Sign out of Access and sign in as that person, then try again.',
    signOut: 'Sign out of Access',
  },
} as const;

/** Access's own sign-out, on the host it guards. */
export const ACCESS_SIGN_OUT = '/cdn-cgi/access/logout';

/** Why a pairing did not start or finish, in the page's words. */
export function refusalOf(error: unknown): string {
  if (error instanceof PairingError) return error.message;
  if (error instanceof PasskeyError) {
    if (error.reason === 'excluded') return 'This browser already holds a passkey listed for you here. Sign in with it instead.';
    if (error.reason === 'cancelled') return 'No passkey was made: the prompt was dismissed. Try again.';
    return error.message;
  }
  const hub = error as Partial<HubError>;
  if (hub.reason === 'signed-out') return GATE.failed['signed-out'];
  if (hub.reason === 'refused') return `The hub refused the pairing${hub.error === undefined ? '' : ` (${hub.error})`}.`;
  if (hub.reason !== undefined) return `${GATE.failed.unavailable} ${GATE.retry}.`;
  return error instanceof Error ? error.message : String(error);
}
