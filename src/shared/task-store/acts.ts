// A press of the board's kind (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md, T7; Interfaces, "A press's
// line"): one line for the board's door, held to the little the kind reads of it. Everything else of the line is the
// door's to judge, at whatever version of the set it is: a kind that restated the line's schema would refuse a line a
// newer door takes. Two members are held here because a press waits (the hosted store's H8, T7; docs/doperpowers/plans/
// 2026-12-22-hosted-store-h8-app.md, section 4): a `defer` and an `undefer` name the deferral they were drawn over, or null,
// since a deferral made meanwhile moves no revision; and no line says when it was pressed, which is the hub's clock's to
// say and the machine's to give the door (`doorText`). The page's own sending holds a press to this same reading before it
// signs one (src/shared/store-client/press.ts).
//
// A `dismiss` (docs/doperpowers/specs/2026-12-31-hosted-page-whole-design.md, section 2) was not read by this kind when the
// door first took one, so its version says nothing of whether a machine takes it as a press: a machine's records do
// (`TaskBody.takesDismiss`), and a surface offers it by that.
import type { Hex64, Press } from 'org-protocol';

/**
 * Each act a surface may press, with the version of the board's published set whose door first takes it as a press: a
 * `defer` and an `undefer` from 12, where a line can name its deferral, though the door has taken both from 8.
 */
export const TASK_PRESS_ACTS = { done: 1, decline: 1, comment: 1, seen: 1, reopen: 6, dismiss: 9, defer: 12, undefer: 12 } as const;

export type TaskPressLine = { key: string; act: keyof typeof TASK_PRESS_ACTS; task: string; files: Array<{ id: Hex64; name: string }>; needs: number };

/** A line's key, as the set's schema writes a UUID. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TASK_ID = /^t[1-9][0-9]*$/;
const OUTCOME_KEY = /^t[1-9][0-9]*\.[1-9][0-9]*$/;
const HEX64 = /^[0-9a-f]{64}$/;
/** How many files a line may name (the set's `files`). */
const LINE_FILES_MAX = 8;

const isObj = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isAct = (value: unknown): value is keyof typeof TASK_PRESS_ACTS => typeof value === 'string' && Object.hasOwn(TASK_PRESS_ACTS, value);

/**
 * T7: a press's one line, held to what the kind reads of it; null where it is not one. `needs` is the door's version its
 * act needs. The press names the task as its record and no bound, and brings exactly the files its line names; a `defer` or
 * an `undefer` names its deferral, and no line a pressed time.
 */
export function readPressLine(press: Pick<Press, 'record' | 'bound' | 'lines' | 'bytes'>): TaskPressLine | null {
  if (typeof press.record !== 'string' || !TASK_ID.test(press.record) || press.bound !== null || press.lines.length !== 1) return null;
  const line = press.lines[0]!;
  if (line.v !== 1 || typeof line.key !== 'string' || !UUID.test(line.key) || line.task !== press.record || !isAct(line.act)) return null;
  if ('press' in line) return null;
  if ((line.act === 'defer' || line.act === 'undefer') && line.deferral !== null && !(typeof line.deferral === 'string' && OUTCOME_KEY.test(line.deferral))) return null;
  const files: TaskPressLine['files'] = [];
  if (line.files !== undefined) {
    if (!Array.isArray(line.files) || line.files.length < 1 || line.files.length > LINE_FILES_MAX) return null;
    for (const file of line.files as unknown[]) {
      if (!isObj(file) || typeof file.id !== 'string' || !HEX64.test(file.id) || typeof file.name !== 'string' || file.name === '') return null;
      files.push({ id: file.id, name: file.name });
    }
  }
  const named = new Set(files.map((file) => file.id));
  const brought = new Set(press.bytes);
  if (named.size !== files.length || brought.size !== press.bytes.length || named.size !== brought.size || ![...named].every((id) => brought.has(id))) return null;
  return { key: line.key, act: line.act, task: press.record, files, needs: TASK_PRESS_ACTS[line.act] };
}
