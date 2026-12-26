// The `inbox` kind's seam (docs/doperpowers/specs/2026-12-27-hosted-messages-design.md): the Messages service of the
// spine as the endpoint's kind reads it, the words door a reply reaches, and the kind's switch.
//
// The mark says, with no spine, whether the records would differ. Nothing they hold changes while the spine is not
// loaded but by time alone, so a loaded spine is asked at each word of a change (at most every `LOOK_MS` where only a
// session moved, since working sessions move all the time) and once an hour's turn may have changed something; the
// answer stands while the spine is away. It is kept on disk: a unit daemon starts again after every release of the spine,
// and a mark that began anew at each start would load the spine that was just let go.
//
// Types alone from the endpoint module: an unenrolled daemon loads none of that chunk (endpoint-seam.ts's header).
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { InboxSource } from '@shared/inbox-store/source';
import type { InboxOptions } from '../endpoint/index';
import type { SpineRoot } from '../services/spine-root';
import { wordsDoor } from './message-seam';
import type { LazySpine, SpineState } from './spine-seam';

/** What `MAWS_INBOX_STORE` decides where it is not set and the kind was never on in this profile. It turns true in a change of its own, after the staging check. */
export const INBOX_STORE_DEFAULT_ON = false;
/** The empty file, in the daemon's own profile directory, that says the kind was on here once. */
export const INBOX_STORE_MARKER = 'store-inbox-was-on';
export const INBOX_MARK_FILE = 'store-inbox-mark.json';
const SOON_MS = 300;
const LOOK_MS = 5_000;

/** `mark`: what the kind is told. `shown`: the service's own mark it stands for; null while no loaded spine has said. */
interface Kept { mark: string; shown: string | null; until: number | null }
const isKept = (value: unknown): value is Kept => {
  const { mark, shown, until } = (value ?? {}) as Partial<Record<keyof Kept, unknown>>;
  return typeof mark === 'string' && mark !== '' && (shown === null || typeof shown === 'string') && (until === null || typeof until === 'number');
};

export interface InboxSeam {
  extras: { inbox?: InboxOptions };
  /** The spine's state moved (the lazy spine's `onState`). */
  spineState(state: SpineState): void;
}

