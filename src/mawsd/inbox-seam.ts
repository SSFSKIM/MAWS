// The `inbox` kind's seam (docs/doperpowers/specs/2026-12-27-hosted-messages-design.md): the Messages service of the
// spine as the endpoint's kind reads it, the words door a reply reaches, and the kind's switch.
//
// The mark says, with no spine, whether the records would differ. Nothing they hold changes while the spine is not
// loaded but by time alone, so a loaded spine is asked at each word of a change (at most every `LOOK_MS` where only a
// session moved, since working sessions move all the time) and once an hour's turn may have changed something; the
// answer stands while the spine is away. It is kept on disk: a unit daemon starts again after every release of the spine,
// and a mark that began anew at each start would load the spine that was just let go. While a loaded spine is followed the
// file says so (`open`), until the last look as it is let go: a daemon that died in between begins a new mark.
//
// The file also holds since when the machine has had the one owner it has: a reply's words are its writer's alone, and
// one made before that may be another's.
//
// A message comes from sminos whether or not the app is open, and the session that said it is not in the index until the
// engine host has looked at the transcripts, which it does for the app, the local page or another machine's app. Until then
// the message has no title and is never unread, so the seam asks for that look itself (`discover`) for a session not met.
//
// Types alone from the endpoint module: an unenrolled daemon loads none of that chunk (endpoint-seam.ts's header).
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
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
/** Longer than a look is taken to be fresh (discovery-wake.ts, `DISCOVERY_FRESH_MS`), within which asking again does nothing. */
const SEEK_MS = 35_000;
const SEEKS = 3; // for one session: its transcript may be gone

/** `mark`: what the kind is told. `shown`: the service's own mark it stands for; null while no loaded spine has said. */
interface Kept { mark: string; shown: string | null; until: number | null; open?: boolean; owner?: { id: string | null; since: number }; sought?: Record<string, number> }
const isKept = (value: unknown): value is Kept => {
  const { mark, shown, until, owner } = (value ?? {}) as Partial<Record<keyof Kept, unknown>>;
  const { id, since } = (owner ?? { id: null, since: 0 }) as Partial<Record<'id' | 'since', unknown>>;
  return typeof mark === 'string' && mark !== '' && (shown === null || typeof shown === 'string') && (until === null || typeof until === 'number') && (id === null || typeof id === 'string') && typeof since === 'number';
};

export interface InboxSeam {
  extras: { inbox?: InboxOptions };
  /** The spine's state moved (the lazy spine's `onState`). */
  spineState(state: SpineState): void;
  /** A release's work is done, and its parts still stand (the lazy spine's `settled`). */
  spineSettled(root: SpineRoot): void;
}

