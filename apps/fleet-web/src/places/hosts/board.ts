// One machine's board host over the store (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7a), as the
// hosted store's H7 writes it (Z7, "What a store's board host holds to": docs/doperpowers/plans/2026-12-06-hosted-store-
// h7-components.md). An adapter, and nothing more: each member does what that table says from the store layer
// (`StoreCopy`, `pressing`) and holds no rule of its own. What a card offers is read from the part's status by the
// model's own tests (S14); how a press is drawn, folded and counted is the components'.
import { STORE_KINDS, isStoreStub, type PressLine, type StoreRead } from 'org-protocol';
import { checkAttached, inTurn, STAGE_LET_GO } from '@shared/attached-files/stage';
import type { SealedFrameHost } from '@shared/sealed-frame/host';
import { BoardActLineSchema, BoardTaskSchema, setTakesReopen, type BoardActLine } from '@shared/task-board/model';
import type { StorePress } from '@shared/store-host/host';
import type { StoreBoardHost } from '../../../../../src/renderer/src/task-board';
import { openTab } from '../../frames/host';
import type { StoreCopy } from '../../store/copy';
import { refusalWords, type Pressing } from '../../store/press';
import { partCopyOf, unitPresses } from '../parts';

const TASK = STORE_KINDS.task;

export type BoardHostDeps = {
  machine: string; // the machine's ref
  copy: Pick<StoreCopy, 'machines' | 'records' | 'presses' | 'bytesUrl'>;
  acts: Pick<Pressing, 'press' | 'again' | 'cancelPress' | 'upload'>;
  frames: SealedFrameHost;
  openLink?: (url: string) => void;
  log?: (line: string, error?: unknown) => void;
};

/** Whether a record is a task this build reads whole: a body whose `task` the model reads, not a stub. Kept by the
 * record read, which the copy replaces when its digest moves. M7b: this must agree with `boardOfCopy`'s reading of the
 * same record (a stub; a body under `status.set`), and gives way to it where they differ. */
const reads = new WeakMap<StoreRead, boolean>();
/** What the host reads of a task record's body (H3's `TaskBody`, src/shared/task-store/records.ts, whose module is
 * Node's and so stays out of the page's typecheck). */
type TaskBodyRead = { task?: unknown; wakesMaws?: unknown };
function readsWhole(record: StoreRead): boolean {
  let whole = reads.get(record);
  if (whole === undefined) {
    const body = record.body as TaskBodyRead;
    whole = !isStoreStub(record.body) && BoardTaskSchema.safeParse(body.task).success;
    reads.set(record, whole);
  }
  return whole;
}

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
  const log = deps.log ?? ((line: string, error?: unknown) => console.warn(`fleet: ${line}`, error ?? ''));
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

  return {
    newKey: () => crypto.randomUUID(),
    current: (task) => {
      const record = records().find((r) => r.envelope.id === task);
      return record !== undefined && readsWhole(record);
    },
    get wakesMawsSessions() {
      // One for the machine as of its sync: every record of it carries the same.
      for (const record of records()) {
        const wakes = (record.body as TaskBodyRead).wakesMaws;
        if (typeof wakes === 'boolean') return wakes;
      }
      return false;
    },
    get takesReopen() {
      return takes() && setTakesReopen(status()?.set ?? undefined);
    },
    takesFiles: false, // S14: until H3's M7 says from which version a press brings files
    openLink: deps.openLink ?? openTab,
    async file(id, kind) {
      const record = records().find((r) => r.envelope.bytes.some((b) => b.sha256 === id));
      const named = record?.envelope.bytes.find((b) => b.sha256 === id);
      if (record === undefined || named === undefined || named.type !== kind) return { ok: false, why: 'gone' };
      // The route's own address, under the session's cookie, so a video's ranges are the route's.
      return { ok: true, url: copy.bytesUrl(machine, TASK, record.envelope.id, id), release: () => {} };
    },
    admit: () => () => takes(),
    stage: (file, admitted) => staging(file, () => takes() && (admitted?.() ?? true)),
    frame: (document) => deps.frames.frame(document),
    open: (href) => deps.frames.open(href),
    press: (line) =>
      acts.press({
        machine,
        kind: TASK,
        record: line.task,
        bound: null,
        lines: [line as PressLine],
        bytes: 'files' in line && line.files !== undefined ? line.files.map((f) => f.id) : [],
      }),
    again: (press) => acts.again(press),
    cancel: (press) => void acts.cancelPress(machine, press).catch((error: unknown) => log(`cancelling ${press}`, error)),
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
