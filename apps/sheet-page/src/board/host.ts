// The page's TaskBoardHost (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §12, §13; P11, P12, P21):
// what the board's components ask of a surface, answered through the page's requests (../api.ts), each of which carries
// the credential only on a proven connection. A new line goes out only for a task that is current, its card drawn from
// a read of the connection it would go out on (the board's store says), as the sheet's host sends nothing on a model
// that is not fresh: otherwise it makes no request and is answered `failed`. A line this host let go before goes again
// as it was, current or not, for as long as its act is unanswered: changing it would be another line under a used key,
// and the door answers the same line again with its first verdict. A line is kept only while the door has given its act
// no verdict, and only within one pairing (the store's `pairing()`, which moves at a pairing's change and at a proven
// revocation, never at an ordinary reconnect): a line answered, or kept under another pairing, is a new line again.
// Whether MAWS wakes a MAWS-run session is read from the board's last read each time it is asked, and whether the door
// takes a reopen from the board's store (`takesReopen`, the Task Board's B6 §28, W19) likewise. A reopen line is gated by
// that and not by `current`: new or let go before, it goes out only while a snapshot read of the present connection says
// the door takes it (X2: an older door refuses the whole call, and the line's verdict would be lost); one held so stays
// as it was under its key and goes again once that is so. A key is a UUID in
// lower case from getRandomValues, which a page that is no secure context has (T21). A link opens in a new tab that has
// no opener. A task's file (the Task Board's B7, §35, Y18) is fetched with the credential and drawn from an object URL of
// its bytes, which the card releases; bytes the service read as another kind than the record's, or past the kind's
// bound, are `gone`. A block of HTML (§36, Y25, Y27) is framed at a ticket the page mints for its document with the
// credential (`POST /api/frames`), one a mount and none reused: a ticket the frame host has dropped (its credential's 64
// are shared with the sheet's frames, the oldest dropped first) answers 404, and the frame mints again. Releasing a
// ticket forgets it; the frame host drops it in its turn. A frame's link, checked by the frame component, opens as a
// body's link does: a new tab with no opener and no referrer.
//
// The person's files (the Task Board's B7, §33, §37, Y23, Y35): a file is staged with the credential as the body of
// `POST /api/tasks/files`, one at a time, since the page server reads one such body a browser and answers a second
// `busy`, which is waited out and sent again; and only under what admitted it at the choice (`admit`): the pairing and
// the connection then, while the board's store says that connection takes files (`takesFiles`). A staging waiting its turn or
// a busy wait when either moves is sent no more, so no byte of a file goes under a pairing or to a service it was not
// chosen for: the credential is read at each request. A line with files, new or let go before, goes out only while the
// connection takes files: one held stays as it was under its key.
//
// The Task Board's B8 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §42, L16, L20): the page's host is made
// once in the page's own file and handed to the board's view, which hands it on with the board's store's word that the
// connection takes a deferral (`withDefers`): a `defer` or an `undefer` line, new or let go before, goes out only while
// a snapshot read of the present connection says the door and the service take it, and a new one only for a task that
// is current, as a done's does (the host's own rule for every line but a reopen). B8's M6 (§47, L36, L39): and with the
// store's word that the connection takes a dismissal (`withDismisses`), which gates a `dismiss` line the same way. Each
// gate judges the line that would go, the one kept under the key where there is one (`goingOf`), as the host's own gates do.
//
// The Task Board's B9 (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §52, J9): a linked copy is fetched
// with the credential from the page's own data route (`GET /api/tasks/links/<id>`, always plain bytes, an attachment) and
// handed back whole, its kind judged from its bytes (`linkedKindOf`), never from a header; bytes past their kind's bound
// are `gone`. A copy is saved as a download by an object URL of its bytes typed `application/octet-stream`, pressed
// through an `<a download>` of its name that is in no document, and revoked once the press has been handed on: no
// navigation, no tab, and no type a browser would run.
import type { AttachedFileHost, AttachedStageHost, LinkedCopyHost } from '@shared/attached-files/host';
import type { SealedFrameHost } from '@shared/sealed-frame/host';
import { inTurn } from '@shared/attached-files/stage';
import { boundOf } from '@shared/attached-files/kinds';
import { linkedBoundOf, linkedKindOf } from '@shared/attached-files/linked';
import type { BoardActLine, BoardActResult } from '@shared/task-board/model';
import { BOARD_WORDS, carriesFiles, verdictFor, type TaskBoardHost } from '../../../../src/renderer/src/task-board';
import type { BoardApi } from '../api';
import { BOARD } from '../copy';

