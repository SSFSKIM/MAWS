// One machine's board host over the store (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7), as the
// hosted store's H7 writes it (Z7, "What a store's board host holds to": docs/doperpowers/plans/2026-12-06-hosted-store-
// h7-components.md). An adapter, and nothing more: each member does what that table says from the store layer
// (`StoreCopy`, `pressing`) and holds no rule of its own. What a card offers is read from the part's status by the
// model's own tests (S14); how a press is drawn, folded and counted is the components'. What the copy holds of a task
// is H7's `boardOfCopy`'s reading of the machine's records, the one the part is drawn from (`copiedBoard`), so the card
// and its host never read a record two ways. What differs between surfaces (Fleet Web's page, the app) is handed in: how
// a link and a file open, and whether a diagram draws.
import { STORE_KINDS, type Hex64, type PressLine, type StoreRead } from 'org-protocol';
import { checkAttached, inTurn, STAGE_LET_GO } from '@shared/attached-files/stage';
import type { AttachedFileLoad, LinkedCopyLoad } from '@shared/attached-files/host';
import type { AttachedKind } from '@shared/attached-files/kinds';
import { linkedBoundOf, linkedKindOf } from '@shared/attached-files/linked';
import type { SealedFrameHost } from '@shared/sealed-frame/host';
import { boardOfCopy, type CopiedBoard } from '@shared/task-board/copied';
import { BoardActLineSchema, setNamesDeferral, setTakesDismiss, setTakesReopen, type BoardActLine } from '@shared/task-board/model';
import type { PartCopy, StorePress } from '@shared/store-host/host';
import { TASK_PRESS_ACTS } from '@shared/task-store/acts';
import type { StoreBoardHost } from '../../../renderer/src/task-board/host';
import { StoreRefused } from '../client';
import type { StoreCopy } from '../copy';
import { refusalWords, type Pressing } from '../press';
import { partCopyOf, unitPresses, type MachineStanding } from '../parts';

const TASK = STORE_KINDS.task;

/** H7's reading of one machine's task records under the kind's status, kept by the records' list (which the copy
 * replaces whenever it changes) and the status it was read under, so the part and its host share one reading. */
const readings = new WeakMap<readonly StoreRead[], { status: string; board: CopiedBoard }>();
export function copiedBoard(records: readonly StoreRead[], status: Pick<PartCopy, 'on' | 'readOnly' | 'set'>): CopiedBoard {
  const key = `${status.on}/${status.readOnly}/${status.set}`;
  const held = readings.get(records);
  if (held !== undefined && held.status === key) return held.board;
  const board = boardOfCopy(records, { on: status.on, readOnly: status.readOnly, set: status.set });
  readings.set(records, { status: key, board });
  return board;
}

export type BoardHostDeps = {
  machine: string; // the machine's ref
  copy: Pick<StoreCopy, 'records' | 'presses'> & { machines(): readonly MachineStanding[] };
  /** Supplied by a surface taking files: the sign-in they were chosen under. */
  fileGeneration?(): number;
  acts: Pick<Pressing, 'press' | 'again' | 'upload'> & { cancelPress(machine: string, key: string): Promise<unknown> };
  frames: SealedFrameHost;
  openLink: (url: string) => void;
  /** Whether a closed `mermaid` fence of an agent's text draws as a diagram on this surface (S19). */
  diagrams: boolean;
  /** The bytes a record's envelope names, at an address of the surface's own making. */
  file: (record: string, sha256: Hex64, kind: AttachedKind, signal: AbortSignal) => AttachedFileLoad | Promise<AttachedFileLoad>;
  /** The bytes a record's envelope names, read whole: how a linked copy of text or of another kind opens on a surface that
   *  reads one, with `save`, its way to save one as a download. A surface without them opens none (K63). */
  bytes?: (record: string, sha256: Hex64, signal: AbortSignal) => Promise<Uint8Array>;
  save?: (name: string, bytes: Uint8Array) => void;
  log: (line: string, error?: unknown) => void;
};

