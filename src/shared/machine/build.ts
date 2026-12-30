// Which build of MAWS another machine runs, by its own word, and whether two names of a commit are one: main's, which offers
// and settles an update by it (src/main/upkeep/), and the window's, which tells what came of one that was run there.
import type { MachineState } from '../ipc/schema/machines';
import { MACHINE_SAYS_CAPABILITY } from './says';
import type { Build } from './update';

/** The commit a handshake's build text names (`<version>+<commit>`), or null. */
export const buildCommit = (build: string | undefined): string | null => (build === undefined ? null : (/\+([0-9a-f]{7,40})$/.exec(build)?.[1] ?? null));
export const sameCommit = (a: string | null | undefined, b: string | null | undefined): boolean => typeof a === 'string' && typeof b === 'string' && a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a));

/**
 * The build the machine names itself, as far as it does; null: it says neither. Both are of one handshake: what it said of
 * itself may be of the build before. Only where the handshake names none is it its own word on this channel, a version alone.
 */
export function buildNamed({ build, capabilities, said }: MachineState): Build | null {
  const heard = said?.heard;
  const commit = capabilities?.includes(MACHINE_SAYS_CAPABILITY) === true ? buildCommit(build) : null; // before that, what stands there is no commit
  const version = build !== undefined ? (/^([0-9][0-9A-Za-z.-]{0,63})\+/.exec(build)?.[1] ?? null) : heard?.live === true ? (heard.facts?.parts.maws?.version ?? null) : null;
  return version === null && commit === null ? null : { version, commit };
}
