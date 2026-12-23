// The session plane of one recorded session, served through DC5's DX3 double (the DC6 plan's Decision Log, "The
// double's fixture"): it answers each `subscribe` the browser sends for the session's main transcript with the snapshot
// at the playhead, plays the live script (chunks, `block-row`, rows, synthesized from the recording) to every open
// subscription as the suite advances it, and answers `rows` with older pages. The double answers `diff` itself (with
// `diff`, below), numbering it on the subscription, so every message here goes through the double's own numbering
// (`sendSub`). A subagent's subscription is answered with a snapshot that holds none of its rows, and nothing plays on
// it. The double itself is used as it stands: the player reads the frames it records (`hub.up`). It passes a `read` by,
// as a machine older than M0 does.
import type { SessionBodies, SessionMessage, SubagentMeta } from 'desk-hub/protocol';
import type { HubDouble } from '../test/double/hub-double';
import { readRecording, rowsBefore, scriptOf, snapshotAt, type LiveItem } from '../../../src/renderer/src/lane-a/test-support/session-stream';

type Open = { sub: string };

export type PlayerOptions = {
  project: string;
  machine: string;
  session: string;
  /** The newest rows a snapshot carries at most; older ones are paged in. */
  limit?: number;
};

export class DepthPlayer {
  readonly script: LiveItem[];
  /** How many items of the script have been played. */
  playhead = 0;
  /** Holds each `rows` answer until `releaseRows`, so a suite can look at the column while a page is on its way. */
  holdRows = false;
  /** Holds each new subscription's snapshot until `releaseSubscriptions`. */
  holdSubscriptions = false;
  private held: Array<() => void> = [];
  private readonly open: Open[] = [];
  private cursor = 0;
  private readonly timer: ReturnType<typeof setInterval>;
  private readonly subagents: SubagentMeta[];

  constructor(
    private readonly hub: HubDouble,
    private readonly options: PlayerOptions,
  ) {
    const recording = readRecording();
    this.subagents = recording.subagents.map(({ agentId, meta }) => ({ agentId, meta }));
    this.script = scriptOf(recording.session, null);
    this.timer = setInterval(() => this.poll(), 5);
  }

  stop(): void {
    clearInterval(this.timer);
  }

  /** What the double answers a `diff` request on this session with. */
  set diff(diff: SessionBodies['diff']) {
    this.hub.diffs.set(this.options.session, diff);
  }

  /** Plays the next `count` items to every open subscription. */
  advance(count = 1): void {
    const items = this.script.slice(this.playhead, this.playhead + count);
    this.playhead += items.length;
    for (const open of this.open) for (const item of items) this.send(open, item.kind, item.body);
  }

  /** Plays up to (not including) the first item `match` accepts at or after the playhead. */
  advanceTo(match: (item: LiveItem) => boolean): void {
    const at = this.script.findIndex((item, i) => i >= this.playhead && match(item));
    this.advance((at < 0 ? this.script.length : at) - this.playhead);
  }

  /** Moves the playhead without sending: what a hub restart lost in flight. */
  skip(count: number): void {
    this.playhead = Math.min(this.script.length, this.playhead + count);
  }

  subscriptions(): number {
    return this.open.length;
  }

  private poll(): void {
    while (this.cursor < this.hub.up.length) {
      const { project, frame } = this.hub.up[this.cursor++];
      if (project !== this.options.project) continue;
      if (frame.t === 'subscribe' && frame.session === this.options.session && frame.agentId === null) this.subscribed(frame.sub);
      else if (frame.t === 'subscribe' && frame.session === this.options.session && frame.agentId !== null) this.agentSubscribed(frame.sub, frame.agentId);
      else if (frame.t === 'unsubscribe') this.closeSub(frame.sub);
      else if (frame.t === 'rows') this.rows(frame.sub, frame.before, frame.limit);
    }
  }

  /** Releases the subscriptions held so far (`holdSubscriptions`), each answered with its snapshot now. */
  releaseSubscriptions(): number {
    const held = this.heldSubs.splice(0);
    for (const sub of held) this.answer(sub);
    return held.length;
  }

  private heldSubs: string[] = [];

  private subscribed(sub: string): void {
    if (this.holdSubscriptions) this.heldSubs.push(sub);
    else this.answer(sub);
  }

  private answer(sub: string): void {
    const open: Open = { sub };
    this.open.push(open);
    this.send(open, 'snapshot', { ...snapshotAt(this.script, this.playhead, { subagents: this.subagents, limit: this.options.limit }), usage: null });
  }

  /** A recorded subagent's transcript, opened: a snapshot before its first row, with no tree of its own. */
  private agentSubscribed(sub: string, agentId: string): void {
    if (this.subagents.some((s) => s.agentId === agentId)) this.send({ sub }, 'snapshot', snapshotAt([], 0, { subagents: [] }));
  }

  private closeSub(sub: string): void {
    const at = this.open.findIndex((open) => open.sub === sub);
    if (at >= 0) this.open.splice(at, 1);
  }

  /** Answers the `rows` requests held so far; how many there were. */
  releaseRows(): number {
    const held = this.held.splice(0);
    for (const answer of held) answer();
    return held.length;
  }

  private rows(sub: string, before: string, limit: number): void {
    const answer = () => {
      const open = this.open.find((o) => o.sub === sub);
      if (open) this.send(open, 'rows', rowsBefore(this.script, this.playhead, before, limit));
    };
    if (this.holdRows) this.held.push(answer);
    else answer();
  }

  /** A message on a subscription, numbered by the double (which answers `diff` on it too); none once the sub is gone. */
  private send(open: Open, kind: SessionMessage['kind'], body: unknown): void {
    const { project } = this.options;
    if (!this.hub.subscriptions(project).some((s) => s.sub === open.sub)) return;
    try {
      this.hub.sendSub(project, open.sub, kind as never, body as never);
    } catch {
      // the double forgot the sub (it ended): nothing to number it under
    }
  }
}
