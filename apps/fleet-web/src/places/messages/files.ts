// A file one of the messages links, opened on the hosted page (docs/doperpowers/specs/2026-12-31-hosted-page-whole-design.md,
// section 4). Its bytes are on the Mac until the owner taps it: a `file` press asks for it, and the Mac answers in the few
// seconds the page waits, with a record whose bytes are then read as a task's file is.
//
// Whether a Mac is there is learned only by asking it: the hub says when it last heard of one, and one that is awake with
// nothing to send is not heard from for hours. So a press is made, and one its Mac has not taken in `AWAY_MS`, or whose
// file nobody waits for any more, is taken back. One a page left behind (it was closed, or lost its connection) would
// stand at the hub for 30 days: the Mac refuses it by its age, and the next page here that sees it takes it back.
//
// V6: a picture and a video are drawn from the store's route. Text and every other kind are read as bytes, which are drawn
// as text or by the page's own Markdown, or saved; neither is ever given an address a document could load.
import { INBOX_KIND } from '@shared/inbox-store/records';
import { FILE_PRESS_MS, FileReceiptSchema, MESSAGE_FILE_KIND, MessageFileBodySchema } from '@shared/inbox-store/file';
import { FILE_ACT, filePress } from '@shared/inbox-store/press';
import type { StoreClient } from '@shared/store-client/client';
import type { LiveCopy, MachineCopy } from '@shared/store-client/copy';
import { partCopyOf } from '@shared/store-client/parts';
import type { Pressing } from '@shared/store-client/press';
import type { StoreRead } from 'org-protocol';
import { saveBytes } from '../../../../../src/renderer/src/attached-files';
import type { OpenedFile } from '../../../../../src/renderer/src/messages/MessageFileLink';
import { HOSTED as W } from './words';

/** How long a press waits for its Mac to take it. One that is linked to the hub takes it at once. */
export const AWAY_MS = 15_000;
/** How long after taking a press back failed it is asked for again. */
const AGAIN_MS = 5_000;
/** How long a Mac that took a press may take to answer: past this it refuses it. */
const ANSWER_MS = FILE_PRESS_MS + 15_000;
/** How long the largest file may take to come up once the Mac said that it sends it. */
const UPLOAD_MS = 10 * 60_000;

export interface HostedFiles {
  open(at: { ref: string; name: string; message: string }, path: string, signal: AbortSignal): Promise<OpenedFile>;
}
export interface FilesDeps {
  copy: Pick<LiveCopy, 'machines' | 'records' | 'presses' | 'fate' | 'bytesUrl' | 'subscribe' | 'live' | 'feedDown'>;
  acts: Pick<Pressing, 'press' | 'cancelPress'>;
  client: Pick<StoreClient, 'fileBytes'>;
}

/** Whether a Mac sends the files its messages link. A build that does not know the act lists no such kind. */
export function sendsFiles(machine: MachineCopy): boolean {
  const { on, readOnly } = partCopyOf(machine, MESSAGE_FILE_KIND);
  return machine.store && on && !readOnly;
}

const FAILED = { ok: false, why: 'failed' } as const;

export function createHostedFiles({ copy, acts, client }: FilesDeps): HostedFiles {
  /** The presses made here that nobody waits for any more, and those asked back already, or too shortly ago to ask again. */
  const over = new Set<string>();
  const takingBack = new Set<string>();
  /** The press's fate once it was asked back; null where that did not arrive, or arrived before the press did: it is asked again for as long as the copy shows it waiting. */
  async function takeBack(ref: string, key: string) {
    over.add(key);
    takingBack.add(key);
    try {
      return await acts.cancelPress(ref, key);
    } catch {
      setTimeout(() => (takingBack.delete(key), sweep()), AGAIN_MS);
      return null;
    }
  }
  function sweep(): void {
    if (!copy.live()) return void [over, takingBack].forEach((keys) => keys.clear());
    for (const { ref } of copy.machines()) {
      for (const { key, recorded, lines, standing } of copy.presses(ref, INBOX_KIND)) {
        if (standing.state !== 'waiting' || lines?.[0]?.act !== FILE_ACT || recorded === null || takingBack.has(key)) continue;
        // another tab may wait for one that is not of here, for as long as its Mac would take it
        if (over.has(key) || Date.now() - Date.parse(recorded) > FILE_PRESS_MS) void takeBack(ref, key);
      }
    }
  }
  copy.subscribe(sweep);

  /** What `read` first answers as the copy moves; null once `ms` passed, nobody waits or the copy stopped. */
  function when<T>(read: () => T | null, ms: number, signal: AbortSignal): Promise<T | null> {
    return new Promise((resolve) => {
      const done = (value: T | null) => {
        clearTimeout(timer);
        stop();
        signal.removeEventListener('abort', none);
        resolve(value);
      };
      const none = () => done(null);
      const look = () => {
        const value = signal.aborted || !copy.live() ? null : read();
        if (value !== null || signal.aborted || !copy.live()) done(value);
      };
      const timer = setTimeout(none, ms);
      const stop = copy.subscribe(look);
      signal.addEventListener('abort', none);
      look();
    });
  }

  function had(ref: string, { envelope, body }: StoreRead, signal: AbortSignal): OpenedFile {
    const read = MessageFileBodySchema.safeParse(body);
    if (!read.success) return FAILED;
    const { name, kind, bytes, changedAt } = read.data;
    const file = envelope.bytes[0];
    const whole = async () => (file === undefined ? new Uint8Array() : client.fileBytes(ref, file.sha256, { kind: MESSAGE_FILE_KIND, record: envelope.id }, undefined, signal));
    return {
      ok: true, name, kind, bytes, changedAt,
      url: file === undefined ? '' : copy.bytesUrl(ref, MESSAGE_FILE_KIND, envelope.id, file.sha256),
      text: async () => new TextDecoder().decode(await whole()),
      save: async () => saveBytes(name, await whole()),
    };
  }

  return {
    async open({ ref, name, message }, path, signal) {
      const away: OpenedFile = { ...FAILED, said: W.away(name) };
      const machine = copy.machines().find((each) => each.ref === ref);
      if (machine === undefined || copy.feedDown()) return FAILED; // no answer would be heard: the page says it is not connected
      if (partCopyOf(machine, INBOX_KIND).gone) return away; // not heard from for thirty days

      const pressed = await acts.press({ machine: ref, ...filePress(message, path), until: signal });
      if (pressed.sent === 'no') return FAILED;
      const key = pressed.press;
      const past = (...states: string[]) => () => ((fate) => (fate === null || states.includes(fate.state) ? null : fate))(copy.fate(ref, key));
      if (pressed.sent === 'unknown' || (await when(past('waiting'), AWAY_MS, signal)) === null) {
        const fate = await takeBack(ref, key);
        if (signal.aborted || pressed.sent === 'unknown') return FAILED;
        if (fate === null || 'end' in fate) return away;
      }
      const fate = await when(past('waiting', 'handed'), ANSWER_MS, signal);
      if (fate === null || !('receipt' in fate)) return FAILED;
      const told = FileReceiptSchema.safeParse(fate.receipt);
      if (!told.success) return FAILED;
      if ('why' in told.data) return told.data.why === 'large' ? { ...FAILED, said: W.large(name) } : { ok: false, why: told.data.why };
      const { record } = told.data;
      const sent = await when(() => copy.records(ref, MESSAGE_FILE_KIND).find(({ envelope }) => envelope.id === record) ?? null, UPLOAD_MS, signal);
      return sent === null ? FAILED : had(ref, sent, signal);
    },
  };
}
