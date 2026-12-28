// The app's TaskBoardHost (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §18; Q5, Q7; B2's §13, P11,
// P21): what the board's components ask of a MAWS window, answered over the wire's `taskBoard.act` to this machine's
// services. A line goes as the text `lineText` writes for it, one line a call, and the service's reading of it is the
// only one (B2's P10). A new line goes out only for a task that is current (the store's Q5): otherwise no call is made
// and it is answered `failed`. A line this host let go before goes again as it was, current or not, for as long as the
// door has given its act no verdict: changing it would be another line under a used key, and the door answers the same
// line again with its first verdict. A line is kept until a verdict for its key, or a call the door refused whole. A
// call main refused before sending it (no daemon on its link, marked so: @shared/ipc/unsent, from
// src/main/machines/task-board-peer.ts) let nothing go: a line no other call carried is answered `refused` and its key
// forgotten, so the card drops it (B2's `answered`) and the next press builds a new line from the card as it reads once
// it is current again (Q5), its wake choice included. Any other failure, the supervisor's `host_unavailable` for a call
// it sent when its link closed among them, may have reached the door, and keeps the line.
// Whether MAWS wakes a MAWS-run session is read from the board's state each time it is asked, and whether the door takes
// a reopen from the store's reads (`takesReopen`, the Task Board's B6 §28, W19) likewise. A reopen line is gated by that
// and not by `current`: new or let go before, it goes out only while a snapshot read of the link's present generation
// says the door takes it (X2: an older door refuses the whole call, and the line's verdict would be lost); one held so
// stays as it was under its key and goes again once that is so. A link opens in the
// system's browser, as a transcript's does; only an http or https one reaches it.
//
// The Task Board's B8 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §42, L16, L20): whether the door and the
// service take a `defer` and an `undefer` is read from the store's reads (`takesDefer`) as `takesReopen` is; such a line,
// new or let go before, goes out only while it is, and a new one only for a task that is current, as a done's does.
// B8's M6 (§47, L36, L39): a `dismiss` likewise, by the store's word that they take a dismissal (`takesDismiss`).
//
// A task's file (the Task Board's B7, §35, Y18) is read over the wire's `taskBoard.file` in pages of ATTACHED_PAGE_BYTES
// until its size is read, each page's size and kind equal to the first's, and drawn from an object URL of the bytes,
// which the card releases. A card left ends the read at once on this side; a page already asked of main may finish there
// (the bridge has no cancel), and its answer is let go. Bytes of another kind than the record's, or past the kind's bound, are `gone`; a page that
// does not match the first, a call the wire did not carry, or a read the card ended, `failed`.
//
// A block of HTML (the Task Board's B7, §34, §36, Y26, Y27) is framed at a sealed token of main's file frames, minted for
// its document with `layout.sealedFrame` and released with `layout.releaseFrame`, one a mount and none reused; a frame's
// link, checked by the frame component, opens as a body's link does, in the system's browser.
//
// The person's files (the Task Board's B7, §32, §37, Y20, Y23, Y35): a file is staged over the wire's `taskBoard.stage`,
// an upload begun, its bytes appended in pieces of ATTACHED_PAGE_BYTES in order, and committed; an upload a failure
// leaves open, or whose commit's answer the wire did not carry, is dropped. One file at a time, a `busy` waited out and
// the file staged again from its start; and only under what admitted it at the choice (`admit`), the link's generation
// then while the store says that link takes files (`takesFiles`): asked before each step, so no piece and no commit of a
// file goes over a link it was not chosen for. An upload stopped so is dropped while its link stands, and never over the
// link after it, which holds no such upload. A line with files, new or let go before, goes
// out only while the link takes files: one held stays as it was.
//
// A card's path link (the Task Board's B7c, MAWS issue 1055) opens as a transcript's path chip does: through the window's
// registered `openFile` (in the app, tools/code/open-file.ts's `codeTranscriptActions.openFile`), handed an app session
// (`openTaskPath`). The card names the engine session that wrote the link's words, as the task records it (the body's
// asker, a comment's author); the app session is the record of this machine whose engine session that is, or else one
// that went on from it (board 940's `continuedFrom`), among the window's records of this machine (held by their address,
// as every session the window holds): a relative path resolves against its working folder there. A
// session that ended keeps its record, so it is found as a live one is, and the file opens beside its chat as from its
// transcript. A session this machine holds no record of opens an absolute path alone, falling back as the chip's own
// open does, to the session the main area shows, and with none to this machine's latest session: a file opened for no
// session is a main tab whose viewer reads nothing. Only a window that holds no session at all hands none. A relative
// path then opens for none, never against an unrelated session's folder: the card draws it refused (`writerHere`, which
// the page gives from the records it subscribes to: ./TaskBoardPage.tsx). A
// Command-click's placement is handed on as the chip hands it.
//
// A task's linked copy (the Task Board's B9, docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51, §52) is
// read over the wire's `taskBoard.linked` in pages of ATTACHED_PAGE_BYTES until its size is read, each page's size and kind
// equal to the first's, and handed back whole with its kind judged again from the bytes (`linkedKindOf`); bytes past their
// kind's bound are `gone`, a page that does not match or a call the wire did not carry `failed`, as a file's. A copy is
// saved as the page saves one: an object URL of its bytes typed `application/octet-stream`, pressed through an
// `<a download>` of its name in no document and then revoked. Main has no `will-download` of the window's own session,
// so the engine's own download asks where to save it; no line of main's is changed for it.
//
// A card of another Mac's task (the hosted store's H8, ./other-macs-host.ts) opens a path the same way on its own Mac,
// while there is a link to it: never against a session of this one's, so with none of that Mac's nothing opens.
//
// Made once for the window (`windowTaskBoardHost`), as the local page's is, so a remount of the page forgets no key.
import type { AttachedFileHost, AttachedFileLoad, AttachedStageHost, LinkedCopyHost, LinkedCopyLoad } from '@shared/attached-files/host';
import type { SealedFrameHost, SealedFrameLoad } from '@shared/sealed-frame/host';
import { inTurn, STAGE_LET_GO, type StageAnswer } from '@shared/attached-files/stage';
import { ATTACHED_PAGE_BYTES, boundOf, type AttachedKind } from '@shared/attached-files/kinds';
import { linkedBoundOf, linkedKindOf, type LinkedKind } from '@shared/attached-files/linked';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { MawsBridge } from '@shared/ipc/schema';
import type { BoardStageStep } from '@shared/ipc/schema/task-board';
import { isUnsent } from '@shared/ipc/unsent';
import { lineText } from '@shared/task-board/lines';
import type { BoardActLine, BoardActResult, BoardStage } from '@shared/task-board/model';
import { isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { saveBytes } from '../attached-files';
import { ipc } from '../ipc/client';
import { shownSession } from '../panel/host';
import { useSessions } from '../stores/sessions';
import { taskBoard, useTaskBoard, wakesMawsOf } from '../stores/task-board';
import { registeredActions } from '../transcript/view/registry';
import { BOARD_WORDS, carriesFiles, verdictFor, type TaskBoardHost } from '../task-board';
import { TASKS } from './copy';

export interface AppTaskBoardStore {
  current(task: string): boolean; // the store's Q5
  wakesMaws(): boolean; // the board's state's `wakesMaws`, false while off or unknown (Q7)
  takesReopen(): boolean; // the store's word that the door takes a reopen (B6's W19)
  takesFiles(): boolean; // the store's word that the link takes files (B7's Y23)
  takesDefer(): boolean; // the store's word that the door and the service take a deferral (B8's L16)
  takesDismiss(): boolean; // the store's word that the door and the service take a dismissal (B8's L36)
  link(): number | null; // the store's generation of the link (its `live`), which a staging is admitted under
}

const theStore: AppTaskBoardStore = { current: taskBoard.current, wakesMaws: () => wakesMawsOf(useTaskBoard.getState()), takesReopen: taskBoard.takesReopen, takesFiles: taskBoard.takesFiles, takesDefer: taskBoard.takesDefer, takesDismiss: taskBoard.takesDismiss, link: () => useTaskBoard.getState().live };

// The door is done with a line once it gave its act a verdict, a reopen's among them or a `file-missing` (B7's K39), or
// refused the call whole (it never will take it)
const settled = (key: string, result: BoardActResult) => (result.ok ? verdictFor(result, key) !== undefined || (result.fileMissing?.includes(key) ?? false) : result.why === 'refused');

// A line of B8's two acts, which goes out only where the door and the service take it (L16)
const deferring = (line: BoardActLine): boolean => line.act === 'defer' || line.act === 'undefer';

const web = (url: string): boolean => {
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
};

// A page's content, base64, as its bytes
function bytesOf(content: string): Uint8Array<ArrayBuffer> {
  const binary = atob(content);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// The wire's answer to a call, or `ended` as soon as `signal` ends the read: the bridge has no cancel, so a page already
// asked of main may still be read there, and its answer, arriving late, is let go
function untilEnded<T>(call: Promise<T>, signal: AbortSignal): Promise<T | 'ended'> {
  if (signal.aborted) return Promise.resolve('ended');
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

// A file's bytes read in pages over the wire, as an object URL typed `kind`; a read its signal ends answers `failed` at
// once, makes no URL and asks for no further page
async function readFile(client: MawsBridge, id: string, kind: AttachedKind, signal: AbortSignal): Promise<AttachedFileLoad> {
  const pages: Uint8Array<ArrayBuffer>[] = [];
  let size: number | null = null;
  let offset = 0;
  try {
    while (size === null || offset < size) {
      if (signal.aborted) return { ok: false, why: 'failed' };
      const result = await untilEnded(client.invoke('taskBoard.file', { id, offset, length: ATTACHED_PAGE_BYTES }), signal);
      if (result === 'ended' || !result.ok) return { ok: false, why: 'failed' };
      const page = result.value;
      if (!page.ok) return { ok: false, why: page.why };
      if (size === null) {
        if (page.kind !== kind || page.bytes > boundOf(kind)) return { ok: false, why: 'gone' };
        size = page.bytes;
      } else if (page.kind !== kind || page.bytes !== size) return { ok: false, why: 'failed' };
      const bytes = bytesOf(page.content);
      if (bytes.length === 0 && offset < size) return { ok: false, why: 'failed' }; // a page that moves nothing
      pages.push(bytes);
      offset += bytes.length;
    }
  } catch {
    return { ok: false, why: 'failed' };
  }
  if (offset !== size || signal.aborted) return { ok: false, why: 'failed' };
  const url = URL.createObjectURL(new Blob(pages, { type: kind }));
  return { ok: true, url, release: () => URL.revokeObjectURL(url) };
}

// A linked copy's bytes read in pages over the wire, whole; a read its signal ends answers `failed` at once and asks for
// no further page
async function readLinked(client: MawsBridge, id: string, signal: AbortSignal): Promise<LinkedCopyLoad> {
  const pages: Uint8Array<ArrayBuffer>[] = [];
  let size: number | null = null;
  let kind: LinkedKind | null = null;
  let offset = 0;
  try {
    while (size === null || offset < size) {
      if (signal.aborted) return { ok: false, why: 'failed' };
      const result = await untilEnded(client.invoke('taskBoard.linked', { id, offset, length: ATTACHED_PAGE_BYTES }), signal);
      if (result === 'ended' || !result.ok) return { ok: false, why: 'failed' };
      const page = result.value;
      if (!page.ok) return { ok: false, why: page.why };
      if (size === null) {
        if (page.bytes > linkedBoundOf(page.kind)) return { ok: false, why: 'gone' };
        size = page.bytes;
        kind = page.kind;
      } else if (page.kind !== kind || page.bytes !== size) return { ok: false, why: 'failed' };
      const bytes = bytesOf(page.content);
      if (bytes.length === 0 && offset < size) return { ok: false, why: 'failed' }; // a page that moves nothing
      pages.push(bytes);
      offset += bytes.length;
    }
  } catch {
    return { ok: false, why: 'failed' };
  }
  if (offset !== size || signal.aborted) return { ok: false, why: 'failed' };
  const bytes = new Uint8Array(offset);
  let at = 0;
  for (const page of pages) {
    bytes.set(page, at);
    at += page.length;
  }
  const judged = linkedKindOf(bytes);
  return bytes.length > linkedBoundOf(judged) ? { ok: false, why: 'gone' } : { ok: true, kind: judged, bytes };
}

// A piece's bytes as base64, the wire's `content`
function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const STAGE_FAILED = 'MAWS could not attach the file.';

// A step of a staging over the wire: the service's answer, or `unheard` with why where the wire carried none (the step
// may or may not have been taken)
async function stageStep(client: MawsBridge, step: BoardStageStep): Promise<BoardStage | { unheard: string }> {
  const result = await client.invoke('taskBoard.stage', step);
  return result.ok ? result.value : { unheard: result.error.message };
}

// One staging of a file: an upload begun, its bytes appended in pieces in order, and committed, each step only while
// `admitted` holds. A commit the service answered took the upload whatever it said; an upload left open by anything
// else, a commit unheard among them, is dropped, on the link it began on (`link`) and never after that link moved.
async function stageOnce(client: MawsBridge, file: Blob, admitted: () => boolean, link: () => number | null): Promise<StageAnswer> {
  const began = link();
  let upload: string | null = null;
  const letGo: StageAnswer = { ok: false, why: 'failed', message: STAGE_LET_GO };
  try {
    const begun = await stageStep(client, { step: 'begin' });
    if ('unheard' in begun) return { ok: false, why: 'failed', message: begun.unheard };
    if (!begun.ok) return refusalOf(begun);
    if (!('upload' in begun)) return { ok: false, why: 'failed', message: STAGE_FAILED };
    upload = begun.upload;
    for (let at = 0; at < file.size; at += ATTACHED_PAGE_BYTES) {
      const piece = new Uint8Array(await file.slice(at, at + ATTACHED_PAGE_BYTES).arrayBuffer());
      if (!admitted()) return letGo;
      const appended = await stageStep(client, { step: 'append', upload, content: base64(piece) });
      if ('unheard' in appended) return { ok: false, why: 'failed', message: appended.unheard };
      if (!appended.ok) return refusalOf(appended);
    }
    if (!admitted()) return letGo;
    const committed = await stageStep(client, { step: 'commit', upload });
    if ('unheard' in committed) return { ok: false, why: 'failed', message: committed.unheard };
    upload = null;
    if (!committed.ok) return refusalOf(committed);
    return 'file' in committed ? { ok: true, file: committed.file } : { ok: false, why: 'failed', message: STAGE_FAILED };
  } catch (error) {
    return { ok: false, why: 'failed', message: error instanceof Error ? error.message : STAGE_FAILED };
  } finally {
    if (upload !== null && link() === began) void client.invoke('taskBoard.stage', { step: 'drop', upload }).catch(() => {});
  }
}

// The service's refusal of a step as a card can say it: `busy` to wait out, the three it names, and the rest a failure
function refusalOf(refused: Extract<BoardStage, { ok: false }>): StageAnswer {
  const why = refused.why === 'busy' || refused.why === 'kind' || refused.why === 'too-large' || refused.why === 'full' ? refused.why : 'failed';
  return { ok: false, why, message: refused.message };
}

// A sealed frame's token for a document, released at most once; a call the wire did not carry, or main refused, is none
async function sealedFrame(client: MawsBridge, document: string): Promise<SealedFrameLoad> {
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

export function appTaskBoardHost(client: MawsBridge = ipc, store: AppTaskBoardStore = theStore, wait?: (ms: number) => Promise<void>, save: (name: string, bytes: Uint8Array) => void = saveBytes): TaskBoardHost & AttachedFileHost & SealedFrameHost & AttachedStageHost & LinkedCopyHost {
  const opening = (url: string) => {
    if (!web(url)) return;
    void client.invoke('layout.openExternal', { url }).catch(() => {});
  };
  const staging = inTurn((file, admitted) => stageOnce(client, file, admitted, store.link), wait);
  // what a file chosen now is staged under: this generation of the link, while it takes files
  const admit = () => {
    const link = store.link();
    return () => store.takesFiles() && store.link() === link;
  };
  // Each key let go and not yet answered: the line it carried, the calls carrying it still out, and whether one may have
  // reached the door
  const unanswered = new Map<string, { line: BoardActLine; out: number; reached: boolean }>();
  // One call of the door with one line's text. A call the wire did not carry, or that passed its budget, is `failed`:
  // nobody knows whether the door took it, so the card offers the same line again. `unsent`: main refused it before any
  // daemon was handed it.
  const call = async (line: BoardActLine): Promise<{ result: BoardActResult; unsent: boolean }> => {
    try {
      const result = await client.invoke('taskBoard.act', { lines: [lineText(line)] });
      if (result.ok) return { result: result.value, unsent: false };
      return { result: { ok: false, why: 'failed', message: result.error.message }, unsent: isUnsent(result.error) };
    } catch (error) {
      return { result: { ok: false, why: 'failed', message: error instanceof Error ? error.message : String(error) }, unsent: false };
    }
  };
  return {
    newKey: () => crypto.randomUUID(),
    async act(line) {
      const before = unanswered.get(line.key);
      // a reopen, new or let go before, goes only to a door known on this link to take it (X2); held, a line let go before
      // stays under its key as it was, and goes again once the door is known to take it
      if ((before?.line ?? line).act === 'reopen' && !store.takesReopen()) return { ok: false, why: 'failed', message: BOARD_WORDS.reopenNotRead };
      // a line with files, new or let go before, goes only over a link that takes them (Y35)
      if (carriesFiles(before?.line ?? line) && !store.takesFiles()) return { ok: false, why: 'failed', message: BOARD_WORDS.filesWait };
      // a deferral or a Move to Open, new or let go before, goes only where the door and the service are known to take it (L16)
      if (deferring(before?.line ?? line) && !store.takesDefer()) return { ok: false, why: 'failed', message: BOARD_WORDS.deferNotRead };
      // a dismissal, new or let go before, likewise where they are known to take it (L36)
      if ((before?.line ?? line).act === 'dismiss' && !store.takesDismiss()) return { ok: false, why: 'failed', message: BOARD_WORDS.dismissNotRead };
      if (before === undefined && line.act !== 'reopen' && !store.current(line.task)) return { ok: false, why: 'failed', message: TASKS.notRead };
      const going = before ?? { line, out: 0, reached: false };
      unanswered.set(going.line.key, going);
      going.out += 1;
      const { result, unsent } = await call(going.line);
      going.out -= 1;
      if (!unsent) going.reached = true;
      const never = !going.reached && going.out === 0; // no call carrying it was ever handed to a daemon
      if ((never || settled(going.line.key, result)) && unanswered.get(going.line.key) === going) unanswered.delete(going.line.key);
      return never ? { ok: false, why: 'refused', message: TASKS.unsent } : result;
    },
    current: (task) => store.current(task),
    get wakesMawsSessions() {
      return store.wakesMaws();
    },
    get takesReopen() {
      return store.takesReopen();
    },
    get takesFiles() {
      return store.takesFiles();
    },
    get takesDefer() {
      return store.takesDefer();
    },
    get takesDismiss() {
      return store.takesDismiss();
    },
    openLink: opening,
    openPath: (path, line, session, options) => openTaskPath(session, path, line, client.localMachine, options),
    open: opening,
    file: (id, kind, signal) => readFile(client, id, kind, signal),
    linked: (id, signal) => readLinked(client, id, signal),
    save,
    admit,
    // a staging keeps to the admission it is handed, and always to this host's own grant besides
    stage: (file, admitted) => {
      const own = admit();
      return staging(file, () => own() && (admitted?.() ?? true));
    },
    frame: (document) => sealedFrame(client, document),
  };
}

let windowHost: TaskBoardHost | null = null;

/** The window's one host, made at its first use. */
export function windowTaskBoardHost(): TaskBoardHost {
  return (windowHost ??= appTaskBoardHost());
}

// A record of this machine's: its id addressed to `machine` (the window holds every session by its address), or bare
const ofMachine = (id: AppSessionId, machine: MachineRef): boolean => !isAddress(id) || machineOf(id) === machine;

/**
 * The session of this machine (`machine`) an engine session id names, as the task board records a session: the record
 * whose engine session it is, else one that had it before (`continuedFrom`); null where none does. Another machine's
 * records are not this board's.
 */
export function sessionOfEngine(engineSession: string, records: ReadonlyMap<AppSessionId, SessionRecord>, machine: MachineRef): AppSessionId | null {
  let wentOn: AppSessionId | null = null;
  for (const [id, record] of records) {
    if (!ofMachine(id, machine)) continue;
    if (record.engineSessionId === engineSession) return id;
    if (wentOn === null && record.continuedFrom?.includes(engineSession as SessionId) === true) wentOn = id;
  }
  return wentOn;
}

let engines: ReadonlyMap<AppSessionId, SessionRecord> = new Map();
/**
 * The records as `sessionOfEngine` reads them: the same map while no session came, went or got another engine id, so what
 * finds a task's session by it is not drawn again for what sessions write all the time.
 */
export function engineRecords(records: ReadonlyMap<AppSessionId, SessionRecord>): ReadonlyMap<AppSessionId, SessionRecord> {
  if (records === engines) return engines;
  let same = records.size === engines.size;
  for (const [id, record] of records) {
    if (!same) break;
    const before = engines.get(id);
    same = before !== undefined && before.engineSessionId === record.engineSessionId && (before.continuedFrom ?? []).join() === (record.continuedFrom ?? []).join();
  }
  if (!same) engines = records;
  return engines;
}

// This machine's latest session, by its record's last change, an archived one only where none is not
export function latestSession(records: ReadonlyMap<AppSessionId, SessionRecord>, machine: MachineRef): AppSessionId | null {
  let latest: SessionRecord | null = null;
  for (const [id, record] of records) {
    if (!ofMachine(id, machine)) continue;
    if (latest === null || (latest.archived && !record.archived) || (latest.archived === record.archived && record.updatedAt > latest.updatedAt)) latest = record;
  }
  return latest?.appId ?? null;
}

/**
 * A card's path link opened as a transcript's path chip opens one, for the session of `machine` that wrote its words
 * (`session`, its engine session), as above; a relative path whose writer is not here opens nothing.
 */
export function openTaskPath(session: string, path: string, line: number | undefined, machine: MachineRef, options?: { main?: boolean }): void {
  const { records } = useSessions.getState();
  const writer = sessionOfEngine(session, records, machine);
  if (writer === null && !(path.startsWith('/') || path === '~' || path.startsWith('~/'))) return; // a relative path is its writer's alone
  const shown = shownSession();
  const beside = shown !== null && (machine === ipc.localMachine || ofMachine(shown, machine)) ? shown : null;
  const opener = writer ?? beside ?? latestSession(records, machine);
  if (opener === null && machine !== ipc.localMachine) return;
  registeredActions().openFile(path, line, opener, options);
}