/** A store's board host for one machine. */
export function storeBoardHost(deps: BoardHostDeps): StoreBoardHost {
  const { machine, copy, acts } = deps;
  const records = () => copy.records(machine, TASK);
  const status = () => {
    const held = copy.machines().find((m) => m.ref === machine);
    return held === undefined ? null : partCopyOf(held, TASK);
  };
  /** S14's two conditions beside an act's own: the kind is on at the machine and not read-only. */
  const takes = () => {
    const now = status();
    return now !== null && now.on && !now.readOnly;
  };
  /** An act the set takes, the part takes acts, and H3's kind names (S14). */
  const takesAct = (act: string, bySet: (set: number | undefined) => boolean) => takes() && bySet(status()?.set ?? undefined) && Object.hasOwn(TASK_PRESS_ACTS, act);
  const copied = () => copiedBoard(records(), status() ?? { on: false, readOnly: false, set: null });
  const takesFiles = () => deps.fileGeneration !== undefined && takes() && !status()?.gone && copied().takesFiles === true;
  // A surface that does not offer attachments keeps the store adapter's original, lower-level staging contract.
  const canStage = deps.fileGeneration === undefined ? takes : takesFiles;
  const staging = inTurn(async (file, admitted) => {
    const check = await checkAttached(file);
    if (!check.ok) return { ok: false, why: check.why, message: check.why === 'kind' ? 'Not a picture or a video this page can attach.' : 'Too large to attach.' };
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!admitted()) return { ok: false, why: 'failed', message: STAGE_LET_GO };
    try {
      const id = await acts.upload(machine, bytes);
      return { ok: true, file: { id, kind: check.kind, bytes: bytes.byteLength } };
    } catch (error) {
      return { ok: false, why: 'failed', message: refusalWords(error) };
    }
  });

  const readBytes = deps.bytes;
  /** The record whose envelope names `id`, and what it says of it. */
  const namedBy = (id: string) => {
    for (const { envelope } of records()) {
      const named = envelope.bytes.find((b) => b.sha256 === id);
      if (named !== undefined) return { record: envelope.id, named };
    }
    return null;
  };

  return {
    newKey: () => crypto.randomUUID(),
    current: (task) => {
      const card = copied().card(task);
      return card !== 'none' && 'task' in card;
    },
    get wakesMawsSessions() {
      return copied().wakesMaws; // one for the machine as of its sync
    },
    get takesReopen() {
      return takesAct('reopen', setTakesReopen);
    },
    get takesDefer() {
      return takesAct('defer', setNamesDeferral); // H8's T7: a press waits, so it names the deferral its card showed
    },
    get takesDismiss() {
      return takesAct('dismiss', setTakesDismiss) && copied().takesDismiss === true; // the set alone is an older MAWS's too, which refuses the press
    },
    get takesFiles() { return takesFiles(); },
    markdown: { diagrams: deps.diagrams },
    openLink: deps.openLink,
    async file(id, kind, signal) {
      const at = namedBy(id);
      if (at === null || at.named.type !== kind) return { ok: false, why: 'gone' };
      return deps.file(at.record, id, kind, signal);
    },
    ...(readBytes !== undefined && {
      async linked(id: string, signal: AbortSignal): Promise<LinkedCopyLoad> {
        const at = namedBy(id);
        if (at === null) return { ok: false, why: 'gone' };
        try {
          const bytes = await readBytes(at.record, id, signal);
          const kind = linkedKindOf(bytes); // never the record's word, nor the route's (N19)
          return bytes.length > linkedBoundOf(kind) ? { ok: false, why: 'gone' } : { ok: true, kind, bytes };
        } catch (error) {
          return { ok: false, why: error instanceof StoreRefused && error.error === 'not-found' ? 'gone' : 'failed' };
        }
      },
    }),
    ...(deps.save !== undefined && { save: deps.save }),
    admit() {
      const chosen = deps.fileGeneration?.();
      return () => chosen === deps.fileGeneration?.() && canStage();
    },
    stage: (file, admitted) => staging(file, () => canStage() && (admitted?.() ?? true)),
    frame: (document) => deps.frames.frame(document),
    open: (href) => deps.frames.open(href),
    press: (line) => deps.fileGeneration && 'files' in line && line.files?.length && !takesFiles()
      ? Promise.resolve({ sent: 'no', message: 'This machine is not taking files. Open the task there to attach one.' })
      : acts.press({
        machine,
        kind: TASK,
        record: line.task,
        bound: null,
        lines: [line as PressLine],
        bytes: 'files' in line && line.files !== undefined ? line.files.map((f) => f.id) : [],
      }),
    again: (press) => acts.again(press),
    cancel: (press) => void acts.cancelPress(machine, press).catch((error: unknown) => deps.log(`cancelling ${press}`, error)),
  };
}

/** A board's press as the door takes its one line; null where the press is not one line the model reads. */
const boardLines = unitPresses<BoardActLine>((lines) => {
  if (lines.length !== 1) return null;
  const line = BoardActLineSchema.safeParse(lines[0]);
  return line.success ? [line.data] : null;
});

/** The board part's `presses` for one machine (Z7: every press of the member's the copy shows for tasks, and every one
 * this page sent from the moment its sending settled). */
export const boardPresses = (copy: Pick<StoreCopy, 'presses'>, machine: string): StorePress<BoardActLine>[] => boardLines(copy.presses(machine, TASK));
