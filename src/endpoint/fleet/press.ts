// The `channel` kind's presses (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md, F9, F10 and M3;
// Interfaces, "A press of kind `channel`, and what the door's run becomes"): one press, one line, which is the line of
// sminos's channel door exactly, and the door's verdict as its receipt.
//
// `admit` reads the press, the pinned set's guards (@shared/fleet/acts) and the door's version, and nothing else, in
// this order: the press's shape, else `malformed`; the door's set: none is `old-door` (`no-door`), a set below 3 for an
// act on a thread or a set that does not list the act is `old-door` (`set-3`), a set that cannot be read is a wait; then
// the target, an act on a thread aimed at the thread and the session its line names (a create at the machine too), a pin
// and an unpin at the machine. Whether the member may is press-check.ts' alone (channel-standing.ts).
//
// The door is run once for a line; running it is the lookup (FV3's K7), so the kind gives no `known` and no `stage`. The
// line written is the press's line serialised again, so `v` reads `1` whatever the signer wrote. The run is bound to
// the door the admission proved: the road calls the door in the step whose `stands()` held, so the token last read is
// that admission's, and it goes with the line; the source runs nothing where the installed sminos is another by then
// (an older door rolled back in, which would take the line unbound), and the press waits and is admitted again. A verdict is a receipt
// only where the run exited 0 and printed one line that is a verdict of the set under the line's key; its `words` are
// about the thread the member was just judged an owner of, and the set names nothing of another session in them, so it
// is returned as printed. After an act applied or a request written, the reader is told (`acted`), so both kinds read
// again from a listing begun after it. Nothing logs a line, a verdict or a word: a press's key and an exit code.
import type { Press } from 'org-protocol';
import { isActLine, isActVerdict, onThread, THREAD_ACT_FLOOR, type ActLine, type ActVerdict } from '@shared/fleet/acts';
import type { FleetActRun, FleetDoorSet } from '@shared/fleet/source';
import type { DoorAnswer, DoorContext, KindAdmit } from '../store/kind';

/** What the `channel` kind presses through: the door's set, one line to the door, what an act moved, and the log. */
export type ChannelDoor = {
  doorSet(): Promise<FleetDoorSet>;
  act(line: string, token: string, stands: () => boolean): Promise<FleetActRun>;
  acted(channel?: string): void;
  log(line: string): void;
};

const MALFORMED: KindAdmit = { ok: false, refusal: 'malformed' };
const OLD_DOOR: KindAdmit = { ok: false, refusal: 'old-door', detail: `set-${THREAD_ACT_FLOOR}` };
const NO_DOOR: KindAdmit = { ok: false, refusal: 'old-door', detail: 'no-door' };
const wait = (why: string): DoorAnswer => ({ is: 'wait', why });
/** How many presses' log lines are remembered, so a press is told of once without the set growing for ever. */
const LOGGED_MAX = 1_000;

/** The press's one line, where the press is in F10's shape: no record, no bound, no file, exactly one line of the set. */
function lineOf(press: Press): ActLine | null {
  if (press.record !== null || press.bound !== null || press.bytes.length > 0 || press.lines.length !== 1) return null;
  const line = press.lines[0];
  return isActLine(line) ? line : null;
}

/** The verdict a run printed for `key`: one line, a verdict of the set, under the line's key; else null. */
function verdictOf(stdout: string, key: string): ActVerdict | null {
  const text = stdout.endsWith('\n') ? stdout.slice(0, -1) : stdout;
  if (text === '' || text.includes('\n')) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  return isActVerdict(parsed) && parsed.key === key ? parsed : null;
}

/** The `channel` kind's `admit` and its door, over `door`. */
export function channelPresses(door: ChannelDoor): { admit(press: Press): Promise<KindAdmit>; run(press: Press, ctx: DoorContext): Promise<DoorAnswer> } {
  /** The token of the door last read: an admission stands while it is the one that admission read. */
  let seen: string | null = null;
  const logged = new Set<string>();
  const once = (key: string, line: string) => {
    if (logged.has(key)) return;
    if (logged.size >= LOGGED_MAX) logged.clear();
    logged.add(key);
    door.log(line);
  };

  return {
    async admit(press) {
      const line = lineOf(press);
      if (line === null) return MALFORMED;
      const set: FleetDoorSet = await door.doorSet().catch((): FleetDoorSet => ({ is: 'unknown' }));
      if (set.is === 'unknown') {
        seen = null; // a door that cannot be read now is not the one an earlier admission read
        return { ok: false, wait: 'door-unknown' };
      }
      seen = set.token;
      if (set.is === 'none') return NO_DOOR;
      if (!set.acts.includes(line.act) || (onThread(line) && set.set < THREAD_ACT_FLOOR)) return OLD_DOOR;
      const token = set.token;
      const target = onThread(line) ? { of: 'channel' as const, thread: line.thread, session: line.session, ...(line.act === 'create' ? { machine: true as const } : {}) } : { of: 'machine' as const };
      return { ok: true, target, stands: () => seen === token };
    },

    async run(press, ctx) {
      const token = seen; // read before anything awaits: the token the step's `stands()` held to
      const line = lineOf(press);
      if (line === null) return { is: 'refusal', refusal: 'malformed' }; // admitted presses only reach here
      if (token === null) return wait('door-unknown');
      const ran = await door.act(JSON.stringify(line), token, () => ctx.holds()); // the engine's judgment at the launch (MAWS #1074)
      if (!ran.started) return wait('not-started');
      if (ran.timedOut) return wait('timed-out');
      if (ran.code === 2) return { is: 'refusal', refusal: 'malformed' }; // the door took it for no line: nothing applied
      if (ran.code === 3) {
        once(`${press.key}:3`, `endpoint: the store's channel door refused to run for press ${press.key} (exit 3: the run kept a session's variable); it waits`);
        return wait('exit-3');
      }
      if (ran.code !== 0) return wait(`exit-${ran.code ?? 'none'}`); // 75, 1, a run killed: the key is as it was
      const verdict = verdictOf(ran.stdout, line.key);
      if (verdict === null) {
        once(`${press.key}:0`, `endpoint: the store's channel door printed no verdict of press ${press.key}'s line (exit 0); it waits`);
        return wait('no-verdict');
      }
      if (verdict.verdict === 'applied' || verdict.verdict === 'pending') door.acted(verdict.channel);
      return { is: 'receipt', receipt: verdict };
    },
  };
}
