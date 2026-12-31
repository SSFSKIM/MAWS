// The owner's acts as the page sends them (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M4; the
// store's sections 4 and 5): a press is built from what a component's host hands over, named by a key made for it
// alone, and signed by the session's key with its certificate, with no gesture. The machine's door decides it; the page
// sends it and follows its fate.
//
// The hub takes a press within a minute of its signing (`STORE_CLOCK_MS`), so the same bytes, the ones signed for, are
// sent again while that minute lasts and the site is not reached; a tab that slept through a wait sends nothing once it
// passed. Past it the page asks for the press by its key. A miss there proves nothing: the hub checks a press's age and
// records it in separate steps, so a lookup can miss a press it already took in, and a browser's clock ahead of the
// hub's ends the page's minute early. So a press never becomes another press: its outcome is told as unknown, under its
// own key, and trying again sends the same bytes, which the hub takes once, answers as the same press, or refuses as too
// old. A refusal is the press's answer and is never sent again.
//
// Once a send has gone unanswered the press may stand at the hub, so whatever fails after it (a refusal of a later send,
// a lost session at the lookup) leaves the outcome unknown too, never refused: a press told as not sent is one the owner
// presses again, as another press.
//
// A task's press is read, before it is signed, as its machine will read it (`readPressLine`): one the machine would refuse
// whatever became of the task, a deferral that does not name the one its card showed among them, is never sent (H8's
// section 4).
//
// A file is uploaded before the press that names it (H1 as it landed, 1).
//
// A component's host is handed `press` and `again` (M7a; H7's Z7): `press` answers `Pressed`, the three ends of
// `pressAct` (taken, unknown, refused) as the components read them, and never rejects; `again` sends a press of unknown
// arrival again by its kept retry. Each press settled is told to the copy with its lines (`noteSent`).
import type { Pressed } from '@shared/store-host/host';
import { signPress, STORE_CLOCK_MS, STORE_KINDS, type CertifiedKey, type Hex64, type MemberId, type PressFate, type PressLine, type SigningKey, type UnsignedPress } from 'org-protocol';
import { readPressLine } from '@shared/task-store/acts';
import { AccessEnded, StoreRefused, StoreUnreachable, type StoreClient } from './client';
import type { LiveCopy } from './copy';

export type PressAct = {
  machine: string; kind: string; record: string | null; bound: Record<string, unknown> | null; lines: PressLine[]; bytes: Hex64[];
  tried?: true; // H8: its lines were tried over the Mac's link before; no part of what is signed
  until?: AbortSignal; // nobody waits for it once this ends: it is not sent after, and where it was, is told as unknown at once, for whoever made it to cancel; no part of what is signed
};

/** A press whose arrival is not known: sent within its minute without an answer, and not found by its key after it.
 * `retry` sends the same bytes again, never another press. */
export class PressUnknown extends Error {
  constructor(
    readonly key: string,
    readonly retry: () => Promise<{ key: string }>,
  ) {
    super('It is not known whether this press reached the hub. If it did, its machine answers it as usual.');
  }
}

/** How long the page waits before sending a press again. */
export const RESEND_MS = 5_000;

/** Who presses, and the key that signs: a browser's, with the certificate its sign-in made for it, whose org is the
 * press's (Fleet Web's `FleetSession`); or the app's, its device's own channel key, which carries none. */
export type PressSession = { member: MemberId; device: string; key: SigningKey } & ({ certified: CertifiedKey } | { certified: null; org: string });

export type PressDeps = {
  client: StoreClient;
  session: PressSession;
  /** Told each fate the page is answered, so it shows before the index is read again, and each press sent as it settled. */
  copy?: Partial<Pick<LiveCopy, 'noteFate' | 'noteSent' | 'live' | 'subscribe'>>;
  /** Asked once a press is made and before anything of it is sent, and waited for; where it rejects nothing is sent, and
   * that is the press's answer. The app writes the act down here. */
  before?: (key: string, act: PressAct) => Promise<void>;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
};

