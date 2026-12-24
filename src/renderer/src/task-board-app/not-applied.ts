// What the notice says of an act on another Mac's task that was not applied (the hosted store's H8, docs/doperpowers/
// plans/2026-12-22-hosted-store-h8-app.md, section 4, "A refusal is told once"): the person has moved on, so it names the
// Mac, the task as it was titled then and why, in the card's own reasons; and, where the act was pressed before MAWS last
// opened, which act it was and when.
import { formatClock, formatShortDate } from '@shared/app/date-format';
import type { StorePress } from '@shared/store-host/host';
import type { StoreUntold } from '@shared/store-client/window';
import { BoardActLineSchema, type BoardActLine } from '@shared/task-board/model';
import { receiptOf } from '@shared/task-board/presses';
import { actWord, notAppliedWhy } from '../task-board';
import { TASKS } from './copy';

/** The act's one line, as the board reads it; null where it is none the board pressed. */
export function untoldLine(act: Pick<StoreUntold, 'lines'>): BoardActLine | null {
  const read = act.lines.length === 1 ? BoardActLineSchema.safeParse(act.lines[0]) : null;
  return read?.success === true ? read.data : null;
}

/** The act as a press its card draws: with its line, which the hub may have let go of, and `lost` where the hub has no
 *  such press. */
export const untoldPress = (act: StoreUntold, line: BoardActLine | null = untoldLine(act)): StorePress<BoardActLine> => ({ key: act.press, record: act.record, recorded: null, lines: line === null ? null : [line], standing: act.fate ?? { state: 'lost' } });

const DAY = 24 * 60 * 60_000;
const dayOf = (at: number) => new Date(at).toDateString();
/** When it was pressed, as a person would say it: its time today, "yesterday", or its day. */
export const whenOf = (at: number, now: number) => (dayOf(at) === dayOf(now) ? formatClock(at) : dayOf(at + DAY) === dayOf(now) ? TASKS.yesterday : formatShortDate(at, now));

/** `opened`: when this window began, before which the person pressed it in a run that has ended. */
export function notAppliedNotice(act: StoreUntold, opened: number, now: number): string {
  const press = untoldPress(act);
  const line = press.lines?.[0] ?? null;
  const word = line === null ? '' : actWord(line);
  const at = Date.parse(act.at);
  const dated = at < opened && word !== '';
  const title = act.title === '' ? act.record : act.title;
  const verdict = receiptOf(press)?.verdict;
  if (act.fate !== null && 'receipt' in act.fate && verdict === undefined) return TASKS.unreadable(act.name, word === '' ? null : word, dated ? whenOf(at, now) : null, title);
  const why = notAppliedWhy(press, act.name, now);
  // the card's reason less its lead, and less what it says to do next, which the card is there to say
  const reason = (why ?? '').replace(/^Not applied: /, '').split('. ')[0]!.replace(/\.$/, '');
  // a deferral that changed is no change of the task the title names, so the card's reason says it
  const deferral = line?.act === 'defer' || line?.act === 'undefer';
  const what = verdict === 'stale' && !deferral ? TASKS.changedBefore(title, dated || word === '' ? null : word) : verdict === 'closed' ? TASKS.answeredThere(title) : TASKS.because(title, `${reason}.`);
  return dated ? TASKS.notAppliedFrom(word, whenOf(at, now), act.name, what) : TASKS.notApplied(act.name, what);
}
