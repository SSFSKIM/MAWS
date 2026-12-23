// A Send to another Mac's sheet that was not applied is told once (the hosted store's H8, docs/doperpowers/plans/
// 2026-12-22-hosted-store-h8-app.md, sections 4 and 6), as an act on its tasks is (../../task-board-app/other-macs.ts): by
// the note on the sheet where the person has it in view, else by a notice that stays until dismissed and opens it; and main
// is told that it was. The answer's words are never lost: they are on the sheet, put back there from main's file where a
// run of the app before this one sent them.
import type { AppSessionId } from '@shared/graph/ids';
import { questionOfItem } from '@shared/attention/sheet-item';
import { addressOf, isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import type { StoreUntold } from '@shared/store-client/window';
import { endWords, recallSend } from '../../sheet';
import { useAttention, storedKey } from '../../stores/attention';
import { useLayout } from '../../stores/layout';
import { useNotices } from '../../stores/notices';
import { useSessions } from '../../stores/sessions';
import { selectSheetMemory, updateSheetMemory, useSheets } from '../../stores/sheet';
import { TASKS } from '../../task-board-app/copy';
import { whenOf } from '../../task-board-app/not-applied';
import { otherMacs } from '../../task-board-app/other-macs';
import { isInView } from './in-view';
import { forgetRefused, isKept, keepRefused, QUESTION, refusedPress } from './stored';
import { openSheet } from './SheetTool';

/** Why it was not applied, as a notice away from the sheet says it; null for one taken back, whose words return to their
 * field and which there is nothing to say of. `opened`: when this window began. */
export function sendNotAppliedNotice(act: StoreUntold, opened: number, now: number): string | null {
  const { standing, lines } = refusedPress(act);
  const at = Date.parse(act.at);
  const dated = at < opened;
  const title = act.title === '' ? 'A question' : act.title;
  const over = standing.state === 'answered' || standing.state === 'lost' ? endWords(standing, act.name) : undefined;
  if (over === null) return null;
  const verdicts = 'verdicts' in standing ? standing.verdicts : {};
  const verdict = (lines ?? []).map((line) => (Object.hasOwn(verdicts, line.key) ? verdicts[line.key]!.verdict : null)).find((word) => word !== null && word !== 'applied' && word !== 'retracted');
  const what = typeof over === 'string'
    ? TASKS.because(title, `${over.replace(/^Not (?:applied|sent): /, '').split('. ')[0]!.replace(/\.$/, '')}.`)
    : verdict === 'stale' ? TASKS.changedBefore(title, dated ? null : 'answer')
    : verdict === 'closed' ? TASKS.answeredThere(title)
    : TASKS.because(title, 'the session had already taken it.');
  return dated ? TASKS.notAppliedFrom('answer', whenOf(at, now), act.name, what) : TASKS.notApplied(act.name, what);
}

/** The session a sheet of another Mac stands on: where the store draws it, where one of its questions waits, or its own
 * terminal row. Null where this app lists none. */
function rowOf(machine: MachineRef, session: string): AppSessionId | null {
  const { stored, bySession } = useAttention.getState();
  const row = stored.get(storedKey(machine, session))?.row;
  if (row !== undefined) return row;
  for (const [id, items] of bySession) if (isAddress(id) && machineOf(id) === machine && items.some((item) => questionOfItem(item.id)?.session === session)) return id;
  const own = addressOf(machine, session) as AppSessionId;
  const linked = useSheets.getState().remote.get(machine)?.get(session)?.appSessionId ?? null;
  const { listed, records } = useSessions.getState();
  return [linked as AppSessionId | null, own].find((id): id is AppSessionId => id !== null && (listed.has(id) || records.has(id))) ?? null;
}

export interface RefusalDeps {
  visible?(): boolean;
  watchVisibility?(listener: () => void): () => void;
  now?(): number;
}

export function connectSheetRefusals(deps: RefusalDeps = {}): () => void {
  const visible = deps.visible ?? (() => document.visibilityState === 'visible');
  const now = deps.now ?? Date.now;
  const opened = now();
  const notices = new Set<string>();
  const watch = deps.watchVisibility ?? ((listener) => {
    document.addEventListener('visibilitychange', listener);
    return () => document.removeEventListener('visibilitychange', listener);
  });

  function open(act: StoreUntold): void {
    const machine = act.machine as MachineRef;
    const row = rowOf(machine, act.record);
    if (row === null) return;
    const layout = useLayout.getState();
    layout.setOverviewOpen(false);
    layout.openSession(row);
    const id = act.lines.find((line) => typeof (line as { id?: unknown }).id === 'string') as { id?: string } | undefined;
    openSheet(row, id?.id ?? null, act.record);
  }

  /** Signed out: nothing of another Mac's stays. */
  function empty(): void {
    for (const id of notices) useNotices.getState().dismiss(id);
    notices.clear();
    forgetRefused();
  }

  /** A hidden window has shown nobody anything. */
  function tell(): void {
    if (otherMacs.connection().state === 'off') return empty();
    if (!visible()) return;
    for (const act of otherMacs.untold()) {
      if (act.kind !== QUESTION || isKept(act.press)) continue;
      const key = addressOf(act.machine as MachineRef, act.record);
      keepRefused(act);
      const memory = selectSheetMemory(useSheets.getState(), key);
      if (memory.over?.has(act.press)) { // the sheet had its verdict from the Mac's link
        otherMacs.told(act.press);
        continue;
      }
      const mine = memory.acts.some((sent) => act.lines.some((line) => line.key === sent.key));
      // One this window did not send, or has forgotten: its words may be nowhere but in main's file.
      if (!mine) updateSheetMemory(key, (memory) => recallSend(memory, refusedPress(act).lines ?? [], Date.parse(act.at)));
      const text = sendNotAppliedNotice(act, opened, now());
      if (text !== null && (!mine || !isInView(key))) {
        const id = `not-applied-${act.press}`;
        notices.add(id);
        const row = rowOf(act.machine as MachineRef, act.record);
        useNotices.getState().toast({ id, level: 'warning', text, actions: row === null ? [] : [{ label: 'Open', run: () => open(act) }], dismissible: true, durationMs: Infinity });
      }
      otherMacs.told(act.press);
    }
  }

  const offs = [otherMacs.subscribe(tell), watch(tell)];
  tell();
  return () => {
    for (const off of offs) off();
    empty();
  };
}