export function inboxSource({ ensure, root, file, now = Date.now, log }: { ensure: LazySpine['ensure']; root(): SpineRoot | null; file: string; now?(): number; log(line: string): void }): InboxSource & Pick<InboxSeam, 'spineState'> {
  const load = (): Promise<SpineRoot | null> => ensure('event').catch(() => null);
  const watchers = new Set<() => void>();
  let kept: Kept | null = null;
  let attached: { root: SpineRoot; off: () => void } | null = null;
  let moved = false; // something was told since the service was last asked
  let timer: { at: number; stop: ReturnType<typeof setTimeout> } | null = null;

  const unknown = (): Kept => ({ mark: `new-${randomUUID()}`, shown: null, until: null });
  function held(): Kept {
    if (kept !== null) return kept;
    try {
      const read: unknown = JSON.parse(readFileSync(file, 'utf8'));
      if (isKept(read)) return (kept = read);
    } catch {
      // none yet, or cut short
    }
    const first = unknown(); // the first read makes it known
    keep(first);
    return first;
  }
  function keep(next: Kept): void {
    if (kept !== null && next.mark === kept.mark && next.shown === kept.shown && next.until === kept.until) return;
    kept = next;
    try {
      writeFileSync(file, JSON.stringify(next), { mode: 0o600 });
    } catch (error) {
      log(`the inbox kind's mark could not be kept (${(error as NodeJS.ErrnoException).code ?? 'unknown'})`);
    }
  }
  function tell(): void {
    for (const changed of [...watchers]) changed();
  }

  // The service's answer: another than the one the mark stands for is another mark
  function took(answer: { mark: string; until: number }): void {
    const { mark, shown } = held();
    const same = shown === null || shown === answer.mark;
    moved = false;
    keep({ mark: same ? mark : answer.mark, shown: answer.mark, until: answer.until });
    if (!same) tell();
  }
  function look(from: SpineRoot | null = root()): void {
    if (from?.messages === undefined) return;
    try {
      took(from.messages.inbox.now());
    } catch (error) {
      log(`the inbox could not be counted (${(error as Error).name})`);
    }
  }
  function lookIn(ms: number): void {
    const at = now() + ms;
    if (timer !== null && timer.at <= at) return;
    if (timer !== null) clearTimeout(timer.stop);
    timer = { at, stop: setTimeout(() => {
      timer = null;
      look();
    }, ms) };
    timer.stop.unref?.();
  }

  function follow(): void {
    const loaded = watchers.size === 0 ? null : root();
    if (loaded === (attached?.root ?? null)) return;
    if (attached !== null) {
      const { root: last, off } = attached;
      off();
      attached = null;
      if (timer !== null) clearTimeout(timer.stop);
      timer = null;
      if (moved && loaded === null) look(last); // the spine is being let go, its parts still there
    }
    if (loaded?.messages === undefined) return;
    attached = {
      root: loaded,
      off: loaded.messages.inbox.onMoved((soon) => {
        moved = true;
        lookIn(soon ? SOON_MS : LOOK_MS);
      }),
    };
    moved = true; // another app's spine may have moved it since
    lookIn(SOON_MS);
  }

  const act = async (run: (messages: NonNullable<SpineRoot['messages']>) => void): Promise<boolean> => {
    const messages = (await load())?.messages;
    if (messages === undefined) return false;
    try {
      run(messages);
      return true;
    } catch (error) {
      log(`an act on the inbox failed (${(error as Error).name}); it is tried again`);
      return false;
    }
  };

  return {
    mark() {
      const { mark, until } = held();
      if (until === null || now() < until) return mark;
      if (root()?.messages !== undefined) look();
      else keep(unknown());
      return held().mark;
    },
    watch(changed) {
      watchers.add(changed);
      follow();
      return () => {
        watchers.delete(changed);
        follow();
      };
    },
    async read(asked) {
      const messages = (await load())?.messages;
      if (messages === undefined) return null;
      try {
        const answer = messages.inbox.read(asked);
        took(answer);
        return { mark: held().mark, records: answer.records };
      } catch (error) {
        log(`the inbox could not be read (${(error as Error).name})`);
        return null;
      }
    },
    saw: (names) => act((messages) => messages.inbox.saw(names)),
    replied: (reply) => act((messages) => messages.inbox.replied(reply)),
    spineState: () => follow(),
  };
}

/**
 * The switch, from the daemon's own environment: `1`, the kind on, the marker written before it is given; `0`, the kind
 * built and off, so the hub drops what it held; unset (or any other value, said once), `INBOX_STORE_DEFAULT_ON`
 * decides, and while it is false the kind is off where the marker says it was on here once, and nothing is handed to the
 * endpoint where it was never on.
 */
export function inboxSeam(own: { profile: string; spine: Pick<LazySpine, 'ensure' | 'root'> }, env: Readonly<Record<string, string | undefined>>, log: (line: string) => void): InboxSeam {
  const value = env.MAWS_INBOX_STORE;
  const said = value === '1' || value === '0';
  if (value !== undefined && !said) log('MAWS_INBOX_STORE is neither 1 nor 0; taken as unset');
  const marker = join(own.profile, INBOX_STORE_MARKER);
  let on: boolean;
  if (said) on = value === '1';
  else if (INBOX_STORE_DEFAULT_ON) on = true;
  else if (existsSync(marker)) on = false;
  else return { extras: {}, spineState: () => {} };
  if (on) {
    // Fail closed: a kind that synced with no marker would be handed nothing at a later start with the variable unset,
    // and the hub would keep this machine's messages, deaf to every removal, until its thirty days of silence
    try {
      writeFileSync(marker, '', { mode: 0o600 });
    } catch (error) {
      log(`the inbox kind's marker could not be written (${(error as NodeJS.ErrnoException).code ?? 'unknown'}); the kind is off`);
      on = false;
    }
  }
  const { spineState, ...source } = inboxSource({ ensure: own.spine.ensure, root: own.spine.root, file: join(own.profile, INBOX_MARK_FILE), log });
  return { extras: { inbox: { on, source, door: wordsDoor(own.spine) } }, spineState };
}
