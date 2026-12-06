// The `message` kind's seam (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, MS2, MS12 and M3's "The
// seam"): what the daemon gives the endpoint of the kind, in `question-seam.ts`'s shape: the switch, and the words door
// a reply reaches (M4). The kind reads its messages from the endpoint's own journal, which RL10 feeds, so the door is
// the one thing of the spine it is handed: each of its calls loads the spine as an event (`spine.ensure('event')`, which
// wakes no engine host), as fleet-seam.ts' do, and answers a failure, never a throw, while the spine cannot be loaded or
// its service fails. Only a press makes one.
//
// MS2's switch is read here, once, where the daemon builds the endpoint's extras, by H3's rule to the letter
// (`taskExtras`, task-store-seam.ts; H3's T2): an empty file in the daemon's profile directory says the kind was on here
// once, written before the kind is first given as on, so a switch unset after it was on gives the kind off and the hub
// drops what it held, where giving nothing would leave the hub serving it.
//
// Types alone from the endpoint module: an unenrolled daemon loads none of that chunk (endpoint-seam.ts's header).
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MessageOptions } from '../endpoint/index';
import type { WordsDoor } from '@shared/message-store/reply';
import type { SpineRoot } from '../services/spine-root';
import type { LazySpine } from './spine-seam';

/**
 * MS2: what `MAWS_MESSAGE_STORE` decides where it is not set and the kind was never on in this profile. False at landing:
 * turning it on starts the upload of the messages the Mac holds, and nothing reads the copy until Fleet View's FV4 has a
 * place for it. It turns true in the change that follows the sitting in which Fleet Web first shows the inbox.
 */
export const MESSAGE_STORE_DEFAULT_ON = false;

/** MS2: the empty file, in the daemon's own profile directory, that says the message kind was on here once. */
export const MESSAGE_STORE_MARKER = 'store-messages-was-on';

/** What the seam is given of the daemon. `defaultOn`: the suites' seam for `MESSAGE_STORE_DEFAULT_ON`. */
export type MessageSeamOwn = { profile: string; spine: Pick<LazySpine, 'ensure'>; defaultOn?: boolean };

/** MS12: `sminos words act` and its `--set`, through the spine's words service (SpineRoot.words). */
export function wordsDoor(spine: Pick<LazySpine, 'ensure'>): WordsDoor {
  const load = (): Promise<SpineRoot | null> => spine.ensure('event').catch(() => null);
  return {
    async doorSet() {
      const words = (await load())?.words;
      return (await words?.doorSet().catch(() => null)) ?? { is: 'unknown' };
    },
    async act(line, token, stands) {
      const words = (await load())?.words;
      return (await words?.act(line, token, stands).catch(() => null)) ?? { started: false };
    },
  };
}

/**
 * MS2's switch, from the daemon's own environment: `1`, the kind on, the marker written before it is given; `0`, the
 * kind built and off, so the hub drops what it held and the journal is emptied; unset (or any other value, said once),
 * `MESSAGE_STORE_DEFAULT_ON` decides, and while it is false the kind is off where the marker says it was on here once,
 * and nothing is handed to the endpoint where it was never on.
 */
export function messageExtras(own: MessageSeamOwn, env: Readonly<Record<string, string | undefined>>, log: (line: string) => void): { message?: MessageOptions } {
  const value = env.MAWS_MESSAGE_STORE;
  const said = value === '1' || value === '0';
  if (value !== undefined && !said) log('MAWS_MESSAGE_STORE is neither 1 nor 0; taken as unset');
  const marker = join(own.profile, MESSAGE_STORE_MARKER);
  let on: boolean;
  if (said) on = value === '1';
  else if (own.defaultOn ?? MESSAGE_STORE_DEFAULT_ON) on = true;
  else if (existsSync(marker)) on = false;
  else return {};
  if (on) {
    // Fail closed: a kind that synced with no marker would be handed nothing at a later start with the variable unset,
    // and the hub would keep this machine's messages, deaf to every removal, until its thirty days of silence
    try {
      writeFileSync(marker, '', { mode: 0o600 });
    } catch (error) {
      log(`the message kind's marker could not be written (${(error as NodeJS.ErrnoException).code ?? 'unknown'}); the kind is off`);
      on = false;
    }
  }
  return { message: { on, door: wordsDoor(own.spine) } };
}
