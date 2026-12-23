// The message box told to the mods that hook `prompt.edit`, one round trip at a time (U4 of the mod client repair). As
// for a mod's own field (engine-surface/field-sync.ts), the protocol does not say which text an answer is for, so the
// next box waits for the last one's answer, and what is typed meanwhile goes as one edit. The person's keys wait for
// nothing: the box is read a frame after it changed and an answer is put in around what was typed since, or not at all.
// The first edit of an engine process goes behind the box as it stood before it, told as the app's (which runs no hook):
// its answer says whether any mod listens, and where none does nothing is read or sent until the engine redraws.
import type { TextRun } from '@shared/engine/surface';

export interface Box {
  text: string;
  cursor: number;
}
export interface Answer extends Box {
  runs: readonly TextRun[];
  superseded: boolean;
  unheard: boolean;
}
export interface PromptKey {
  key: string;
  ctrl?: true;
  shift?: true;
  meta?: true;
}
export interface Change {
  by: 'person' | 'app'; // `app`: a restored draft, a fill, the box emptied by a send
  key?: PromptKey; // the one key that made it
  undo?: boolean; // an undo or a redo, which a mod's rewrite would take back
}
export interface SyncPorts {
  /** The box as it stands; null while it cannot be told (`resume` says when it can). */
  read(): Box | null;
  /** Null: not told, or not answered. */
  send(box: Box, change: Change): Promise<Answer | null>;
  /** The box is as it was sent: from here on what the person does is noted, for `show`. */
  sent(): void;
  /** Shows an answer; `later`: an input method composes, so it is to be offered again. */
  show(answer: Answer, change: Change): 'shown' | 'later';
  /** Runs once, soon, never within the key that asked. */
  soon(run: () => void): void;
}

/** Past the host's own deadline for the ask (8 s), by which it settles: for a bridge that never does. Until then the engine may still be at it, and no second goes. It holds back later edits of the box, and no key. */
export const ANSWER_CEILING_MS = 12_000;
export const BOX_MAX = 1_000_000; // the wire's

const same = (a: Box | null, b: Box | null): boolean => a !== null && b !== null && a.text === b.text && a.cursor === b.cursor;

export class DraftSync {
  private heard: boolean | null = null; // null: this engine process has not said yet
  private pending: Change | null = null;
  private first: Box | null = null; // the box before the first edit
  private told: Box | null = null; // what the engine holds
  private trip = 0; // 0: none open
  private trips = 0;
  private held: (() => void) | null = null; // an answer that came while an input method was composing
  private queued = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private live = true;

  constructor(private readonly ports: SyncPorts) {}

  /** Whether changes are of any use now: with no mod listening, nothing need be read of them. */
  get listening(): boolean {
    return this.live && this.heard !== false;
  }

  /** The box or its caret changed; `before` reads the box as it was. */
  changed(change: Change, before: () => Box): void {
    if (!this.listening) return;
    if (this.heard === null && this.pending === null && this.trip === 0) {
      if (change.by === 'app') return; // nobody is known to listen to the app's own writes
      this.first = before();
    }
    const { pending } = this;
    this.pending = { by: change.by, ...(pending === null && change.key && { key: change.key }), ...(change.undo && { undo: true }) };
    this.later();
  }

  /** What held the box back is over. */
  resume(): void {
    const { held } = this;
    this.held = null;
    held?.();
    this.later();
  }

  /** The engine says its drawings may be stale: a mod may listen now. */
  listen(): void {
    if (!this.live || this.heard !== false) return;
    this.heard = true;
    this.told = null;
    this.pending = { by: 'app' };
    this.later();
  }

  /** Another engine process. */
  restart(): void {
    this.close();
    this.heard = null;
    this.pending = this.first = this.told = null;
  }

  stop(): void {
    this.live = false;
    this.close();
  }

  private close(): void {
    this.trip = 0;
    this.held = null;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private later(): void {
    if (this.queued || !this.listening || (this.pending === null && this.first === null)) return;
    this.queued = true;
    this.ports.soon(() => {
      this.queued = false;
      this.pump();
    });
  }

  private pump(): void {
    if (!this.listening || this.trip !== 0) return;
    if (this.first !== null) {
      const box = this.first;
      this.first = null;
      if (box.text.length <= BOX_MAX) return void this.open(box, { by: 'app' });
    }
    if (this.pending === null) return;
    const box = this.ports.read();
    if (box === null) return;
    const change = this.pending;
    this.pending = null;
    if (same(box, this.told) || box.text.length > BOX_MAX) return;
    void this.open(box, change);
  }

  private async open(box: Box, change: Change): Promise<void> {
    const trip = (this.trip = this.trips += 1);
    this.told = box;
    if (change.by === 'person') this.ports.sent();
    this.timer = setTimeout(() => this.settle(trip, change, null), ANSWER_CEILING_MS);
    this.settle(trip, change, await this.ports.send(box, change).catch(() => null));
  }

  private settle(trip: number, change: Change, answer: Answer | null): void {
    if (this.trip !== trip) return;
    if (answer !== null && !answer.superseded && change.by === 'person' && this.ports.show(answer, change) === 'later') {
      this.held = () => this.settle(trip, change, answer);
      return;
    }
    this.close();
    if (answer === null) this.told = null;
    else {
      this.heard = !answer.unheard;
      // with nothing typed since, the box is now what the engine offered, and is not sent back to it
      if (change.by === 'person' && !answer.superseded && this.pending === null && !change.undo) this.told = { text: answer.text, cursor: answer.cursor };
    }
    if (this.heard === false) this.pending = null;
    this.later();
  }
}