export type Pressing = {
  pressAct(act: PressAct): Promise<{ key: string }>;
  /** The press's fate after the cancel: `cancelled`, or the fate that kept it (`handed`, answered). */
  cancelPress(machine: string, key: string): Promise<PressFate>;
  upload(machine: string, bytes: Uint8Array): Promise<Hex64>;
  /** One press as a component's host answers it: `recorded`, `unknown` (its retry kept by its key for `again`), or `no`
   * with the refusal's words. Never rejects. */
  press(act: PressAct): Promise<Pressed>;
  /** A press of unknown arrival sent again: the same bytes under the same key. What came of it shows in the copy. */
  again(key: string): void;
};

/** A press asked of a session that has ended: nothing was sent. */
const SIGNED_OUT = 'Signed out: nothing was sent.';
const LET_GO = 'Nobody waits for it any more: nothing was sent.';
/** A task's line its machine would not read as a press: a fault of the surface that made it, told as not sent. */
const NOT_A_PRESS = 'The act does not say what it was pressed on: nothing was sent.';

/** What a refusal says, in the hub's words where it gave some. */
export function refusalWords(error: unknown): string {
  if (error instanceof StoreRefused) return error.said ?? [error.error, error.refusal, error.detail === undefined ? undefined : `(${error.detail})`].filter(Boolean).join(' ');
  if (error instanceof AccessEnded) return 'Signed out of Access: sign in again, then press again.';
  return error instanceof Error ? error.message : String(error);
}

const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

