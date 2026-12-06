// The machine's channels service (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md, M1's Decisions;
// Interfaces, "The machine's side"): the part of this machine that runs `sminos channel show`, `sminos channel act` and
// `sminos channel act --set` for Fleet View's two kinds of the hosted store, which reach it in process through mawsd's
// seam (src/mawsd/fleet-seam.ts). It registers no command on the bus.
//
// The board's service in small, over the one runner of sminos's one-line doors (../sminos-door.ts, which the words
// door's service shares): the command `locateCommand` finds, run with no shell and the parent session's variables
// removed, each call bounded whole, finding the command included (`showMs`, `actMs`, `setMs`). No call rejects, and none
// interprets what sminos said: `show` answers the parsed object, `act` the exit and the output, and the kinds read them.
// The log gets an exit code and a cause, never what sminos printed. The door's set is asked of the door itself and kept
// by the installed sminos's token, and `act` runs only at the token whose set admitted its line (FV2's M3): both are
// the runner's.
import { FLEET_TIMING, type FleetTiming } from '@shared/fleet/timing';
import type { FleetActRun, FleetDoorSet } from '@shared/fleet/source';
import { parsed, sminosDoor, why, type SminosDoorDeps } from '../sminos-door';

export interface ChannelsService {
  show(id: string): Promise<{ ok: true; shown: unknown } | { ok: false }>;
  act(line: string, token: string, stands: () => boolean): Promise<FleetActRun>;
  doorSet(): Promise<FleetDoorSet>;
  stop(): void;
}
// token: the installed sminos's version as its manifest states it, so a changed sminos is a changed door

export interface ChannelsServiceDeps extends SminosDoorDeps {
  timing?: Partial<Pick<FleetTiming, 'showMs' | 'actMs' | 'setMs'>>;
}

/** A channel's id as an argument: nothing an argument parser could take for an option. */
const CHANNEL_ARG = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

const isObj = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export function createChannelsService(deps: ChannelsServiceDeps): ChannelsService {
  const timing = { showMs: FLEET_TIMING.showMs, actMs: FLEET_TIMING.actMs, setMs: FLEET_TIMING.setMs, ...deps.timing };
  const log = deps.log ?? (() => {});
  // FV2's mapping kept: an installation that could not be read is no door (`none`), as before the runner was shared
  const door = sminosDoor(deps, { verb: ['channel', 'act'], name: 'channel-act', label: 'channels', actMs: timing.actMs, setMs: timing.setMs, unreadable: 'none' });

  return {
    async show(id) {
      if (door.stopped() || !CHANNEL_ARG.test(id)) return { ok: false };
      const deadline = Date.now() + timing.showMs;
      try {
        const found = await door.find();
        if (found.is !== 'found') return { ok: false };
        const ran = await door.run(found.at, ['channel', 'show', id, '--json'], '', deadline);
        if (ran === null) return { ok: false };
        if (ran.started && !ran.timedOut && !ran.overflowed && ran.code === 0) {
          const shown = parsed(ran.stdout);
          if (isObj(shown)) return { ok: true, shown };
          log(`channels: \`sminos channel show\` printed no object (${Buffer.byteLength(ran.stdout)} bytes)`);
          return { ok: false };
        }
        log(`channels: \`sminos channel show\` failed: ${why(ran)}`);
        return { ok: false };
      } catch (error) {
        log(`channels: \`sminos channel show\` could not be run (${error instanceof Error ? error.name : typeof error})`);
        return { ok: false };
      }
    },
    act: (line, token, stands) => door.act(line, token, stands),
    doorSet: () => door.doorSet(),
    stop: () => door.stop(),
  };
}
