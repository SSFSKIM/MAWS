// UX wave U1a §F: the gate that offers an approved plan's next mode only under an engine host that applies it, which is
// also U4a's for Send now at the next step (`hostHasThisWire`, ./host-wire.ts).
import { describe, expect, it } from 'vitest';
import type { HostStatus, SupervisorStatus } from '@shared/ipc/schema/host';
import { hostAppliesPlanMode } from './plan-next-mode';

// What the gate reads of main's `host.status`: the host's state, the engine host's wire fingerprint, and this app's
const status = ({ state = 'ready', wire = 'w' as string | null, appWire = 'w' } = {}): Pick<HostStatus, 'state' | 'supervisor' | 'appWire'> => ({
  state: state as HostStatus['state'],
  supervisor: wire === null ? null : ({ wire, buildId: 'b' } as SupervisorStatus),
  appWire,
});

describe('hostAppliesPlanMode', () => {
  it('holds only for a ready engine host whose wire fingerprint is this app’s', () => {
    expect(hostAppliesPlanMode(status())).toBe(true);
    expect(hostAppliesPlanMode(status({ wire: 'w-older' }))).toBe(false);
    expect(hostAppliesPlanMode(status({ state: 'starting', wire: null }))).toBe(false);
    expect(hostAppliesPlanMode(status({ state: 'restarting' }))).toBe(false);
    expect(hostAppliesPlanMode(status({ state: 'crashed', wire: null }))).toBe(false);
    expect(hostAppliesPlanMode(null)).toBe(false);
  });
});
