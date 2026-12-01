// What each press of the phone's sheet saw (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md
// §Q6, step 1 of `send`): the components build a Send's lines at the press and make its call later, in an effect, so a
// question rewritten in between would bind the act to a question the person never saw. The press is the update that
// takes the memory's slot for a new attempt (ChannelSheet's `onMemory`); the questions of its lines, as drawn then, are
// captured here by the lines' keys, and the host's bound is made of them (sheet-host.ts, `shown`).
import type { SheetLine, SheetQuestion } from '@shared/sheet/model';
import type { SheetPartView } from './sheet-part';

const keysOf = (lines: readonly SheetLine[]) => lines.map((line) => line.key).join(' ');

export class SheetPresses {
  readonly #seen = new Map<string, ReadonlyMap<string, SheetQuestion>>();

  /** A press of `lines` on the sheet drawn as `view`: each line's question as shown, where it was shown whole. */
  press(lines: readonly SheetLine[], view: Pick<SheetPartView, 'model' | 'tooLarge'>): void {
    const shown = new Map<string, SheetQuestion>();
    for (const line of lines) {
      const question = line.id === undefined ? undefined : view.model?.open.find((open) => open.id === line.id);
      if (question !== undefined && !view.tooLarge.questions.has(question.id)) shown.set(question.id, question);
    }
    this.#seen.set(keysOf(lines), shown);
  }

  /** What the press of `lines` saw, once (null: no press of them was seen in this window). */
  take(lines: readonly SheetLine[]): ReadonlyMap<string, SheetQuestion> | null {
    const key = keysOf(lines);
    const seen = this.#seen.get(key) ?? null;
    this.#seen.delete(key);
    return seen;
  }
}
