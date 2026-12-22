// What MAWS knows about the Claude Code versions it runs (charter D-1 as amended 2026-10-01, W13; waves plan §2 J1),
// keyed by `claude_code_version`: the version MAWS was verified against (P2-F's live re-runs; the replay fixtures and
// conformance tests were recorded on it or an older release, test/support/engine-pin), a comparison, and the one notice a
// session gets when an engine newer than that sends something MAWS did not understand; and the first release MAWS's
// built-in mod runs on, with the one notice a session gets on an older one, which is the question sheet's floor too (a
// sheet launch below it is made without the sheet and says so). Information only: the product runs whatever Claude Code
// the user has installed and never refuses a version.
import { ENGINE_COMPAT_NOTICE_KEY, ENGINE_MOD_FLOOR_NOTICE_KEY, ENGINE_SHEET_FLOOR_NOTICE_KEY } from '@shared/engine/compat-notice';
import type { SessionEvent } from '@shared/graph/events';
import { isTellPlugin } from '@shared/maws/tell';

export { ENGINE_COMPAT_NOTICE_KEY, ENGINE_MOD_FLOOR_NOTICE_KEY, ENGINE_SHEET_FLOOR_NOTICE_KEY };

// P5-E337 (2026-12-06) moves it to 2.1.337, the latest release, from P5-E312's 2.1.312 (2026-10-29), on which MAWS's own
// built-in mod no longer loads (maws-tell's `tool.offer` arrived in 2.1.328). The frames 2.1.337 sends in normal use that
// MAWS had no mapping for are typed and mapped, and MAWS's own spawn journals and the repository's fixtures recorded on
// 2.1.316 to 2.1.337 replay through the normaliser with no unknown frame (spikes/protocol-probe/findings-p5-e337-engine.txt);
// it lands with E312's probe sweep on 2.1.337 and the core live paths re-run on the mini as LIVE_E2E groups
// (docs/doperpowers/evidence/p5-e337/). The older fixtures (2.1.283 to 2.1.299) still replay clean; their pin
// (test/support/engine-pin) stays where it is.
export const TESTED_ENGINE_VERSION = '2.1.337';

// The first release that runs MAWS's built-in mod, maws-tell (the direct tell to a session's agent; mods/maws-tell): it
// hooks `tool.offer`, which arrived in 2.1.328, and an older engine refuses the whole mod at registration. That refusal is
// only in the engine's debug log; on the wire init still lists the plugin and its server never connects, so the direct
// tell is simply absent (board ticket 1115, step 7; spikes/protocol-probe/findings-p5-e337-engine.txt, "The mod floor" and
// the probe's floor arm, recorded as fixtures/pass3/p5-e337-floor{,-2-1-327}.jsonl). Below it a session says so once.
// Board ticket 1114: the question sheet's floor too. sminos's mod, on which the sheet runs, needs 2.1.326 (its
// `$.session.info` and `$.process.hookEnv`), and 2.1.328 has every event and `$` member it uses
// (findings-p5-e337-engine.txt, "The question sheet's floor"); one floor for the mods MAWS runs on holds 2.1.326 and
// 2.1.327 below it by choice.
export const MOD_FLOOR_ENGINE_VERSION = '2.1.328';

// The numeric parts of a version (`2.1.287`, `2.1.290-dev`); null when it does not start with one.
function partsOf(version: string): number[] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  return match ? match.slice(1).map(Number) : null;
}

// Negative, zero or positive as `a` is older than, the same release as, or newer than `b`; null when either is not a
// version. A suffix after the three numbers is not ordered (2.1.290-dev reads as 2.1.290).
export function compareVersions(a: string, b: string): number | null {
  const x = partsOf(a);
  const y = partsOf(b);
  if (x === null || y === null) return null;
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return 0;
}

export const newerThanTested = (version: string | null): boolean => version !== null && (compareVersions(version, TESTED_ENGINE_VERSION) ?? 0) > 0;

export const engineCompatNotice = (version: string): string =>
  `Claude Code ${version} is newer than the version MAWS was verified against (${TESTED_ENGINE_VERSION}); some events were not understood`;

export const belowModFloor = (version: string | null): boolean => version !== null && (compareVersions(version, MOD_FLOOR_ENGINE_VERSION) ?? 0) < 0;

// In the words the session's controls use for the direct tell ("Message a subagent"; without it a subagent is messaged
// through its parent)
export const modFloorNotice = (version: string): string =>
  `Messaging a subagent directly needs Claude Code ${MOD_FLOOR_ENGINE_VERSION} or later (this session runs ${version}); update Claude Code to turn it on`;

// Board ticket 1114: a sheet launch on an engine below the floor, made without the sheet (launch.ts, sheetBelowFloor),
// in the words of the session's Sheet; the session's questions then come as the engine's own, in the conversation
export const sheetFloorNotice = (version: string): string =>
  `The question sheet needs Claude Code ${MOD_FLOOR_ENGINE_VERSION} or later (this session runs ${version}), so this session asks its questions in the conversation; update Claude Code to use the sheet`;

// What the engine sent that MAWS could not read: a frame of a type or subtype it does not map, or a known frame that
// failed its schema.
const notUnderstood = (event: SessionEvent): boolean => event.kind === 'frame.unknown' || (event.kind === 'error.raised' && event.code === 'invalid_frame');

// One per session process: the first batch of events normalised from the engine's own output that holds something not
// understood, while the session runs a version newer than tested, answers the notice's text; every later call answers
// null. On the tested version (or an older one) nothing is answered, and a later unknown frame still may raise it if the
// version read then is newer.
export class EngineCompatWatch {
  private raised = false;

  observe(events: readonly SessionEvent[], version: string | null): string | null {
    if (this.raised || !newerThanTested(version) || !events.some(notUnderstood)) return null;
    this.raised = true;
    return engineCompatNotice(version!);
  }

  // An adoption's fold: the process's notice its journal already holds (the old manager's) is not raised again
  restore(events: readonly SessionEvent[]): void {
    if (events.some((e) => e.kind === 'notice.posted' && e.key === ENGINE_COMPAT_NOTICE_KEY)) this.raised = true;
  }
}

// One per session process: the first init that lists the built-in mod while its `claude_code_version` is below the floor
// answers the notice's text; every later call answers null. An init that lists no built-in mod (a build that ships none)
// raises nothing, nor does a version that does not parse. Nothing is refused: the session runs without the direct tell.
export class ModFloorWatch {
  private raised = false;

  observe(events: readonly SessionEvent[]): string | null {
    if (this.raised) return null;
    const init = events.find((e): e is Extract<SessionEvent, { kind: 'session.init' }> => e.kind === 'session.init' && belowModFloor(e.engineVersion) && e.plugins.some(isTellPlugin));
    if (init === undefined) return null;
    this.raised = true;
    return modFloorNotice(init.engineVersion);
  }

  // An adoption's fold: the process's notice its journal already holds (the old manager's) is not raised again
  restore(events: readonly SessionEvent[]): void {
    if (events.some((e) => e.kind === 'notice.posted' && e.key === ENGINE_MOD_FLOOR_NOTICE_KEY)) this.raised = true;
  }
}
