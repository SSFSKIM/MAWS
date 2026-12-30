// RW10 G13 (docs/doperpowers/specs/2026-12-30-rw10-g13-first-answer-design.md, "What takes something back"): what stood
// before a rewind, a retraction or a supersession can stand again after it, and in a launch held from a place on only its
// host knows what that is. So such an event asks for a first answer anew, wherever a launch is held so: here in a window
// (lane-b/open-launch.ts) and in main's copy of another machine's (src/main/lane-b/remote-session.ts).
import { beforePlace } from './event-id';
import type { SessionEvent } from './events';

export interface Place {
  seq: number;
  idx: number;
  launchId?: string;
}

/** The messages of a launch that are held with all that stands beside them: those past its `from`. */
export class HeldMessages {
  readonly #ids = new Set<string>();

  constructor(readonly from: Place, events: Iterable<SessionEvent>) {
    this.push(events);
  }

  push(events: Iterable<SessionEvent>): void {
    for (const event of events) if ('messageUuid' in event && typeof event.messageUuid === 'string' && !beforePlace(event, this.from)) this.#ids.add(event.messageUuid);
  }

  /** Whether what `event` leaves standing is the host's to say. */
  asks(event: SessionEvent): boolean {
    if (event.kind === 'boundary.rewind') return true;
    if (event.kind === 'boundary.retraction') return event.retractedMessageUuids.length > 0;
    return event.kind === 'assistant.block.complete' && event.supersedes.some((id) => !this.#ids.has(id));
  }
}
