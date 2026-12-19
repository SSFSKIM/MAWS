// RL2 peer-machine channel (Phase 3, C2 / A1): mutual machine authentication, domain separation from device RL2,
// inline MachineCert catch-up, org-state catch-up, sealed framing, and RL1 peer presence/status guards.
import { beforeAll, describe, expect, it } from 'vitest';
import { acceptChannel, ChannelError, type ByteDuplex, type Channel, type HandshakeOptions } from '../src/channel.ts';
import { generateSigningKey, keyId, signBody, utf8, type SigningKey } from '../src/keys.ts';
import { memoryOrgView } from '../src/org-view.ts';
import { signOrgState, stateHash } from '../src/org-state.ts';
import {
  acceptPeerChannel,
  connectPeerChannel,
  openPeerChannel,
  peerActionFingerprint,
  readPeerMessage,
  type PeerMachineIdentity,
} from '../src/peer-channel.ts';
import { signRecord } from '../src/records.ts';
import { isCertsNotice, isMachinesAll, isMachinesDelta, isPeerStatus, RL1_CAPABILITIES } from '../src/relay.ts';
import { SIGNING_DOMAINS, type CertRetirement, type Certificates, type MachineCert, type OrgState, type Signed, type SignedOrgState } from '../src/types.ts';
import { duplexPair, TamperRelay } from '../test-support/tamper-relay.ts';
import { buildRemoteOrg, KEY_NAMES, REF_MINI, type Keys, type RemoteOrg } from '../vectors/scenario.ts';

let keys: Keys;
let org: RemoteOrg;
let macbookKey: SigningKey;
let vmKey: SigningKey;
let vm2Key: SigningKey;
let delegKey: SigningKey;
let baseChain: SignedOrgState[];
let vmCert: Signed<MachineCert>;
let vmRivalCert: Signed<MachineCert>;
let vmRetire: Signed<CertRetirement>;

const REF_MACBOOK = 'mref-macbook-000001';
const DELEG_ID = 'aabbccdd11223344556677889900aabb';
const REF_VM = `${DELEG_ID}_0123456789abcdefABCDEF`;
const NOW = () => new Date('2026-10-28T12:00:00.000Z');
const opts = (extra: Partial<HandshakeOptions> = {}): HandshakeOptions => ({ now: NOW, timeoutMs: 2_000, ...extra });

async function nextState(prev: SignedOrgState, edit: (s: OrgState) => void, signer: SigningKey = keys.a1StepUp): Promise<SignedOrgState> {
  const copy = structuredClone(prev.state);
  copy.version += 1;
  copy.prev = await stateHash(prev.state);
  copy.issued = new Date(Date.parse(prev.state.issued) + 60_000).toISOString();
  edit(copy);
  return signOrgState(copy, [signer]);
}

const nextMessage = (channel: Channel) =>
  new Promise<Record<string, unknown>>((resolve) => {
    const off = channel.onMessage((msg) => {
      off();
      resolve(msg);
    });
  });

const nextClose = (channel: Channel) =>
  new Promise<{ reason: string; stateVersion?: number }>((resolve) => {
    channel.onClose((reason, stateVersion) => resolve({ reason, stateVersion }));
  });

