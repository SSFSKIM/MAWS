// A text field a mod draws, kept in step with the mod without losing a letter (docs/doperpowers/specs/
// 2026-12-22-mod-client-repair-design.md, U1). The protocol never says which text a drawing answers, so one round trip is
// open at a time: the text is sent, answered, and the place is drawn again after that answer (a probe that forces a fresh
// evaluation, registry.ts); the value drawn then is the mod's answer to the text sent. What the person did meanwhile is
// kept as steps and carried over onto it. No React here: ./field.ts binds it.
//
// The text shown is always `base` (what the mod is known to hold) with `steps` (the person's edits since) applied.
import { SURFACE_VALUE_MAX } from '@shared/engine/surface';
import { tick } from './order';

/** One edit: what stood at `start` to `end` became `text`, positions in the text as it stood before the edit. */
export interface Edit {
  start: number;
  end: number;
  text: string;
}
// Enter is a step too, and a Button pressed: what comes after it belongs to the next change, never to that act.
type Step = Edit | 'enter' | Act;
interface Act {
  go: () => void; // the text typed before it is on its way
}
const isEdit = (step: Step): step is Edit => step !== 'enter' && !('go' in step);

export interface Selected {
  start: number;
  end: number;
}

export interface FieldPorts {
  /** Sends the text; true once a hook of the mod's has answered it, false when none ran or it was not sent. */
  send(kind: 'change' | 'submit', text: string): Promise<boolean>;
  /** The value a drawing evaluated after this call holds; undefined when it holds none. */
  probe(): Promise<string | undefined>;
  /** Whether the session rests, so that a send waits for its engine to wake. */
  resting(): boolean;
  /** What is selected, a caret being nothing between two places; null while the field has no keyboard. */
  caret(): Selected | null;
}

export interface FieldShown {
  text: string;
  refused: boolean; // past the wire's length: nothing is sent until an edit fits
  caret: Selected | null; // what to select after a drawing replaced the text; a new object each time
}

/** How long Enter, or a Button pressed, waits for the open round trip before it submits the text as shown. */
export const ENTER_CEILING_MS = 1000;

const applied = (base: string, steps: readonly Step[]): string => {
  let text = base;
  for (const step of steps) if (isEdit(step)) text = text.slice(0, step.start) + step.text + text.slice(step.end);
  return text;
};