const HEX = '0123456789abcdef';

// The line the page's host would send for a line handed to it: the one kept under its key in the present pairing, else
// itself. Held on the host under a key of this module alone, so a wrapper made over it (or over another wrapper) gates
// what goes, and nothing else reads it.
const GOING = Symbol('the line that would go');
type Going = { readonly [GOING]?: (line: BoardActLine) => BoardActLine };
const goingOf = (host: object, line: BoardActLine): BoardActLine => (host as Going)[GOING]?.(line) ?? line;

/** B9's `save`: the bytes as a download under `name`, through an anchor in no document, its object URL revoked after the press. */
export function saveBytes(name: string, bytes: Uint8Array): void {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.rel = 'noopener';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** A version 4 UUID in lower case, from 16 random bytes. */
function newKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  let hex = '';
  for (const byte of bytes) hex += HEX[byte >> 4]! + HEX[byte & 15]!;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// The door is done with a line once it gave its act a verdict, a reopen's among them or a `file-missing` (B7's K39), or
// refused the call whole (it never will take it)
const settled = (key: string, result: BoardActResult) => (result.ok ? verdictFor(result, key) !== undefined || (result.fileMissing?.includes(key) ?? false) : result.why === 'refused');

export function pageBoardHost(deps: {
  api: Pick<BoardApi, 'act' | 'file' | 'frame' | 'stage' | 'linked'>;
  current(task: string): boolean; // the board's store's P21
  pairing(): number; // the board's store's pairing, which a line is kept under
  link(): number | null; // the board's store's connection generation (its `live`), which a staging is admitted under
  wakesMaws(): boolean; // the board's last snapshot read's word, false where absent (P12)
  takesReopen(): boolean; // the board's store's word that the door takes a reopen (B6's W19)
  takesFiles(): boolean; // the board's store's word that the connection takes files (B7's Y23)
  open?: (url: string, target: string, features: string) => unknown;
  wait?: (ms: number) => Promise<void>; // a busy staging's wait; a timer by default
  save?: (name: string, bytes: Uint8Array) => void; // B9: a copy saved as a download; `saveBytes` by default
}): TaskBoardHost & AttachedFileHost & SealedFrameHost & AttachedStageHost & LinkedCopyHost {
  const opening = (url: string) => void (deps.open ? deps.open(url, '_blank', 'noopener,noreferrer') : window.open(url, '_blank', 'noopener,noreferrer'));
  const unanswered = new Map<string, BoardActLine>(); // each key let go and not yet answered, with the line it carried
  let under = deps.pairing();
  const staging = inTurn((file) => deps.api.stage(file), deps.wait);
  // what a file chosen now is staged under: this pairing and this connection, while that connection takes files
  const admit = () => {
    const pairing = deps.pairing();
    const link = deps.link();
    return () => deps.takesFiles() && deps.pairing() === pairing && deps.link() === link;
  };
  // a staging keeps to the admission it is handed, and always to this host's own grant besides
  const stage = (file: Blob, admitted?: () => boolean) => {
    const own = admit();
    return staging(file, () => own() && (admitted?.() ?? true));
  };
  const host: TaskBoardHost & AttachedFileHost & SealedFrameHost & AttachedStageHost & LinkedCopyHost = {
    newKey,
    async act(line): Promise<BoardActResult> {
      if (deps.pairing() !== under) {
        unanswered.clear(); // a pairing's lines are not another's
        under = deps.pairing();
      }
      const before = unanswered.get(line.key);
      const going = before ?? line;
      // a reopen, new or let go before, goes only to a door known on this connection to take it (X2); held, a line let go
      // before stays under its key as it was, and goes again once the door is known to take it
      if (going.act === 'reopen' && !deps.takesReopen()) return { ok: false, why: 'failed', message: BOARD_WORDS.reopenNotRead };
      // a line with files, new or let go before, goes only over a connection that takes them (Y35)
      if (carriesFiles(going) && !deps.takesFiles()) return { ok: false, why: 'failed', message: BOARD_WORDS.filesWait };
      if (before === undefined && line.act !== 'reopen' && !deps.current(line.task)) return { ok: false, why: 'failed', message: BOARD.notRead };
      unanswered.set(going.key, going);
      const result = await deps.api.act([going]);
      if (settled(going.key, result) && unanswered.get(going.key) === going) unanswered.delete(going.key);
      return result;
    },
    current: (task) => deps.current(task),
    get wakesMawsSessions() {
      return deps.wakesMaws();
    },
    get takesReopen() {
      return deps.takesReopen();
    },
    get takesFiles() {
      return deps.takesFiles();
    },
    admit,
    stage,
    openLink: opening,
    open: opening,
    async frame(document) {
      const answer = await deps.api.frame(document);
      return answer.ok ? { ok: true, url: answer.url, release: () => {} } : { ok: false };
    },
    async file(id, kind, signal) {
      const answer = await deps.api.file(id, signal);
      if (!answer.ok) return answer;
      if (answer.kind !== kind || answer.bytes.size > boundOf(kind)) return { ok: false, why: 'gone' };
      const url = URL.createObjectURL(answer.bytes.type === kind ? answer.bytes : new Blob([answer.bytes], { type: kind }));
      return { ok: true, url, release: () => URL.revokeObjectURL(url) };
    },
    async linked(id, signal) {
      const answer = await deps.api.linked(id, signal);
      if (!answer.ok) return answer;
      const kind = linkedKindOf(answer.bytes);
      if (answer.bytes.length > linkedBoundOf(kind)) return { ok: false, why: 'gone' };
      return { ok: true, kind, bytes: answer.bytes };
    },
    save: deps.save ?? saveBytes,
  };
  // what would go for a line, as `act` takes it: not enumerable, so nothing that copies the host carries it
  Object.defineProperty(host, GOING, { value: (line: BoardActLine) => (deps.pairing() === under ? (unanswered.get(line.key) ?? line) : line) });
  return host;
}

/**
 * The page's host with the board's store's word on deferrals (B8's L16): `takesDefer` as the store answers it at each
 * ask, and a `defer` or an `undefer` line answered `failed`, with no request made, while it is false, so a line let go
 * before stays under its key as it was and goes again once it is true. The line judged is the one that would go: the
 * one kept under the key where the host keeps one. Everything else is the host's own.
 */
export function withDefers<H extends TaskBoardHost>(host: H, takesDefer: () => boolean): H & { readonly takesDefer: boolean } {
  const deferring = (line: BoardActLine) => line.act === 'defer' || line.act === 'undefer';
  return Object.create(host, {
    takesDefer: { get: takesDefer, enumerable: true },
    act: { value: (line: BoardActLine): Promise<BoardActResult> => (deferring(goingOf(host, line)) && !takesDefer() ? Promise.resolve({ ok: false, why: 'failed', message: BOARD_WORDS.deferNotRead }) : host.act(line)), enumerable: true },
  }) as H & { readonly takesDefer: boolean };
}

/**
 * The page's host with the board's store's word on dismissals (B8's L36, L39), as `withDefers` hands on its word on
 * deferrals: `takesDismiss` as the store answers it at each ask, and a `dismiss` line answered `failed`, with no request
 * made, while it is false, so a line let go before stays under its key as it was and goes again once it is true.
 * Everything else is the host's own.
 */
export function withDismisses<H extends TaskBoardHost>(host: H, takesDismiss: () => boolean): H & { readonly takesDismiss: boolean } {
  return Object.create(host, {
    takesDismiss: { get: takesDismiss, enumerable: true },
    act: { value: (line: BoardActLine): Promise<BoardActResult> => (goingOf(host, line).act === 'dismiss' && !takesDismiss() ? Promise.resolve({ ok: false, why: 'failed', message: BOARD_WORDS.dismissNotRead }) : host.act(line)), enumerable: true },
  }) as H & { readonly takesDismiss: boolean };
}
