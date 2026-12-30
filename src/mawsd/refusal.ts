// What `mawsd install --if-newer` and `--update` refuse, changing nothing: the reason is a value, which `install --json`
// answers and the app that asked reads.
import type { IfNewerDecision } from './release';
import { UnitError } from './units/unit';

export type RefusalReason = Exclude<IfNewerDecision, 'install' | 'same'> | 'busy' | 'other-profile' | 'changed' | 'late' | 'no-room';

export class InstallRefusal extends UnitError {
  readonly what?: 'ref' | 'key' | 'build'; // of `changed` (RW11 H5): what is another one
  readonly there?: string | null; // and the release that is there
  constructor(
    readonly reason: RefusalReason,
    message: string,
    more: { what?: 'ref' | 'key' | 'build'; there?: string | null } = {},
  ) {
    super(message);
    this.name = 'InstallRefusal';
    Object.assign(this, more);
  }
}