/** The edit between two texts: from the real selection before it and the caret after it, else from the texts alone. */
export function editOf(before: string, after: string, selection: Selected | null, caret: number | null): Edit {
  if (selection !== null && caret !== null) {
    const start = Math.min(selection.start, caret);
    const end = before.length - (after.length - caret);
    if (end >= start && before.slice(0, start) + after.slice(start, caret) + before.slice(end) === after) return { start, end, text: after.slice(start, caret) };
  }
  const shorter = Math.min(before.length, after.length);
  let head = 0;
  while (head < shorter && before[head] === after[head]) head += 1;
  let tail = 0;
  while (tail < shorter - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1;
  return { start: head, end: before.length - tail, text: after.slice(head, after.length - tail) };
}

// The steps and the caret as they stand on `base`, moved onto `drawn`: the same place when the lengths match, the end
// when it was the end, else as far from the end; an edit that continues the one before it stays with it.
function carried(base: string, drawn: string, steps: readonly Step[], caret: Selected | null): { steps: Step[]; caret: Selected | null } {
  let from = base.length;
  let to = drawn.length;
  let last: { start: number; from: number; to: number } | null = null;
  const place = (at: number): number => {
    if (last !== null && at === last.from) return last.to;
    if (at >= from) return to;
    if (from === to || at === 0) return at;
    return Math.max(0, to - (from - at));
  };
  const moved = steps.map((step): Step => {
    if (!isEdit(step)) return step;
    const end = place(step.end);
    const start = last !== null && step.end === last.from && step.start >= last.start ? Math.max(0, end - (step.end - step.start)) : Math.min(end, place(step.start));
    from += step.text.length - (step.end - step.start);
    to += step.text.length - (end - start);
    last = { start: step.start, from: step.start + step.text.length, to: start + step.text.length };
    return { start, end, text: step.text };
  });
  return { steps: moved, caret: caret && { start: place(caret.start), end: place(caret.end) } };
}

interface Trip {
  kind: 'change' | 'submit';
  text: string;
  news: boolean; // no change has carried this text yet
  resting: boolean; // the session rested when it was sent
}

export class FieldSync {
  private base: string;
  private steps: Step[] = [];
  private refused: boolean;
  private drawn: string | undefined; // the value of the last drawing that counted
  private follows = false; // the value drawn has followed a change, echoed or rewritten: every fresh answer is then the mod's word
  private answered = false; // the last round trip brought a value: the mod has seen the text shown
  private trip: Trip | null = null;
  private closedAt = 0;
  private composing = false;
  private held: (() => void) | null = null; // a round trip that closed while an input method was composing
  private latest: { value: string | undefined; asked: number } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private overdue = false;
  private ports: FieldPorts | null = null;
  private shown: FieldShown;
  private readonly listeners = new Set<() => void>();

  constructor(value: string | undefined) {
    this.drawn = value;
    this.refused = (value?.length ?? 0) > SURFACE_VALUE_MAX;
    this.base = this.refused ? '' : (value ?? '');
    this.shown = { text: this.base, refused: this.refused, caret: null };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  snapshot = (): FieldShown => this.shown;

  /** Binds the field to its place. The release sends what was typed and not yet sent. */
  connect(ports: FieldPorts): () => void {
    this.ports = ports;
    this.advance();
    return () => this.release();
  }

  /** The person changed the text to `next`, from the selection before the change and with the caret now standing there. */
  edit(next: string, selection: Selected | null = null, caret: number | null = null): void {
    const before = this.shown.text;
    if (next.length > SURFACE_VALUE_MAX) {
      this.refused = true;
      this.show();
      return;
    }
    this.refused = false;
    if (next !== before) this.steps.push(editOf(before, next, selection, caret));
    this.show();
    this.advance();
  }

  /** An input method starts or ends composing: meanwhile nothing is sent and nothing replaces the text. */
  compose(on: boolean): void {
    this.composing = on;
    if (on) return;
    const held = this.held;
    this.held = null;
    held?.();
    if (this.overdue) this.force();
    this.advance();
    this.take();
  }

  enter(): void {
    if (this.refused || this.composing) return;
    if (this.steps.at(-1) === 'enter' || (this.steps.length === 0 && this.trip?.kind === 'submit')) return; // a second tap on the same text
    this.steps.push('enter');
    this.advance();
    this.arm();
  }

  /** Runs `go` once what was typed so far is on its way, so that a Save saves it; false when it is already. */
  after(go: () => void): boolean {
    const unheard = this.trip?.kind === 'submit' && this.trip.news && !this.trip.resting; // the mod may take no submit
    if ((this.steps.length === 0 && !unheard) || this.refused || this.ports === null) return false;
    this.steps.push({ go });
    this.advance();
    this.arm();
    return true;
  }

  /** Sends what was typed now, over a round trip still open: another field of the place is being submitted. */
  hurry(): void {
    if (this.steps.length === 0 || this.composing || this.refused) return;
    this.trip = null;
    this.advance();
  }

  /** A drawing of the place holds `value`; `asked` is when its ask was sent (order.ts). */
  draw(value: string | undefined, asked: number = Number.POSITIVE_INFINITY): void {
    this.latest = { value, asked };
    this.take();
  }

  // An ordinary drawing: it counts only when nothing of the person's is on its way and it was asked after that settled.
  private take(): void {
    if (this.latest === null || this.latest.value === undefined || this.latest.asked <= this.closedAt) return;
    if (this.trip !== null || this.composing || this.steps.length > 0) return;
    const { value } = this.latest;
    const unchanged = value === this.drawn && !(this.follows && this.answered);
    this.drawn = value;
    if (!unchanged && value !== this.base) this.replace(value);
  }

  private replace(value: string): void {
    const long = value.length > SURFACE_VALUE_MAX;
    const { steps, caret } = carried(this.base, value, this.steps, this.ports?.caret() ?? null);
    this.base = long ? '' : value;
    if (long) this.drop();
    else this.steps = steps;
    this.refused = long;
    this.show(long ? null : caret);
  }

  // Sends the next text there is, one round trip at a time. While the session rests nothing runs that could be overtaken:
  // each text goes at once and takes the place of the last, so that waking finds all that was typed (wake.ts).
  private advance(): void {
    if (this.composing || this.ports === null || (this.trip !== null && !this.waits())) return;
    const next = this.next();
    if (next !== null) void this.open(this.ports, next);
  }

  // The acts with nothing typed before them any more.
  private goAhead(): void {
    for (let step = this.steps[0]; step !== undefined && step !== 'enter' && !isEdit(step); step = this.steps[0]) {
      this.steps.shift();
      step.go();
    }
  }

  // Gives up what was typed and not sent; a Button pressed after it is still pressed.
  private drop(): void {
    this.steps = this.steps.filter((step) => step !== 'enter' && !isEdit(step));
    this.goAhead();
    this.disarm();
  }

  private waits(): boolean {
    return this.trip?.resting === true && this.ports?.resting() === true;
  }

  // Takes the next text to send off the steps; the mod is then taken to hold it.
  private next(): Pick<Trip, 'kind' | 'text' | 'news'> | null {
    // acts with nothing typed before them have nothing to wait for
    this.goAhead();
    const at = this.steps.findIndex((step) => !isEdit(step));
    const text = applied(this.base, at < 0 ? this.steps : this.steps.slice(0, at));
    if (text.length > SURFACE_VALUE_MAX) { // a rewrite made what was typed too long
      const acts = this.steps.filter((step): step is Act => step !== 'enter' && !isEdit(step));
      this.steps = this.steps.filter(isEdit);
      this.refused = true;
      this.disarm();
      this.show();
      for (const { go } of acts) go(); // a Button pressed after it is still pressed
      return null;
    }
    const kind = this.steps[at] === 'enter' ? 'submit' : 'change';
    this.steps = at < 0 ? [] : this.steps.slice(kind === 'submit' ? at + 1 : at);
    const news = text !== this.base;
    if (kind === 'change' && !news) return this.steps.length > 0 ? this.next() : null;
    this.base = text;
    return { kind, text, news };
  }

  private async open(ports: FieldPorts, next: Pick<Trip, 'kind' | 'text' | 'news'>): Promise<void> {
    const trip: Trip = { ...next, resting: ports.resting() };
    this.trip = trip;
    const sent = ports.send(trip.kind, trip.text).catch(() => false);
    // the engine runs a mod's handlers in the order they came, so an act right behind the text it needs may go now; but
    // a submit may find no handler, and the letters it carried then go after it
    const carries = trip.kind === 'submit' && trip.news && !trip.resting;
    if (!carries) this.goAhead();
    if (this.timer !== null && this.steps.every(isEdit)) this.disarm();
    const answered = await sent;
    if (carries && !answered && this.ports === null) return void ports.send('change', trip.text).catch(() => false);
    if (carries && answered && this.trip === trip) this.goAhead();
    const value = answered ? await ports.probe().catch(() => undefined) : undefined;
    // text typed while the session rested, that its woken engine was not given: the mod no longer draws what it stood on
    this.close(trip, value, answered, !answered && trip.resting && !ports.resting());
  }

  private close(trip: Trip, value: string | undefined, answered: boolean, dropped: boolean): void {
    if (this.trip !== trip) return;
    if (this.composing) {
      this.held = () => this.close(trip, value, answered, dropped);
      return;
    }
    this.trip = null;
    if (!answered && !dropped && !trip.resting && trip.kind === 'submit' && trip.news && this.ports !== null) {
      // the mod takes no submit, and the letters that went with it are still its to hear of
      void this.open(this.ports, { ...trip, kind: 'change' });
      return;
    }
    this.closedAt = tick();
    this.answered = value !== undefined;
    if (dropped) {
      this.drop();
      this.drawn = this.latest?.value ?? this.drawn;
      this.replace(this.drawn ?? '');
      return;
    }
    if (value !== undefined) {
      const news = value !== this.drawn;
      if (trip.kind === 'change' && news) this.follows = true;
      this.drawn = value;
      if (value !== this.base && (news || this.follows)) this.replace(value);
    }
    this.advance();
  }

  // Enter waited long enough: the text up to it is submitted as shown, and the stuck round trip's answer no longer counts.
  private force(): void {
    this.disarm();
    if (this.steps.every(isEdit)) return;
    if (this.composing) {
      this.overdue = true;
      return;
    }
    this.trip = null;
    this.advance();
    this.arm(); // for the next one behind it
  }

  private arm(): void {
    if (!this.steps.every(isEdit)) this.timer ??= setTimeout(() => this.force(), ENTER_CEILING_MS);
  }

  private disarm(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.overdue = false;
  }

  private release(): void {
    const ports = this.ports;
    this.ports = null;
    this.trip = null;
    this.held = null;
    this.disarm();
    while (ports !== null && this.steps.length > 0) {
      const next = this.next();
      if (next === null) break;
      const sent = ports.send(next.kind, next.text).catch(() => false);
      if (next.kind === 'submit' && next.news) void sent.then((ran) => ran || ports.resting() || ports.send('change', next.text).catch(() => false));
    }
  }

  private show(caret: FieldShown['caret'] = null): void {
    this.shown = { text: applied(this.base, this.steps), refused: this.refused, caret };
    for (const listener of this.listeners) listener();
  }
}
