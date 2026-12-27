// The gate screens' words (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M3): adding to the Home
// Screen, pairing at a Mac, comparing the fingerprint, paired; and why the page cannot go on.
import type { HubError } from './hub';
import { PairingError } from './pairing';
import { PasskeyError } from './passkey';

export const GATE = {
  loading: 'Opening Fleet…',
  install: {
    heading: 'Add Fleet to your Home Screen',
    what: 'Add Fleet to your Home Screen to get notifications and stay signed in. Then pair from the app.',
    steps: ['Tap Share in your browser.', 'Choose Add to Home Screen.', 'Open Fleet from your Home Screen.'],
    continue: 'Continue in the browser',
  },
  pair: {
    heading: 'Pair this browser',
    what: 'You pair once, at a machine of your org. After that your passkey signs you in.',
    where: 'On a Mac, open Settings › Org in MAWS, choose Pair a device… and A browser with a passkey. Or run:',
    command: 'deployment admin pair --class web-cards',
    label: 'Pairing code',
    placeholder: 'smns-pair-v1.…',
    submit: 'Pair',
    pairing: 'Pairing…',
    expired: 'The pairing expired before your machine approved it. Make a new code there.',
    removed: 'A machine removed this browser from the org. Tap “Forget this pairing”, then pair again.',
  },
  pending: {
    heading: 'Compare at your machine',
    what: 'Check that your machine shows these same characters. Approve there only if they match.',
    waiting: (time: string) => `Waiting for the machine’s approval, until ${time}.`,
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
    heading: 'Another account’s pairing',
    what: 'This browser is paired for a different account than the one signed in now. Tap “Forget this pairing” to pair it for yourself.',
  },
  forget: 'Forget this pairing',
  /** Under the paired browser's forget: what it clears, and where the device itself is removed. */
  forgetWhat: 'Forgetting clears the pairing from this browser only. The org lists this device until it is removed at a machine.',
  /** After a sign-out whose drop of this browser's notifications the hub did not take. */
  pushNote: 'Notifications may still arrive on this browser until it is signed in again or the device is removed at a machine.',
  /** Why the page cannot go on, and what to do: each failed screen's heading and line. */
  failed: {
    'signed-out': { heading: 'You are signed out of Access', what: 'Reload Fleet to sign in again.' },
    'not-a-member': { heading: 'This account is not a member of the org', what: 'Sign out of Access, then sign in with an account that is a member.' },
    unavailable: { heading: 'The hub did not answer', what: 'Check this device’s connection, then try again.' },
    refused: { heading: 'The hub refused', what: 'The hub would not say which account is signed in. Try again.' },
    site: { heading: 'Fleet could not read this site’s settings', what: 'Try again.' },
  },
  retry: 'Try again',
  reload: 'Reload',
} as const;

/** The states of a session that are neither the gate nor the signed-in page (M4). */
export const SESSION = {
  notEnded: {
    heading: 'This browser may still be signed in',
    what: 'Fleet could not reach the hub to sign this browser out, so it may still be signed in there. Try again to sign out.',
    trying: 'Signing out…',
  },
  anotherIdentity: {
    heading: 'Signed in as another account',
    what: (email: string) => `You are signed in to Access as ${email}. This browser is still signed in to Fleet as a different account. Only that account can sign it out.`,
    how: 'Sign out of Access, sign in with that account, then open Fleet again.',
    signOut: 'Sign out of Access',
  },
} as const;

/** Access's own sign-out, on the host it guards. */
export const ACCESS_SIGN_OUT = '/cdn-cgi/access/logout';

/** Why a pairing did not start or finish, in the page's words. */
export function refusalOf(error: unknown): string {
  if (error instanceof PairingError) return error.message;
  if (error instanceof PasskeyError) {
    if (error.reason === 'excluded') return 'This browser already holds a passkey listed for your account here. Sign in with it instead.';
    if (error.reason === 'cancelled') return 'No passkey was made: the prompt was dismissed. Try again.';
    return error.message;
  }
  const hub = error as Partial<HubError>;
  if (hub.reason === 'signed-out') return `${GATE.failed['signed-out'].heading}. ${GATE.failed['signed-out'].what}`;
  if (hub.reason === 'refused') return `The hub refused the pairing${hub.error === undefined ? '' : ` (${hub.error})`}.`;
  if (hub.reason !== undefined) return `${GATE.failed.unavailable.heading}. ${GATE.retry}.`;
  return error instanceof Error ? error.message : String(error);
}