beforeAll(async () => {
  keys = {} as Keys;
  for (const name of KEY_NAMES) keys[name] = await generateSigningKey(true);
  org = await buildRemoteOrg(keys);
  macbookKey = await generateSigningKey(true);
  vmKey = await generateSigningKey(true);
  vm2Key = await generateSigningKey(true);
  delegKey = await generateSigningKey(true);

  const r3Idx = org.chain.findIndex((s) => s === org.states.r3);
  const start = org.chain.slice(0, r3Idx + 1);
  const withMacAndDeleg = await nextState(start.at(-1)!, (s) => {
    s.machines.push({ name: 'macbook', ref: REF_MACBOOK, pub: macbookKey.pub, owners: [org.members.A] });
    s.machineNames.push({ name: 'macbook', ref: REF_MACBOOK });
    s.delegations.push({
      id: DELEG_ID,
      pub: delegKey.pub,
      prefix: 'dc-',
      expires: '2026-11-28T00:00:00.000Z',
      maxUses: 10,
      offlineRevokeS: 3600,
      owners: [org.members.A],
    });
  });
  baseChain = [...start, withMacAndDeleg];

  vmCert = await signRecord(
    SIGNING_DOMAINS.machineCert,
    { org: org.id, machine: REF_VM, name: 'dc-worker1', pub: vmKey.pub, delegation: DELEG_ID, use: 1, issued: '2026-10-28T10:00:00.000Z' },
    delegKey.privateKey,
    delegKey.pub,
  );
  vmRivalCert = await signRecord(
    SIGNING_DOMAINS.machineCert,
    { org: org.id, machine: REF_VM, name: 'dc-worker1', pub: vm2Key.pub, delegation: DELEG_ID, use: 2, issued: '2026-10-28T10:05:00.000Z' },
    delegKey.privateKey,
    delegKey.pub,
  );
  vmRetire = await signRecord(
    SIGNING_DOMAINS.certRetire,
    { org: org.id, keyId: await keyId(vmKey.pub), notAfter: '2026-10-28T11:00:00.000Z' },
    delegKey.privateKey,
    delegKey.pub,
  );
});

const macbookId = (): PeerMachineIdentity => ({ org: org.id, ref: REF_MACBOOK, key: macbookKey, build: 'mawsd-test', capabilities: ['peer-rpc'] });
const miniId = (): PeerMachineIdentity => ({ org: org.id, ref: REF_MINI, key: keys.mini, build: 'mawsd-test', capabilities: ['peer-rpc'] });
const vmId = (withCert = true): PeerMachineIdentity => ({
  org: org.id,
  ref: REF_VM,
  key: vmKey,
  build: 'mawsd-vm',
  capabilities: ['peer-rpc'],
  ...(withCert ? { cert: vmCert } : {}),
});

async function connectPair(
  io: [ByteDuplex, ByteDuplex],
  initiator: PeerMachineIdentity,
  responder: PeerMachineIdentity,
  initiatorView = memoryOrgView({ chain: baseChain }),
  responderView = memoryOrgView({ chain: baseChain }),
) {
  const accepting = acceptPeerChannel(io[1], responder, responderView, opts()).then(async (res) => {
    await res.channel.send({ t: 'peer-ready', ref: responder.ref, stateVersion: responderView.head().state.version, capabilities: ['peer-rpc'] });
    return res;
  });
  const opening = openPeerChannel(io[0], initiator, initiatorView, { ...opts(), machine: responder.ref });
  const [accepted, opened] = await Promise.allSettled([accepting, opening]);
  return { accepted, opened };
}

