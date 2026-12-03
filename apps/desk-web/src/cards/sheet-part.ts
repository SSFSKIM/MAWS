// The sheet part of a session's `cards` subscription as the page holds it (the question sheet's C6.3,
// docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q4, §Q6; the composite's §4 and §6): the endpoint sends
// the phone's cut of the session's view, one snapshot a page, and says `unavailable` when this Mac cannot judge it now.
// Pages are held through `takePage`, so a part of a cut is never handed to the components as the whole: until every page
// of one cut is held, the model shown stays the one before (the components keep its drafts). An `unavailable` state
// keeps that model too, and says so; a subscription that ends drops the model, and the memory stays in storage. A whole
// view of the same cut is a change where its door moved (the cut names the items alone).
//
// The model is `modelOfView` of the whole with what this surface was told of its own acts (`known`, the stored verdicts:
// the phone has no lookup), and `session` is the engine session id a put names. C8 (the branch review): its `closed`
// holds the questions page 0 says the fallback withdrew, so a sheet that fell back says so with nothing remembered here.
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

/**
 * What the part holds now, replaced whole at each change (so a render keyed by it sees the change). `since`: when the
 * subscription that sent `whole` was asked for (every view of it was cut after); `before`: the keys an earlier view of
 * that subscription held queued (each view of it was cut after those). Together they are what tells a view cut after a
 * line was appended from one that may have been cut before it (sheet-memory.ts, `settleByView`). `fresh` (the branch
 * review): the machine verified the record by the read that cut `whole`; one drawn from the model it last verified,
 * while the record was being written, may predate a line queued since, and settles nothing.
 */
export type SheetPartState = { whole: SheetViewWhole | null; unreadable: boolean; unavailable: boolean; since: number; before: ReadonlySet<string>; fresh: boolean };

const NOTHING: SheetPartState = { whole: null, unreadable: false, unavailable: false, since: 0, before: new Set(), fresh: false };

/** The keys a whole view holds queued. */
const queuedOf = (whole: SheetViewWhole): string[] => whole.items.flatMap((item) => (item.part === 'sent' && item.sent.state === 'queued' ? [item.sent.key] : []));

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
  /** When the subscription the pages come on now was asked for, and the keys its views held queued so far. */
  #since = 0;
  #shown = new Set<string>();
  #refresh: (() => void) | null = null;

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
    const whole = taken.whole;
    if (whole === null) return false;
    const before = new Set(this.#shown);
    for (const key of queuedOf(whole)) this.#shown.add(key);
    // The cut names the items alone: a door that moved (a Mac that can take answers again) is a change too
    const same =
      was.whole !== null &&
      was.since === this.#since &&
      was.whole.cut === whole.cut &&
      JSON.stringify(was.whole.door) === JSON.stringify(whole.door) &&
      JSON.stringify(was.whole.withdrawn ?? []) === JSON.stringify(whole.withdrawn ?? []) && // C8: page 0's withdrawn questions
      was.unreadable === body.sheet.unreadable &&
      was.fresh === body.sheet.fresh &&
      !was.unavailable;
    if (same) return false;
    this.#state = { whole, unreadable: body.sheet.unreadable, unavailable: false, since: this.#since, before, fresh: body.sheet.fresh };
    return true;
  }

  /** The subscription ended: nothing of the part is held. */
  end(): void {
    this.#held = null;
    this.#shown = new Set();
    this.#state = NOTHING;
  }

  /** The channel the subscription's messages come over now (null while there is none): a put and a body go on it. */
  get channel(): MachineChannel | null {
    return this.#channel;
  }

  /**
   * A subscription is asked for on `channel` (null: there is none now). Pages of the one before are not joined to its
   * pages; the whole view held stays shown until the new one sends a whole view.
   */
  over(channel: MachineChannel | null, now = Date.now()): void {
    this.#channel = channel;
    if (channel === null) return;
    this.#held = null;
    this.#since = now;
    this.#shown = new Set();
  }

  /** How the page asks the session's cards again on a new subscription (`followCards`' `refresh`); null while none. */
  follows(refresh: (() => void) | null): void {
    this.#refresh = refresh;
  }

  /** Asks for the session's cards on a new subscription, whose views are cut from now. */
  refresh(): void {
    this.#refresh?.();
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
