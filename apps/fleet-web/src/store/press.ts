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
// A file is uploaded before the press that names it (H1 as it landed, 1).
import { signPress, STORE_CLOCK_MS, type Hex64, type PressFate, type PressLine, type UnsignedPress } from 'org-protocol';
import type { FleetSession } from '../session/sign-in';
import { StoreRefused, StoreUnreachable, type StoreClient } from './client';
import type { LiveCopy } from './copy';

export type PressAct = { machine: string; kind: string; record: string | null; bound: Record<string, unknown> | null; lines: PressLine[]; bytes: Hex64[] };

/** A press whose arrival is not known: sent within its minute without an answer, and not found by its key after it.
 * `retry` sends the same bytes again, never another press. */
export class PressUnknown extends Error {
  constructor(
    readonly key: string,
    readonly retry: () => Promise<{ key: string }>,
  ) {
    super('It is not known whether this press reached the hub. If it did, its Mac answers it as usual.');
  }
}

/** How long the page waits before sending a press again. */
export const RESEND_MS = 5_000;

export type PressDeps = {
  client: StoreClient;
  session: FleetSession;
  /** Told each fate the page is answered, so it shows before the index is read again. */
  copy?: Pick<LiveCopy, 'noteFate'>;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
};

export type Pressing = {
  pressAct(act: PressAct): Promise<{ key: string }>;
  /** The press's fate after the cancel: `cancelled`, or the fate that kept it (`handed`, answered). */
  cancelPress(machine: string, key: string): Promise<PressFate>;
  upload(machine: string, bytes: Uint8Array): Promise<Hex64>;
};

const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

/** The session's acts: a component's host is handed these three. */
export function pressing(deps: PressDeps): Pressing {
  const { client, session } = deps;
  const now = deps.now ?? Date.now;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  return {
    async pressAct(act) {
      const unsigned: UnsignedPress = {
        v: 1,
        key: crypto.randomUUID(),
        org: session.certified.certificate.org,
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
      const press = await signPress(unsigned, session.key, session.certified);
      const text = JSON.stringify({ v: 1, press });
      const until = Date.parse(press.signed) + STORE_CLOCK_MS;
      const done = { key: press.key };
      /** The press sent; false where the site gave no answer to read. */
      const send = async (): Promise<boolean> => {
        try {
          // Asked first: `copy?.noteFate(…)` would skip its arguments, the request among them, where there is no copy.
          const { view } = await client.press(act.machine, text);
          deps.copy?.noteFate(act.machine, view);
          return true;
        } catch (error) {
          if (error instanceof StoreUnreachable) return false;
          throw error;
        }
      };
      /** The press asked for by its key; false where the hub holds none under it, or gave no answer. */
      const found = async (): Promise<boolean> => {
        try {
          const view = await client.fate(act.machine, press.key);
          deps.copy?.noteFate(act.machine, view);
          return true;
        } catch (error) {
          if ((error instanceof StoreRefused && error.error === 'not-found') || error instanceof StoreUnreachable) return false;
          throw error;
        }
      };
      const unknown = (): PressUnknown =>
        new PressUnknown(press.key, async () => {
          try {
            if (await send()) return done;
          } catch (error) {
            // Too old for the hub now: it took the press in before, or never will.
            if (!(error instanceof StoreRefused && error.refusal === 'too-old')) throw error;
          }
          if (await found()) return done;
          throw unknown();
        });

      for (;;) {
        if (await send()) return done;
        if (now() + RESEND_MS > until) break;
        await wait(RESEND_MS);
        // A tab suspended in the wait sends nothing past its minute.
        if (now() > until) break;
      }
      // Past the minute the hub takes a press in, by the page's clock.
      if (now() <= until) await wait(until - now() + 1);
      if (await found()) return done;
      throw unknown();
    },

    async cancelPress(machine, key) {
      try {
        const view = await client.cancel(machine, key);
        deps.copy?.noteFate(machine, view);
        return view.fate;
      } catch (error) {
        if (!(error instanceof StoreRefused && (error.error === 'handed' || error.error === 'answered'))) throw error;
        // Too late to cancel: what kept it is what the page shows.
        const view = await client.fate(machine, key);
        deps.copy?.noteFate(machine, view);
        return view.fate;
      }
    },

    async upload(machine, bytes) {
      const own = new Uint8Array(bytes);
      const sha256 = hex(await crypto.subtle.digest('SHA-256', own));
      await client.upload(machine, sha256, own);
      return sha256;
    },
  };
}
