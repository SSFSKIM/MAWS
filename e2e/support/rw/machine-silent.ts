import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { MachineRef } from '../../../src/shared/machine/ref';
import type { LocalOrg } from '../local-org';
import { startProfileDaemon, type ProfileDaemon } from '../profile-daemon';
import { scratchHome } from './source';

export const silentName = 'RW-Quiet';

// Only a verified, named enrollment can become the deliberately missing host.
// Keep the hub's listing; end the private daemon before the first client loads.
export async function enrollSilent(org: LocalOrg, scratch: string, buildRoot?: string): Promise<MachineRef> {
  const userData = join(scratch, 'q');
  mkdirSync(userData);
  const host = await startProfileDaemon({
    userData, buildRoot,
    env: { ...scratchHome(scratch, 'quiet-home'), MAWS_MACHINE_NAME: silentName, MAWS_ENDPOINT_DIRECT: '0' },
  });
  try {
    const { ref } = await host.request<{ ref: MachineRef }>('machine.identity');
    await enroll(org, host, silentName, ref);
    return ref;
  } finally {
    await host.stop();
  }
}

export async function enroll(org: LocalOrg, host: ProfileDaemon, name: string, ref: MachineRef,
  witness?: { posted(): void; listed(): void }) {
  const ran = await org.enroll(name, code => host.cli(
    ['enroll', '--name', name, '--wait', '60', '--json'], code + '\n',
  ), witness).catch(() => { throw new Error('scratch enrollment failed'); });
  const reported = JSON.parse(ran.stdout);
  if (reported.enrollment !== 'org-listed' || reported.name !== name || reported.ref !== ref)
    throw new Error('scratch enrollment did not attest the requested machine');
}
