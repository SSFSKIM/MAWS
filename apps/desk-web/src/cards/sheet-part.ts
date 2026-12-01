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
import type { MachineChannel } from './client';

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

/** What the part holds now, replaced whole at each change (so a render keyed by it sees the change). */
export type SheetPartState = { whole: SheetViewWhole | null; unreadable: boolean; unavailable: boolean };

const NOTHING: SheetPartState = { whole: null, unreadable: false, unavailable: false };

/** The model of `state`'s whole view, with `known`, the verdicts this surface was told of its own keys. */
export function viewOf(state: SheetPartState, known: readonly SheetSent[]): SheetPartView {
  const { whole } = state;
  const made = whole === null ? null : modelOfView(whole, { sent: [...known], closed: {} });
  return { model: made?.model ?? null, tooLarge: made?.tooLarge ?? NONE_TOO_LARGE, unreadable: state.unreadable, unavailable: state.unavailable, session: whole?.session ?? null };
}

export class SheetPart {
  #held: HeldPages = null;
  #state: SheetPartState = NOTHING;
  #channel: MachineChannel | null = null;

  /**
   * One message of the part, as the cards client handed it (a snapshot whose body has a `sheet` field): whether what the
   * components are given changed (a whole view, or the state moved). A body that is not one is left.
   */
  take(message: unknown): boolean {
    const read = SheetCardsBodySchema.safeParse(message);
    if (!read.success) return false;
    const body = read.data;
    const was = this.#state;
    if (body.sheet.state === 'unavailable') {
      if (was.unavailable) return false;
      this.#state = { ...was, unavailable: true };
      return true;
    }
    const taken = takePage(this.#held, body.sheet.page);
    this.#held = taken.held;
    if (taken.whole === null) return false;
    const same = was.whole !== null && was.whole.cut === taken.whole.cut && was.unreadable === body.sheet.unreadable && !was.unavailable;
    if (same) return false;
    this.#state = { whole: taken.whole, unreadable: body.sheet.unreadable, unavailable: false };
    return true;
  }

  /** The subscription ended: nothing of the part is held. */
  end(): void {
    this.#held = null;
    this.#state = NOTHING;
  }

  /** The channel the subscription's messages come over now (null while there is none): a put and a body go on it. */
  get channel(): MachineChannel | null {
    return this.#channel;
  }

  /** The subscription's channel changed (null: it has none now). */
  over(channel: MachineChannel | null): void {
    this.#channel = channel;
  }

  get state(): SheetPartState {
    return this.#state;
  }

  /** The whole view held now, or null. */
  get whole(): SheetViewWhole | null {
    return this.#state.whole;
  }

  /** The model of the whole view held now, with `known` (`viewOf`). */
  view(known: readonly SheetSent[]): SheetPartView {
    return viewOf(this.#state, known);
  }
}