describe('peer-machine RL2 channel (smns-rl2-peer-v1)', () => {
  it('mutually authenticates two enrolled machines, resolves on peer-ready, and exchanges sealed + chunked messages', async () => {
    const io = duplexPair();
    const { accepted, opened } = await connectPair(io, macbookId(), miniId());
    expect(accepted.status).toBe('fulfilled');
    expect(opened.status).toBe('fulfilled');
    if (accepted.status !== 'fulfilled' || opened.status !== 'fulfilled') return;
    expect(accepted.value.peer.peer).toBe(REF_MACBOOK);
    expect(await nextMessage(opened.value)).toEqual({ t: 'peer-ready', ref: REF_MINI, stateVersion: baseChain.at(-1)!.state.version, capabilities: ['peer-rpc'] });

    const bigPrompt = 'x'.repeat(220_000);
    await opened.value.send({
      t: 'peer-act',
      opId: 'thread-0123456789abcdef',
      opCreated: '2026-10-28T12:00:00.000Z',
      created: '2026-10-28T12:00:00.000Z',
      nonce: 'nonce-1',
      rpc: 'peer.spawn',
      args: { task: bigPrompt },
    });
    const got = await nextMessage(accepted.value.channel);
    expect(got.t).toBe('peer-act');
    expect((got.args as { task: string }).task).toBe(bigPrompt);
    opened.value.close('done');
  });

  it('authenticates delegation-certified VMs via inline cert catch-up when peer has stale Certificates', async () => {
    const emptyCerts: Certificates = { certs: [], retirements: [] };
    // Initiator is a fresh VM carrying its cert inline; responder has empty Certificates.
    const { accepted, opened } = await connectPair(
      duplexPair(),
      vmId(true),
      miniId(),
      memoryOrgView({ chain: baseChain, certificates: { certs: [vmCert], retirements: [] } }),
      memoryOrgView({ chain: baseChain, certificates: emptyCerts }),
    );
    expect(accepted.status).toBe('fulfilled');
    expect(opened.status).toBe('fulfilled');
    if (accepted.status === 'fulfilled') expect(accepted.value.peer.peer).toBe(REF_VM);

    // Reverse: Mac connects to a fresh VM carrying its cert inline; Mac has empty Certificates.
    const rev = await connectPair(
      duplexPair(),
      macbookId(),
      vmId(true),
      memoryOrgView({ chain: baseChain, certificates: emptyCerts }),
      memoryOrgView({ chain: baseChain, certificates: { certs: [vmCert], retirements: [] } }),
    );
    expect(rev.accepted.status).toBe('fulfilled');
    expect(rev.opened.status).toBe('fulfilled');
  });

  it('catches up org state across behind reconnects via connectPeerChannel', async () => {
    // Two successors ahead of responder: first page carries an intermediate state (still missing macbook -> behind
    // with advanced=true), second page carries macbook and completes the handshake.
    const older = baseChain.slice(0, -1); // does not list macbook yet
    const mid = await nextState(older.at(-1)!, () => {});
    const withMac = await nextState(mid, (st) => {
      st.machines.push({ name: 'macbook', ref: REF_MACBOOK, pub: macbookKey.pub, owners: [org.members.A] });
      st.machineNames.push({ name: 'macbook', ref: REF_MACBOOK });
    });
    const fullChain = [...older, mid, withMac];
    const onePage = JSON.stringify(mid).length + 600;
    const responderView = memoryOrgView({ chain: older });
    const initiatorView = memoryOrgView({ chain: fullChain });
    let dials = 0;
    const ch = await connectPeerChannel(
      () => {
        dials += 1;
        const [a, b] = duplexPair();
        void acceptPeerChannel(b, miniId(), responderView, opts({ pageBytes: onePage }))
          .then((res) => res.channel.send({ t: 'peer-ready', ref: REF_MINI, stateVersion: responderView.head().state.version, capabilities: ['peer-rpc'] }))
          .catch(() => {});
        return a;
      },
      macbookId(),
      initiatorView,
      { ...opts({ pageBytes: onePage }), machine: REF_MINI },
    );
    expect(dials).toBe(2);
    expect(responderView.head().state.version).toBe(withMac.state.version);
    expect((await nextMessage(ch)).t).toBe('peer-ready');
    ch.close('done');
  });

  it('enforces domain separation: rejects device RL2 signatures, p1 on device acceptChannel, and h1 on acceptPeerChannel', async () => {
    // p1 fed to device acceptChannel -> malformed
    const [a1, b1] = duplexPair();
    const devAccept = acceptChannel(b1, { ref: REF_MINI, key: keys.mini, build: 'mawsd', capabilities: [] }, memoryOrgView({ chain: baseChain }), opts());
    const peerOpen = openPeerChannel(a1, macbookId(), memoryOrgView({ chain: baseChain }), { ...opts(), machine: REF_MINI });
    const [r1, r2] = await Promise.allSettled([devAccept, peerOpen]);
    expect(r1.status).toBe('rejected');
    expect((r1 as PromiseRejectedResult).reason).toBeInstanceOf(ChannelError);
    expect(((r1 as PromiseRejectedResult).reason as ChannelError).reason).toBe('malformed');
    expect(r2.status).toBe('rejected');

    // Cross-domain signature forgery on p2 (signed with SIGNING_DOMAINS.rl2 instead of rl2Peer) -> bad-signature
    const [a2, b2] = duplexPair();
    let seenP2 = false;
    const wrappedB2: ByteDuplex = {
      send(bytes) {
        if (!seenP2) {
          seenP2 = true;
          const p2 = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
          const bare = { ...p2 };
          delete bare.sig;
          delete bare.mac;
          void signBody(SIGNING_DOMAINS.rl2, { role: 'responder', p1: {}, p2: bare }, keys.mini.privateKey, keys.mini.pub).then((sig) => {
            p2.sig = sig;
            b2.send(utf8(JSON.stringify(p2)));
          });
          return;
        }
        b2.send(bytes);
      },
      onBytes: (l) => b2.onBytes(l),
      close: (r) => b2.close(r),
      onClose: (l) => b2.onClose?.(l),
    };
    const res = await connectPair([a2, wrappedB2], macbookId(), miniId());
    expect(res.opened.status).toBe('rejected');
    expect(((res.opened as PromiseRejectedResult).reason as ChannelError).reason).toBe('bad-signature');
  });

  it('refuses self-target, wrong org, revoked keys, retired inline certs, contested inline certs, and tampered frames', async () => {
    // Self-target
    const [sa, sb] = duplexPair();
    await expect(openPeerChannel(sa, miniId(), memoryOrgView({ chain: baseChain }), { ...opts(), machine: REF_MINI })).rejects.toMatchObject({ reason: 'wrong-machine' });
    sb.close('done');

    // Wrong org
    const wrongOrg = await connectPair(duplexPair(), { ...macbookId(), org: 'other-org' }, miniId());
    expect(wrongOrg.accepted.status).toBe('rejected');
    expect(((wrongOrg.accepted as PromiseRejectedResult).reason as ChannelError).reason).toBe('wrong-machine');

    // Revoked machine key
    const macKid = await keyId(macbookKey.pub);
    const revokedHead = await nextState(baseChain.at(-1)!, (s) => {
      s.machines = s.machines.filter((m) => m.ref !== REF_MACBOOK);
      s.revoked.push({ keyId: macKid, holder: { machine: REF_MACBOOK } });
    });
    const revokedChain = [...baseChain, revokedHead];
    const revRes = await connectPair(duplexPair(), macbookId(), miniId(), memoryOrgView({ chain: revokedChain }), memoryOrgView({ chain: revokedChain }));
    expect(revRes.accepted.status).toBe('rejected');
    expect(((revRes.accepted as PromiseRejectedResult).reason as ChannelError).reason).toBe('revoked');

    // Retired inline cert smuggled in p1 -> refused unknown-machine (retirement already in responder's certificates.retirements)
    const retiredRes = await connectPair(
      duplexPair(),
      vmId(true),
      miniId(),
      memoryOrgView({ chain: baseChain, certificates: { certs: [vmCert], retirements: [] } }),
      memoryOrgView({ chain: baseChain, certificates: { certs: [], retirements: [vmRetire] } }),
    );
    expect(retiredRes.accepted.status).toBe('rejected');
    expect(((retiredRes.accepted as PromiseRejectedResult).reason as ChannelError).reason).toBe('unknown-machine');

    // Contested inline cert smuggled in p1 -> refused contested (responder holds rival live cert for same ref)
    const contestedRes = await connectPair(
      duplexPair(),
      vmId(true),
      miniId(),
      memoryOrgView({ chain: baseChain, certificates: { certs: [vmCert], retirements: [] } }),
      memoryOrgView({ chain: baseChain, certificates: { certs: [vmRivalCert], retirements: [] } }),
    );
    expect(contestedRes.accepted.status).toBe('rejected');
    expect(((contestedRes.accepted as PromiseRejectedResult).reason as ChannelError).reason).toBe('contested');

    // Tampered sealed frame after handshake closes channel
    const relay = new TamperRelay();
    const { accepted, opened } = await connectPair([relay.device, relay.endpoint], macbookId(), miniId());
    expect(accepted.status).toBe('fulfilled');
    expect(opened.status).toBe('fulfilled');
    if (accepted.status !== 'fulfilled' || opened.status !== 'fulfilled') return;
    await nextMessage(opened.value); // peer-ready
    const closedP = nextClose(accepted.value.channel);
    relay.tamper('to-endpoint', { flip: -1 });
    await opened.value.send({ t: 'ping', at: 1 });
    expect((await closedP).reason).toBe('tag');
  });

  it('validates directional peer messages, fingerprints, and RL1 peer presence/status guards', async () => {
    expect(RL1_CAPABILITIES.peers).toBe('peers');
    expect(isPeerStatus({ t: 'peer-status', sminosPeerRpc: true, readOnly: false, allowPeerRpc: true, ceiling: 'auto' })).toBe(true);
    expect(isPeerStatus({ t: 'peer-status', sminosPeerRpc: true, readOnly: false, allowPeerRpc: true, ceiling: 'settings' })).toBe(false);
    expect(isPeerStatus({ t: 'peer-status', sminosPeerRpc: true, readOnly: false, allowPeerRpc: true, ceiling: 'auto', extra: 1 })).toBe(false);
    expect(isCertsNotice({ t: 'certs' })).toBe(true);
    const entry = { ref: REF_MINI, online: true, seen: '2026-10-28T12:00:00.000Z', endpointPeerRpc: true, sminosPeerRpc: true, readOnly: false, allowPeerRpc: true, ceiling: 'auto' };
    expect(isMachinesAll({ t: 'machines-all', rev: 3, machines: [entry] })).toBe(true);
    expect(isMachinesDelta({ t: 'machines', rev: 4, machine: entry })).toBe(true);

    expect(readPeerMessage({ t: 'peer-ready', ref: REF_MINI, stateVersion: 5, capabilities: ['peer-rpc'] }).ok).toBe(true);
    expect(readPeerMessage({ t: 'peer-act', opId: 'thread-0123456789abcdef', opCreated: '2026-10-28T12:00:00.000Z', created: '2026-10-28T12:00:00.000Z', nonce: 'n1', rpc: 'peer.spawn', args: {} }).ok).toBe(true);
    expect(readPeerMessage({ t: 'peer-act', opId: 'short', opCreated: '2026-10-28T12:00:00.000Z', created: '2026-10-28T12:00:00.000Z', nonce: 'n1', rpc: 'peer.spawn', args: {} }).ok).toBe(false);
    expect(readPeerMessage({ t: 'peer-act', opId: 'thread-0123456789abcdef', opCreated: '2026-10-28T12:00:00.000Z', created: '2026-10-28T12:00:00.000Z', nonce: 'n1', rpc: 'steer', args: {} }).ok).toBe(false);
    expect(readPeerMessage({ t: 'peer-tombstone', opId: 'thread-0123456789abcdef', opCreated: '2026-10-28T12:00:00.000Z' }).ok).toBe(true);
    expect(readPeerMessage({ t: 'future-kind' }).ok).toBe('unknown');

    const fp1 = await peerActionFingerprint({ rpc: 'peer.stop', project: 'p1', peer: REF_MACBOOK, target: REF_MINI, args: { session: 's1', thread: 't1', mode: 'halt' } });
    const fp2 = await peerActionFingerprint({ rpc: 'peer.stop', project: 'p1', peer: REF_MACBOOK, target: REF_MINI, args: { mode: 'halt', thread: 't1', session: 's1' } });
    const fp3 = await peerActionFingerprint({ rpc: 'peer.stop', project: 'p1', peer: REF_MACBOOK, target: REF_MINI, args: { session: 's1', thread: 't2', mode: 'halt' } });
    expect(fp1).toBe(fp2);
    expect(fp1).not.toBe(fp3);
  });
});