/** The session's acts: a component's host is handed these three. */
export function pressing(deps: PressDeps): Pressing {
  const { client, session } = deps;
  const now = deps.now ?? Date.now;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  /** The retries of presses of unknown arrival, by key; and those being sent again now. */
  const unknown = new Map<string, () => Promise<{ key: string }>>();
  const resending = new Set<string>();
  /** The session's copy runs: once it stopped, nothing more is sent and no retry is kept. */
  const live = () => deps.copy?.live?.() ?? true;
  // The retries hold the signed text, notes among it: they go when the copy stops, as the rest of the store does.
  deps.copy?.subscribe?.(() => {
    if (!live()) unknown.clear();
  });
  /** Tells the copy, whose listeners never decide what became of a press. */
  const tell = (what: string, telling: () => void) => {
    try {
      telling();
    } catch (error) {
      console.warn(`fleet: telling the copy of ${what}`, error);
    }
  };

  const acts: Pressing = {
    async pressAct(act) {
      if (act.kind === STORE_KINDS.task && readPressLine(act) === null) throw new Error(NOT_A_PRESS);
      const unsigned: UnsignedPress = {
        v: 1,
        key: crypto.randomUUID(),
        org: session.certified === null ? session.org : session.certified.certificate.org,
        machine: act.machine,
        member: session.member,
        device: session.device,
        kind: act.kind,
        record: act.record,
        bound: act.bound,
        lines: act.lines,
        bytes: act.bytes,
        signed: new Date(now()).toISOString(),
      };
      const press = await signPress(unsigned, session.key, session.certified ?? undefined);
      await deps.before?.(press.key, act);
      const text = JSON.stringify({ v: 1, press });
      const inTime = Date.parse(press.signed) + STORE_CLOCK_MS;
      const done = { key: press.key };
      /** A send went unanswered: the press may stand at the hub from then on. */
      let unanswered = false;
      /** The press sent; false where the site gave no answer to read. */
      const send = async (): Promise<boolean> => {
        try {
          // Asked first: `copy?.noteFate(…)` would skip its arguments, the request among them, where there is no copy.
          const { view } = await client.press(act.machine, text);
          tell(press.key, () => deps.copy?.noteFate?.(act.machine, view));
          return true;
        } catch (error) {
          if (error instanceof StoreUnreachable) {
            unanswered = true;
            return false;
          }
          throw error;
        }
      };
      /** The press asked for by its key; false where the hub holds none under it, or gave no answer. */
      const found = async (): Promise<boolean> => {
        try {
          const view = await client.fate(act.machine, press.key);
          tell(press.key, () => deps.copy?.noteFate?.(act.machine, view));
          return true;
        } catch (error) {
          if ((error instanceof StoreRefused && error.error === 'not-found') || error instanceof StoreUnreachable) return false;
          throw error;
        }
      };
      const unknown = (): PressUnknown =>
        new PressUnknown(press.key, async () => {
          try {
            if (!live()) throw unknown();
            if (await send()) return done;
          } catch (error) {
            // Too old for the hub now: it took the press in before, or never will.
            if (!(error instanceof StoreRefused && error.refusal === 'too-old')) throw error;
          }
          if (live() && (await found())) return done;
          throw unknown();
        });

      // Signed while the session may have ended: nothing has left yet.
      if (!live()) throw new StoreUnreachable(SIGNED_OUT);
      if (act.until?.aborted) throw new Error(LET_GO);
      const sending = async (): Promise<{ key: string }> => {
        try {
          for (;;) {
            if (await send()) return done;
            if (now() + RESEND_MS > inTime) break;
            await wait(RESEND_MS);
            if (act.until?.aborted) throw unknown();
            // A tab suspended in the wait sends nothing past its minute; a session that ended meanwhile, nothing more.
            if (now() > inTime) break;
            if (!live()) throw unknown();
          }
          // Past the minute the hub takes a press in, by the page's clock.
          if (now() <= inTime) await wait(inTime - now() + 1);
          if (!live()) throw unknown();
          if (await found()) return done;
        } catch (error) {
          // Refused only where nothing of it can have arrived: no send before went unanswered.
          if (error instanceof PressUnknown || !unanswered) throw error;
        }
        throw unknown();
      };
      const until = act.until;
      if (until === undefined) return sending();
      return new Promise((resolve, reject) => {
        until.addEventListener('abort', () => reject(unknown()), { once: true });
        sending().then(resolve, reject);
      });
    },

    async cancelPress(machine, key) {
      try {
        const view = await client.cancel(machine, key);
        tell(key, () => deps.copy?.noteFate?.(machine, view));
        return view.fate;
      } catch (error) {
        if (!(error instanceof StoreRefused && (error.error === 'handed' || error.error === 'answered'))) throw error;
        // Too late to cancel: what kept it is what the page shows.
        const view = await client.fate(machine, key);
        tell(key, () => deps.copy?.noteFate?.(machine, view));
        return view.fate;
      }
    },

    async upload(machine, bytes) {
      // Bound to the session's copy, as a press is: an upload asked for before a sign-out (a paste of several pictures)
      // is not sent once the copy stopped, under whatever session the browser holds by then.
      if (!live()) throw new StoreUnreachable(SIGNED_OUT);
      const own = new Uint8Array(bytes);
      const sha256 = hex(await crypto.subtle.digest('SHA-256', own));
      if (!live()) throw new StoreUnreachable(SIGNED_OUT);
      await client.upload(machine, sha256, own);
      return sha256;
    },

    async press(act) {
      if (!live()) return { sent: 'no', message: SIGNED_OUT };
      const sent = (key: string, arrival: 'recorded' | 'unknown') => tell(key, () => deps.copy?.noteSent?.(act.machine, { key, kind: act.kind, record: act.record, lines: act.lines, arrival }));
      let pressed: { key: string };
      try {
        pressed = await acts.pressAct(act);
      } catch (error) {
        if (!(error instanceof PressUnknown)) return { sent: 'no', message: refusalWords(error) };
        if (live() && act.until?.aborted !== true) unknown.set(error.key, error.retry);
        sent(error.key, 'unknown');
        return { sent: 'unknown', press: error.key };
      }
      sent(pressed.key, 'recorded');
      return { sent: 'recorded', press: pressed.key };
    },

    again(key) {
      if (!live()) return unknown.clear();
      const retry = unknown.get(key);
      if (retry === undefined || resending.has(key)) return;
      resending.add(key);
      retry().then(
        // Taken: the copy was told its fate as it was answered.
        () => void unknown.delete(key),
        () => undefined, // not known still: kept for the next
      ).finally(() => resending.delete(key));
    },
  };
  return acts;
}
