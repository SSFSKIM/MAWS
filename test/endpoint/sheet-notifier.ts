// The question sheet's C6.3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q5): a notifier over files
// a test holds, for the notifier's sheet part (sheet-count.test.ts) and the sheet source over it (sheet-source.test.ts).
import { Notifier, type NotifyContext } from '../../src/endpoint/notify';
import type { NotifiedFile, SheetCountedFile } from '../../src/endpoint/state/store';

export const T1 = 'e0ad139c-18bc-45bd-9489-be8653145f80';
export const T2 = 'f1be24ad-29cd-46ce-a59a-cf9764256091';
export const T3 = 'a2cf35be-3ade-47df-b6ab-d0a875367102';
export const APP = 'b4d1e2f3-0a1b-4c2d-9e3f-4a5b6c7d8e9f';
export const APP2 = 'c5e2f304-1b2c-4d3e-8f40-5b6c7d8e9f0a';

export type Frame = { frame: number; session: string; kind: string; pending: number };
export type Files = { notified: NotifiedFile; sheets: SheetCountedFile | null };

/**
 * A notifier over files the test holds (`files`, shared with a restart), its frames numbered as the hub link numbers
 * them, every listing listed in `p1` unless `unlisted` names it, and a connection that is up unless `down()`.
 */
export function world(files: Files = { notified: {}, sheets: null }) {
  const sent: Frame[] = [];
  const unlisted = new Set<string>();
  let up = true;
  let frames = 0;
  const ctx: NotifyContext = {
    send: (frame) => {
      if (!up) return false;
      frames += 1;
      sent.push({ frame: frames, session: frame.session, kind: frame.kind, pending: frame.pending });
      return frames;
    },
    listed: (session) => (unlisted.has(session) ? null : { project: 'p1' }),
    store: { read: () => files.notified, write: (next) => void (files.notified = next) },
    sheets: { read: () => files.sheets, write: (next) => void (files.sheets = next) },
    log: () => {},
  };
  const notifier = new Notifier(ctx);
  return {
    notifier,
    files,
    unlisted,
    /** The frames sent since the last call, as `[kind, pending]` or `[session, kind, pending]` with `withSession`. */
    take(withSession = false): unknown[] {
      const out = sent.splice(0).map(({ session, kind, pending }) => (withSession ? [session, kind, pending] : [kind, pending]));
      return out;
    },
    /** The hub confirms every frame sent so far. */
    confirmAll: () => notifier.confirmed(frames),
    confirm: (upTo: number) => notifier.confirmed(upTo),
    get frames() {
      return frames;
    },
    down: () => void (up = false),
    upAgain: () => void (up = true),
    /** A new process over the same files. */
    restart: () => world(files),
  };
}

/** A world past its baseline (taken over no sheet at all), so a question asked next is new. */
export function counting(files?: Files) {
  const w = world(files);
  w.notifier.sheetSet(new Set());
  return w;
}

export const kept = (w: { files: Files }, session: string) => w.files.sheets?.sheets?.[session];