export function inboxSource({ ensure, root, discover, file, now = Date.now, log }: { ensure: LazySpine['ensure']; root(): SpineRoot | null; discover(): void; file: string; now?(): number; log(line: string): void }): InboxSource & Pick<InboxSeam, 'spineState' | 'spineSettled'> {
  const load = (): Promise<SpineRoot | null> => ensure('event').catch(() => null);
  const watchers = new Set<() => void>();
  let kept: Kept | null = null;
  let attached: { root: SpineRoot; off: () => void } | null = null;
  let moved = false; // something was told since the service was last asked
  let timer: { at: number; stop: ReturnType<typeof setTimeout> } | null = null;

  const unknown = (last?: Kept): Kept => ({ mark: `new-${randomUUID()}`, shown: null, until: null, owner: last?.owner, sought: last?.sought });
  function held(): Kept {
    if (kept !== null) return kept;
    let last: Kept | undefined;
    let lost = false;
    try {
      const read: unknown = JSON.parse(readFileSync(file, 'utf8'));
      if (isKept(read)) last = read;
      else lost = true;
    } catch (error) {
      lost = (error as NodeJS.ErrnoException).code !== 'ENOENT';
    }
    if (last !== undefined && last.open !== true) return (kept = last);
    const first = unknown(last); // the first read makes it known
    if (lost) first.owner = { id: null, since: now() }; // who owned the machine before is not known: no earlier reply's words are told
    keep(first);
    return first;
  }
  let written = '';
  function keep(next: Kept): void {
    kept = { ...next, open: attached !== null };
    const text = JSON.stringify(kept);
    if (text === written) return;
    try {
      writeFileSync(`${file}.tmp`, text, { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
      written = text;
    } catch (error) {
      log(`the inbox kind's mark could not be kept (${(error as NodeJS.ErrnoException).code ?? 'unknown'})`);
    }
  }
  function tell(): void {
    for (const changed of [...watchers]) changed();
  }

  // The service's answer: another than the one the mark stands for is another mark
  function took(answer: { mark: string; until: number; strangers: readonly string[] }): void {
    const { mark, shown, owner, sought } = held();
    const same = shown === null || shown === answer.mark;
    moved = false;
    keep({ mark: same ? mark : answer.mark, shown: answer.mark, until: answer.until, owner, sought });
    if (!same) tell();
    seek(answer.strangers);
  }
  let soughtAt = Number.NEGATIVE_INFINITY;
  function seek(strangers: readonly string[]): void {
    // How often each was asked for is kept with the mark: a daemon that starts again would ask anew for one that is gone
    const { sought: before } = held();
    const sought = Object.fromEntries(strangers.flatMap((id) => (typeof before?.[id] === 'number' ? [[id, before[id]]] : [])));
    const missing = strangers.filter((id) => (sought[id] ?? 0) < SEEKS);
    if (missing.length === 0) return;
    const wait = soughtAt + SEEK_MS - now();
    if (wait > 0) return void (attached !== null && lookIn(wait));
    soughtAt = now();
    for (const id of missing) sought[id] = (sought[id] ?? 0) + 1;
    keep({ ...held(), sought });
    discover();
    if (attached !== null) lookIn(SEEK_MS);
  }
  function look(from: SpineRoot | null = attached?.root ?? root()): void {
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

  function leave(): void {
    attached?.off();
    attached = null;
    if (timer !== null) clearTimeout(timer.stop);
    timer = null;
  }
  /** The last look, the followed spine's parts still there. */
  function finish(): void {
    if (attached === null) return;
    if (moved) look();
    leave();
    keep(moved ? unknown(held()) : held());
  }
  function follow(): void {
    const loaded = root();
    if (attached !== null && attached.root !== loaded) {
      leave(); // gone with no last look
      keep(unknown(held()));
    }
    if (attached !== null || loaded?.messages === undefined || watchers.size === 0) return;
    held(); // what was known before this spine, as it was kept
    attached = {
      root: loaded,
      off: loaded.messages.inbox.onMoved((soon) => {
        moved = true;
        lookIn(soon ? SOON_MS : LOOK_MS);
      }),
    };
    keep(held());
    moved = true; // another app's spine may have moved it since
    lookIn(SOON_MS);
  }

  const act = async <T>(run: (messages: NonNullable<SpineRoot['messages']>) => T): Promise<T | null> => {
    const messages = (await load())?.messages;
    if (messages === undefined) return null;
    try {
      return run(messages);
    } catch (error) {
      log(`an act on the inbox failed (${(error as Error).name}); it is tried again`);
      return null;
    }
  };

  return {
    mark() {
      const { mark, until } = held();
      if (until === null || now() < until) return mark;
      if ((attached?.root ?? root())?.messages !== undefined) look();
      else keep(unknown(held()));
      return held().mark;
    },
    watch(changed) {
      watchers.add(changed);
      follow();
      return () => {
        watchers.delete(changed); // the spine is followed to its last look: a daemon stops the endpoint first
      };
    },
    async read(asked) {
      const messages = (await load())?.messages;
      if (messages === undefined) return null;
      try {
        const last = held().owner;
        const owner = last?.id === asked.owner && last !== undefined ? last : { id: asked.owner, since: last === undefined ? 0 : now() };
        keep({ ...held(), owner });
        const answer = messages.inbox.read({ repliesFrom: asked.owner === null ? Number.POSITIVE_INFINITY : owner.since });
        took(answer);
        return { mark: held().mark, records: answer.records };
      } catch (error) {
        log(`the inbox could not be read (${(error as Error).name})`);
        return null;
      }
    },
    saw: (names, holds) => act((messages) => (holds() ? messages.inbox.saw(names) : null)),
    replied: async (reply) => (await act((messages) => (messages.inbox.replied(reply), true))) !== null,
    spineState: (state) => {
      if (state !== 'releasing') follow(); // followed until its last look (`spineSettled`)
    },
    spineSettled: (from) => {
      if (attached?.root === from) finish();
    },
  };
}

/**
 * The switch, from the daemon's own environment: `1`, the kind on, the marker written before it is given; `0`, the kind
 * built and off, so the hub drops what it held; unset (or any other value, said once), `INBOX_STORE_DEFAULT_ON`
 * decides, and while it is false the kind is off where the marker says it was on here once, and nothing is handed to the
 * endpoint where it was never on.
 */
export function inboxSeam(own: { profile: string; spine: Pick<LazySpine, 'ensure' | 'root'>; discover(): void }, env: Readonly<Record<string, string | undefined>>, log: (line: string) => void): InboxSeam {
  const value = env.MAWS_INBOX_STORE;
  const said = value === '1' || value === '0';
  if (value !== undefined && !said) log('MAWS_INBOX_STORE is neither 1 nor 0; taken as unset');
  const marker = join(own.profile, INBOX_STORE_MARKER);
  let on: boolean;
  if (said) on = value === '1';
  else if (INBOX_STORE_DEFAULT_ON) on = true;
  else if (existsSync(marker)) on = false;
  else return { extras: {}, spineState: () => {}, spineSettled: () => {} };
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
  const { spineState, spineSettled, ...source } = inboxSource({ ensure: own.spine.ensure, root: own.spine.root, discover: own.discover, file: join(own.profile, INBOX_MARK_FILE), log });
  return { extras: { inbox: { on, source, door: wordsDoor(own.spine) } }, spineState, spineSettled };
}
