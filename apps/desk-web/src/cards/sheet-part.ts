// The sheet part of a session's `cards` subscription as the page holds it (the question sheet's C6.3,
// docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q4, §Q6; the composite's §4 and §6): the endpoint sends
// the phone's cut of the session's view, one snapshot a page, and says `unavailable` when this Mac cannot judge it now.
// Pages are held through `takePage`, so a part of a cut is never handed to the components as the whole: until every page
// of one cut is held, the model shown stays the one before (the components keep its drafts). An `unavailable` state
// keeps that model too, and says so; a subscription that ends drops the model, and the memory stays in storage.
//
// The model is `modelOfView` of the whole with what this surface was told of its own acts (`known`, the stored verdicts:
// the phone has no lookup), and `session` is the engine session id a put names.
import type { SheetModel, SheetSent } from '@shared/sheet/model';
import { SheetCardsBodySchema } from '@shared/sheet/cards';
import { modelOfView, takePage, type HeldPages, type SheetTooLarge, type SheetViewWhole } from '@shared/sheet/view';

const NONE_TOO_LARGE: SheetTooLarge = { questions: new Set(), outcomes: new Set() };

/** What the components are given of the part. */
export type SheetPartView = {
  /** null: no whole view yet, or no readable sheet for the session. */
  model: SheetModel | null;
  tooLarge: SheetTooLarge;
  /** The machine holds the session's record as unreadable (a newer sminos wrote it). */
  unreadable: boolean;
  /** The part's last word was that this Mac cannot judge the sheet now. */
  unavailable: boolean;
  /** The engine session a put names; null before a whole view. */
  session: string | null;
};

export class SheetPart {
  #held: HeldPages = null;
  #whole: SheetViewWhole | null = null;
  #unreadable = false;
  #unavailable = false;

  /**
   * One message of the part, as the cards client handed it (a snapshot whose body has a `sheet` field): whether what the
   * components are given changed (a whole view, or the state moved). A body that is not one is left.
   */
  take(message: unknown): boolean {
    const read = SheetCardsBodySchema.safeParse(message);
    if (!read.success) return false;
    const body = read.data;
    if (body.sheet.state === 'unavailable') {
      const was = this.#unavailable;
      this.#unavailable = true;
      return !was;
    }
    const taken = takePage(this.#held, body.sheet.page);
    this.#held = taken.held;
    if (taken.whole === null) return false;
    const same = this.#whole !== null && this.#whole.cut === taken.whole.cut && this.#unreadable === body.sheet.unreadable && !this.#unavailable;
    this.#whole = taken.whole;
    this.#unreadable = body.sheet.unreadable;
    this.#unavailable = false;
    return !same;
  }

  /** The subscription ended: nothing of the part is held. */
  end(): void {
    this.#held = null;
    this.#whole = null;
    this.#unreadable = false;
    this.#unavailable = false;
  }

  /** The whole view held now, or null. */
  get whole(): SheetViewWhole | null {
    return this.#whole;
  }

  /** The model of the whole view held now, with `known`, the verdicts this surface was told of its own keys. */
  view(known: readonly SheetSent[]): SheetPartView {
    const whole = this.#whole;
    const made = whole === null ? null : modelOfView(whole, { sent: [...known], closed: {} });
    return { model: made?.model ?? null, tooLarge: made?.tooLarge ?? NONE_TOO_LARGE, unreadable: this.#unreadable, unavailable: this.#unavailable, session: whole?.session ?? null };
  }
}
