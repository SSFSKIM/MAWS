// The owner's acts as the page sends them (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M4; the
// store's sections 4 and 5): a press is built from what a component's host hands over, named by a key made for it
// alone, and signed by the session's key with its certificate, with no gesture. The machine's door decides it; the page
// sends it and follows its fate.
//
// The hub takes a press within a minute of its signing (`STORE_CLOCK_MS`), so the same bytes, the ones signed for, are
// sent again while that minute lasts and the site is not reached. Past it the page asks for the press by its key, and one
// the hub never recorded is told as not sent. A refusal is the press's answer and is never sent again.
//
// A file is uploaded before the press that names it (H1 as it landed, 1).
import { signPress, STORE_CLOCK_MS, type Hex64, type PressFate, type PressLine, type UnsignedPress } from 'org-protocol';
import type { FleetSession } from '../session/sign-in';
import { StoreRefused, StoreUnreachable, type StoreClient } from './client';
import type { LiveCopy } from './copy';

export type PressAct = { machine: string; kind: string; record: string | null; bound: Record<string, unknown> | null; lines: PressLine[]; bytes: Hex64[] };

/** A press that the hub, asked by its key once the minute it takes one in had passed, never recorded. */
export class PressNotSent extends Error {}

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
      for (;;) {
        try {
          const { view } = await client.press(act.machine, text);
          deps.copy?.noteFate(act.machine, view);
          return { key: press.key };
        } catch (error) {
          if (!(error instanceof StoreUnreachable)) throw error;
        }
        if (now() + RESEND_MS > until) break;
        await wait(RESEND_MS);
      }
      // Past the minute the hub takes a press in: it holds this one, or never will.
      if (now() <= until) await wait(until - now() + 1);
      try {
        const view = await client.fate(act.machine, press.key);
        deps.copy?.noteFate(act.machine, view);
        return { key: press.key };
      } catch (error) {
        if (error instanceof StoreRefused && error.error === 'not-found') throw new PressNotSent('The press was not sent: the hub never received it. Press again.');
        throw error;
      }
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
