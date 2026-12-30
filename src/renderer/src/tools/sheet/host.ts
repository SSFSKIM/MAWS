// The app's `SheetHost` (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §H; the composite's X5): what
// the sheet's components are given in a MAWS window. A Send goes to this machine's sheet service as `sheet.put` (main's
// router, then `mawsd`, then `sminos sheet put`), a body as `sheet.body`, a pasted image is downscaled as the composer's
// are and saved under the record's `uploads/` (`sheet.upload`), a link opens as the transcript's open, and a reference's
// file opens beside the chat in the session's own folder. `appSessionId` is the session the sheet is of: a file opens
// on its machine and a loopback link in its in-app browser.
//
// The question sheet's C6.2 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md Z15, Z6): a session of
// another machine gets that machine's host. It says `by: 'maws'` and mints keys as this one does; a Send is `sheet.put`
// at the machine (main's adapter makes it one act there and answers it in the sheet's own terms), a body `sheet.body`
// there, a body the machine could not send to this device `{ kind: 'too-large' }`. A paste stays with the draft until Send. MAWS issue 1077: a reference's Open file opens its file at that machine, as
// the transcript opens that session's files and the path link below does (U6f), through the window's registered `openFile`.
//
// MAWS issue 1073: a path link naming no reference opens as the transcript's path link does, through the window's registered
// `openFile` (in the app, tools/code/open-file.ts's `codeTranscriptActions.openFile`), for `appSessionId`, the session
// the sheet is drawn for, whose working folder a relative path resolves against (a subagent asks under its parent, in its
// folder); a subagent's question names the subagent, so the open is read as a link of its text. Another machine's
// session's host opens one as the transcript opens that session's links, at its machine (U6f). `held`: whether the
// window holds that session's record (./use-session-sheet.ts), without which a relative path link is drawn refused, never
// resolved against another session's folder; no session is none held.
//
// The question sheet's C9 (its MAWS plan's E6, §I4): an option's HTML preview is framed at a sealed token of main's file
// frames, minted for its document with `layout.sealedFrame` and released once with `layout.releaseFrame`, one a mount and
// none reused, as the Task Board's frames are (R/task-board-app/host.ts); a frame's pressed web link opens as a link does.
// Another machine's session's preview (its M3) is framed the same way, by this Mac's main: the frame is the app's own, and
// nothing of it is asked of the other machine.
//
// Track V (its E3, E6, §I4): a question's file is read for B7's file part, a picture through `sheet.body` and a video
// through `sheet.file` in pages of ATTACHED_PAGE_BYTES until its length is read, each page's kind and length the first's,
// and drawn from an object URL of the bytes, made only once their first bytes are read as the kind asked, within its
// bound: anything else is `gone`, whatever kind an answer declared. A read the card ended answers `failed` at once and
// asks for no further page; a page already asked of main may finish there (the bridge has no cancel), and its answer is
// let go. The loop is the board's (R/task-board-app/host.ts) written again on purpose (E14). Another machine's session's
// host reads a picture in pages (on an older machine, through sheet.body), never a recording.
//
// The question sheet's C11: this Mac's host has the record's history, the session's previous questions; another
// machine's names where to read them.
import type { AttachedFileLoad } from '@shared/attached-files/host';
import { ATTACHED_HEAD_BYTES, ATTACHED_PAGE_BYTES, boundOf, isVideo, kindOfBytes, type AttachedKind } from '@shared/attached-files/kinds';
import type { SealedFrameLoad } from '@shared/sealed-frame/host';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import { isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import type { CommandResult, MawsBridge } from '@shared/ipc/schema';
import { SHEET_PICTURE_BYTES } from '@shared/ipc/schema/sheet';
import { pressUploadName } from '@shared/sheet/store';
import type { SheetImageType, SheetPutResult } from '@shared/sheet/model';
import { downscaleImage } from '../../composer/editor/attachments';
import { ipc } from '../../ipc/client';
import type { SheetHistory, SheetHost } from '../../sheet';
import { openFile } from '../code/open-file';
import { registeredActions } from '../../transcript/view/registry';

const failed = (message: string): SheetPutResult => ({ ok: false, why: 'failed', message });

export function appSheetHost(appSessionId: AppSessionId | null, client: MawsBridge = ipc, held = appSessionId !== null, paged = false): SheetHost {
  if (appSessionId !== null && isAddress(appSessionId) && machineOf(appSessionId) !== client.localMachine) return remoteSheetHost(appSessionId, machineOf(appSessionId), client, held, paged);
  return {
    by: 'maws',
    newKey: () => `maws-${crypto.randomUUID()}`,
    // A call the wire could not carry is `failed`: nobody knows whether its lines were appended, so the sheet offers the
    // same lines again, under the same keys (§E).
    send: async (session, lines) => {
      const result = await client.invoke('sheet.put', { session, lines }).catch((error: unknown) => ({ ok: false as const, error: { message: error instanceof Error ? error.message : String(error) } }));
      return result.ok ? result.value : failed(result.error.message);
    },
    openLink: (url, options) => registeredActions().openExternal(url, appSessionId, options),
    body: async (session, of) => {
      const result = await client.invoke('sheet.body', { session, of }).catch(() => null);
      return result?.ok ? result.value : { kind: 'gone' };
    },
    saveImage: async (session, image) => {
      try {
        const scaled = await downscaleImage(new Blob([image.bytes as BlobPart], { type: image.mediaType }), image.mediaType);
        const result = await client.invoke('sheet.upload', { session, mediaType: scaled.mediaType as SheetImageType, data: scaled.data });
        return result.ok ? result.value : { ok: false, why: result.error.message };
      } catch (error) {
        return { ok: false, why: error instanceof Error ? error.message : String(error) };
      }
    },
    openFile: (abs, line) => void openFile(appSessionId, abs, line),
    openPath: openPathFor(appSessionId, true),
    sessionHeld: held,
    frame: (document) => sealedFrame(client, document),
    file: (session, { sha256, kind }, signal) => (isVideo(kind) ? readVideo(client, session, sha256, kind, signal) : readPicture(() => client.invoke('sheet.body', { session, of: { ref: sha256 } }), kind, signal)),
    history: historyOf(client),
  };
}

// C11: the session's previous questions, by the three calls of this machine's service. A call the wire could not carry,
// or a service of a build before it, is not read now
function historyOf(client: MawsBridge): SheetHistory {
  return {
    list: async (session) => {
      const result = await client.invoke('sheet.closed', { session }).catch(() => null);
      return result?.ok ? result.value.closed : null;
    },
    question: async (session, id) => {
      const result = await client.invoke('sheet.closedQuestion', { session, id }).catch(() => null);
      return result?.ok ? result.value.question : null;
    },
    body: async (session, id, ref) => {
      const result = await client.invoke('sheet.closedBody', { session, id, ref }).catch(() => null);
      return result?.ok ? result.value : { kind: 'gone' };
    },
    file: (session, id, { sha256, kind }, signal) => readPicture(() => client.invoke('sheet.closedBody', { session, id, ref: sha256 }), kind, signal),
  };
}

const GONE: AttachedFileLoad = { ok: false, why: 'gone' };
const FAILED: AttachedFileLoad = { ok: false, why: 'failed' };

export function bytesOf(content: string): Uint8Array<ArrayBuffer> {
  const binary = atob(content);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// The wire's answer to a call, or `ended` as soon as `signal` ends the read: the bridge has no cancel, so a call already
// made may still be answered, and its answer, arriving late, is let go
function untilEnded<T>(call: Promise<T>, signal: AbortSignal): Promise<T | 'ended'> {
  if (signal.aborted) {
    call.catch(() => undefined); // the call started all the same: its failure is no one's to hear
    return Promise.resolve('ended');
  }
  return new Promise((resolve, reject) => {
    const end = () => resolve('ended');
    signal.addEventListener('abort', end, { once: true });
    call.then(
      (value) => {
        signal.removeEventListener('abort', end);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', end);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

// An object URL of `pages` typed `kind`, made only where their first bytes are that kind's and their length within its bound
function urlOf(pages: readonly Uint8Array<ArrayBuffer>[], kind: AttachedKind): AttachedFileLoad {
  const length = pages.reduce((sum, page) => sum + page.length, 0);
  const head = new Uint8Array(Math.min(ATTACHED_HEAD_BYTES, length));
  for (let at = 0, i = 0; at < head.length; i += 1) {
    const part = pages[i]!.subarray(0, head.length - at);
    head.set(part, at);
    at += part.length;
  }
  if (length > boundOf(kind) || kindOfBytes(head) !== kind) return GONE;
  const url = URL.createObjectURL(new Blob([...pages], { type: kind }));
  return { ok: true, url, release: () => URL.revokeObjectURL(url) };
}

// C9, Track V: a picture's bytes, as `sheet.body` answers an image reference, or (C11) `sheet.closedBody` a closed question's
async function readPicture(ask: () => Promise<CommandResult<'sheet.body'> | CommandResult<'sheet.closedBody'>>, kind: AttachedKind, signal: AbortSignal): Promise<AttachedFileLoad> {
  if (signal.aborted) return FAILED; // a read ended before it began asks nothing
  try {
    const result = await untilEnded(ask(), signal);
    if (result === 'ended' || !result.ok) return FAILED;
    const body = result.value;
    if (body.kind !== 'image') return GONE; // a text, or a body the record no longer holds
    if (signal.aborted) return FAILED; // ended while the answer was decoded: no URL to release
    return urlOf([bytesOf(body.data)], kind);
  } catch {
    return FAILED;
  }
}

// C9, Track V: a video's bytes, read in pages over `sheet.file` until its length, each page's kind and length the first's
async function readVideo(client: MawsBridge, session: string, video: string, kind: AttachedKind, signal: AbortSignal): Promise<AttachedFileLoad> {
  const pages: Uint8Array<ArrayBuffer>[] = [];
  let size: number | null = null;
  let offset = 0;
  try {
    while (size === null || offset < size) {
      if (signal.aborted) return FAILED;
      const result = await untilEnded(client.invoke('sheet.file', { session, video, offset, length: ATTACHED_PAGE_BYTES }), signal);
      if (result === 'ended' || !result.ok) return FAILED;
      const page = result.value;
      if (!page.ok) return size === null ? { ok: false, why: page.why } : FAILED; // §I4: gone is the first page's word; a later refusal is a failed read
      if (size === null) {
        if (page.kind !== kind || page.bytes > boundOf(kind)) return GONE;
        size = page.bytes;
      } else if (page.kind !== kind || page.bytes !== size) return FAILED;
      const bytes = bytesOf(page.content);
      if (bytes.length === 0 || offset + bytes.length > size) return FAILED; // a page that moves nothing, or past the length
      pages.push(bytes);
      offset += bytes.length;
    }
  } catch {
    return FAILED;
  }
  if (signal.aborted) return FAILED;
  return urlOf(pages, kind);
}

// C9: a sealed frame's token for a document, released at most once; a call the wire did not carry, or main refused, is none
export async function sealedFrame(client: MawsBridge, document: string): Promise<SealedFrameLoad> {
  try {
    const result = await client.invoke('layout.sealedFrame', { document });
    if (!result.ok) return { ok: false };
    const { token, url } = result.value;
    let released = false;
    return {
      ok: true,
      url,
      release: () => {
        if (released) return;
        released = true;
        void client.invoke('layout.releaseFrame', { token }).catch(() => {});
      },
    };
  } catch {
    return { ok: false };
  }
}

// MAWS issue 1073: a path link opened as the transcript's open of its session's path link; a subagent's, with the conversation
// it asked in, which the daemon needs to search that subagent's transcript (as the transcript's drill-in passes it). Only
// this Mac's sheet key is an engine session: another machine's is its address, and its open follows no subagent's link.
const openPathFor =
  (appSessionId: AppSessionId | null, here: boolean): NonNullable<SheetHost['openPath']> =>
  (path, line, { main, agent, conversation }) =>
    registeredActions().openFile(path, line, appSessionId, { main, ...(agent !== undefined && { agent, ...(here && conversation !== undefined && { conversation: conversation as SessionId }) }) });

async function hashOf(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
}

// The reference's hash is the version. Nothing is drawn before the last page proves it.
async function readRemotePicture(client: MawsBridge, machine: MachineRef, session: string, ref: string, kind: AttachedKind, signal: AbortSignal): Promise<AttachedFileLoad> {
  let whole: Uint8Array<ArrayBuffer> | undefined;
  let offset = 0;
  while (!whole || offset < whole.length) {
    if (signal.aborted) return FAILED;
    const result = await untilEnded(client.invoke('sheet.picture', { session, ref, offset }, { machine }), signal);
    if (result === 'ended' || !result.ok) return FAILED;
    const page = result.value;
    if (!page.ok || page.mediaType !== kind || page.bytes > boundOf(kind)) return GONE;
    whole ??= new Uint8Array(page.bytes);
    const bytes = bytesOf(page.data);
    if (page.offset !== offset || page.bytes !== whole.length || !bytes.length || bytes.length > ATTACHED_PAGE_BYTES || offset + bytes.length > whole.length) return FAILED;
    whole.set(bytes, offset);
    offset += bytes.length;
  }
  return await hashOf(whole) === ref && !signal.aborted ? urlOf([whole], kind) : FAILED;
}

// Z15: another machine's session's host.
function remoteSheetHost(appSessionId: AppSessionId, machine: MachineRef, client: MawsBridge, held: boolean, paged: boolean): SheetHost {
  return {
    by: 'maws',
    newKey: () => `maws-${crypto.randomUUID()}`,
    saveImage: async (_session, image) => {
      try {
        const scaled = await downscaleImage(new Blob([image.bytes as BlobPart], { type: image.mediaType }), image.mediaType);
        if (scaled.bytes > SHEET_PICTURE_BYTES) return { ok: false, why: 'The picture is larger than 5 MiB.' };
        const picture = { mediaType: scaled.mediaType as SheetImageType, data: scaled.data };
        const hash = await hashOf(bytesOf(scaled.data));
        return { ok: true, path: pressUploadName(hash, picture.mediaType), picture };
      } catch {
        return { ok: false, why: 'This picture could not be read.' };
      }
    },
    file: (session, { sha256, kind }, signal) => {
      if (isVideo(kind)) return Promise.resolve(GONE);
      if (paged) return readRemotePicture(client, machine, session, sha256, kind, signal);
      return readPicture(() => client.invoke('sheet.body', { session, of: { ref: sha256 } }, { machine }), kind, signal);
    },
    // main answers a put it could make in the sheet's own terms; an invoke that failed is `failed`, held to be sent again,
    // and one whose answer did not come (`timeout`) is not said to be unsent
    send: async (session, lines) => {
      const result = await client.invoke('sheet.put', { session, lines }, { machine }).catch((error: unknown) => ({ ok: false as const, error: { code: 'internal' as const, message: error instanceof Error ? error.message : String(error) } }));
      if (result.ok) return result.value;
      return { ...failed(result.error.message), ...(result.error.code === 'timeout' && { unsure: true as const }) };
    },
    openLink: (url, options) => registeredActions().openExternal(url, appSessionId, options),
    // Z6: the refusal `too-large` is the one failure that is not `gone`, as the local host answers a failed read
    body: async (session, of) => {
      const result = await client.invoke('sheet.body', { session, of }, { machine }).catch(() => null);
      if (result?.ok) return result.value;
      return (result?.error.issues as { refusal?: unknown } | undefined)?.refusal === 'too-large' ? { kind: 'too-large' } : { kind: 'gone' };
    },
    openFile: (abs, line) => registeredActions().openFile(abs, line ?? undefined, appSessionId),
    openPath: openPathFor(appSessionId, false),
    sessionHeld: held,
    frame: (document) => sealedFrame(client, document),
  };
}
