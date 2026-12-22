// A writer's rule on passkeys (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M3; the Fleet View
// composite's D10). The store takes a certificate only from a passkey exactly one device of the state lists, by its
// credential id or its public key (store-press.ts's `checkCertified`), so a pairing that adds a passkey another device
// already lists would certify nothing. The approving writers refuse one before they endorse or sign anything: the app
// (src/main/org/checks.ts) and `deployment admin pair` (apps/desk-hub/deploy/admin.ts).
//
// Only writers call these. Neither `successorProblems` nor `verifySuccessor` does: a rule there could fail a state
// already signed and break the chain on every machine, and a head that already holds a shared passkey must not block an
// unrelated change. So the rule judges only the passkeys a successor adds.
import type { OrgState, Passkey } from './types.ts';

/** The ids of the devices of `state`, of any member, that list `passkey`'s credential id or its public key. */
export function passkeyHolders(state: OrgState, passkey: Passkey): string[] {
  return state.members.flatMap((m) => m.devices).filter((d) => d.passkey !== undefined && (d.passkey.credentialId === passkey.credentialId || d.passkey.publicKey === passkey.publicKey)).map((d) => d.id);
}

const samePasskey = (a: Passkey, b: Passkey) => a.credentialId === b.credentialId && a.publicKey === b.publicKey && a.rpId === b.rpId;

/**
 * Each device `after` adds a passkey with (a device `before` does not list with that same passkey) whose passkey another
 * device of `after` lists, with those devices' ids. Empty for a successor that adds no such passkey, whatever `before`
 * already held.
 */
export function addedPasskeyClashes(before: OrgState, after: OrgState): Array<{ device: string; holders: string[] }> {
  const had = new Map(before.members.flatMap((m) => m.devices).map((d) => [d.id, d.passkey]));
  const clashes: Array<{ device: string; holders: string[] }> = [];
  for (const device of after.members.flatMap((m) => m.devices)) {
    if (device.passkey === undefined) continue;
    const was = had.get(device.id);
    if (was !== undefined && samePasskey(was, device.passkey)) continue;
    const holders = passkeyHolders(after, device.passkey).filter((id) => id !== device.id);
    if (holders.length > 0) clashes.push({ device: device.id, holders });
  }
  return clashes;
}
