// RL2 peer-machine channel (Phase 3): mutually authenticated, end-to-end encrypted channel between two enrolled
// machines (`smns-rl2-peer-v1`), completely domain-separated and route-isolated from device RL2 (`smns-rl2-v1`).
//
// Handshake (3-flight SIGMA-I over any ByteDuplex, e.g. desk-hub's blind `/machine/peer/:ref` relay):
//   p1 (initiator A -> responder B)  { t: 'p1', protocol, build, capabilities, org, machine: ref_B, peer: ref_A, stateVersion, e, n, cert? }
//   p2 (responder B -> initiator A)  { t: 'p2', protocol, build, capabilities, stateVersion, keyId, e, n, states?, transitions?, cert?, sig, mac }
//   p3 (initiator A -> responder B)  { t: 'p3', keyId, states?, transitions?, sig, mac }
//
// Both sides verify peer keys via `machineKeys` against OrgState + Certificates (merging an inline `cert` only through
// `machineKeys`, which enforces signature authenticity, delegation expiry, revocation, retirement, and contest rules).
// Responder B sends `{ t: 'peer-ready', ref, stateVersion, capabilities }` as its first sealed message immediately after
// `acceptPeerChannel` succeeds, unlocking `openPeerChannel`'s `whenFirst` gate (or fails fast with sealed `close`).
import { base64urlDecode, base64urlEncode, isBase64urlOf } from './base64url.ts';
import { canonicalize } from './canonical.ts';
import {
  ChannelError,
  generateEphemeral,
  HANDSHAKE_PAGE_BYTES,
  HANDSHAKE_TIMEOUT_MS,
  H1_MAX_BYTES,
  handshakeMac,
  MAX_CATCH_UP_CONNECTIONS,
  sharedSecret,
  type ByteDuplex,
  type Channel,
  type ChannelMessage,
  type Ephemeral,
  type HandshakeOptions,
  type MachineIdentity,
  type PeerInfo,
} from './channel.ts';
import { closeQuietly, Inbox, isCount, isObject, SealedChannel, STRICT_UTF8 } from './sealed-channel.ts';
import { FrameOpener, FrameSealer, hkdfExpand, hkdfExtract, type DirectionKeys } from './frames.ts';
import { isPublicKey, isSig, keyId, signBody, signingInput, utf8, verifyInput, type B64, type Sig } from './keys.ts';
import { isIsoMillis, isMachineRef } from './names.ts';
import type { OrgView } from './org-view.ts';
import { machineKeys } from './records.ts';
import { isMachineCert, isSigned } from './shapes.ts';
import { SIGNING_DOMAINS, type Certificates, type MachineCert, type OrgState, type RootTransition, type Signed, type SignedOrgState } from './types.ts';

export const RL2_PEER_PROTOCOL = { major: 1, minor: 0 } as const;
const NONCE_BYTES = 32;
const OP_ID_RE = /^[A-Za-z0-9_-]{16,128}$/;
const PEER_RPCS = new Set(['peer.spawn', 'peer.stop']);

export type PeerMachineIdentity = MachineIdentity & { org: string; cert?: Signed<MachineCert> };
/** The exact responder key verified in p2, retained locally for standing checks on a pooled channel. */
export type OutboundPeerChannel = Channel & { readonly responderPub: B64 };
export type PeerMachinePeer = PeerInfo & { peer: string; keyId: string; pub: B64; cert?: Signed<MachineCert> };

export type PeerHandshakeSecrets = {
  salt: Uint8Array<ArrayBuffer>;
  kmR: Uint8Array<ArrayBuffer>;
  kmI: Uint8Array<ArrayBuffer>;
  i2r: DirectionKeys;
  r2i: DirectionKeys;
  channelId: string;
};

export async function peerHandshakeSecrets(z: Uint8Array<ArrayBuffer>, p1: object, p2bare: object): Promise<PeerHandshakeSecrets> {
  const transcript = utf8(canonicalize(p1) + canonicalize(p2bare));
  const salt = new Uint8Array(await crypto.subtle.digest('SHA-256', transcript));
  const prk = await hkdfExtract(salt, z);
  const expand = (label: string, length: number) => hkdfExpand(prk, `${SIGNING_DOMAINS.rl2Peer} ${label}`, length);
  return {
    salt,
    kmR: await expand('mac r', 32),
    kmI: await expand('mac i', 32),
    i2r: { key: await expand('key i2r', 32), iv: await expand('iv i2r', 4) },
    r2i: { key: await expand('key r2i', 32), iv: await expand('iv r2i', 4) },
    channelId: base64urlEncode(await expand('id', 16)),
  };
}

export const peerResponderTranscript = (p1: object, p2bare: object) => signingInput(SIGNING_DOMAINS.rl2Peer, { role: 'responder', p1, p2: p2bare });
export const peerInitiatorTranscript = (p1: object, p2bare: object, p3bare: object) => signingInput(SIGNING_DOMAINS.rl2Peer, { role: 'initiator', p1, p2: p2bare, p3: p3bare });
export const peerResponderMacInput = (machine: string, kid: string) => signingInput(SIGNING_DOMAINS.rl2Peer, { role: 'responder', machine, keyId: kid });
export const peerInitiatorMacInput = (peer: string, kid: string) => signingInput(SIGNING_DOMAINS.rl2Peer, { role: 'initiator', peer, keyId: kid });

const hmacKey = (key: Uint8Array<ArrayBuffer>) => crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
async function macVerifies(key: Uint8Array<ArrayBuffer>, input: Uint8Array<ArrayBuffer>, mac: B64): Promise<boolean> {
  return crypto.subtle.verify('HMAC', await hmacKey(key), base64urlDecode(mac), input);
}

type Fields = Record<string, unknown>;
type Protocol = { major: number; minor: number };
type Page = { states?: SignedOrgState[]; transitions?: Signed<RootTransition>[] };
type P1 = { t: 'p1'; protocol: Protocol; build: string; capabilities: string[]; org: string; machine: string; peer: string; stateVersion: number; e: B64; n: B64; cert?: Signed<MachineCert> };
type P2 = Page & { t: 'p2'; protocol: Protocol; build: string; capabilities: string[]; stateVersion: number; keyId: string; e: B64; n: B64; cert?: Signed<MachineCert>; sig: Sig; mac: B64 };
type P3 = Page & { t: 'p3'; keyId: string; sig: Sig; mac: B64 };

const isPlainObject = (v: unknown): v is Fields => {
  if (!isObject(v)) return false;
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};
const isText = (v: unknown, max = 256): v is string => typeof v === 'string' && v !== '' && v.length <= max;
const isProtocol = (v: unknown): v is Protocol => isObject(v) && isCount(v.major) && isCount(v.minor);
const isCapabilities = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 64 && v.every((c) => isText(c, 64));
const isPage = (v: Fields) => (v.states === undefined || Array.isArray(v.states)) && (v.transitions === undefined || Array.isArray(v.transitions));
const isMac = (v: unknown): v is B64 => isBase64urlOf(v, 32);
const isOptionalCert = (v: unknown): v is Signed<MachineCert> | undefined => v === undefined || isSigned(v, isMachineCert);

function isP1(v: unknown): v is P1 {
  return (
    isObject(v) &&
    v.t === 'p1' &&
    isProtocol(v.protocol) &&
    isText(v.build) &&
    isCapabilities(v.capabilities) &&
    isText(v.org) &&
    isMachineRef(v.machine) &&
    isMachineRef(v.peer) &&
    isCount(v.stateVersion) &&
    isPublicKey(v.e) &&
    isBase64urlOf(v.n, NONCE_BYTES) &&
    isOptionalCert(v.cert)
  );
}

function isP2(v: unknown): v is P2 {
  return (
    isObject(v) &&
    v.t === 'p2' &&
    isProtocol(v.protocol) &&
    isText(v.build) &&
    isCapabilities(v.capabilities) &&
    isCount(v.stateVersion) &&
    isBase64urlOf(v.keyId, 16) &&
    isPublicKey(v.e) &&
    isBase64urlOf(v.n, NONCE_BYTES) &&
    isPage(v) &&
    isOptionalCert(v.cert) &&
    isSig(v.sig) &&
    isMac(v.mac)
  );
}

const isP3 = (v: unknown): v is P3 =>
  isObject(v) && v.t === 'p3' && isBase64urlOf(v.keyId, 16) && isPage(v) && isSig(v.sig) && isMac(v.mac);

function bare<T extends Fields>(message: T): Fields {
  const out: Fields = { ...message };
  delete out.sig;
  delete out.mac;
  return out;
}

function readJson(bytes: Uint8Array, limit: number): unknown {
  if (bytes.length > limit) throw new ChannelError('too-large');
  try {
    const value = JSON.parse(new TextDecoder('utf-8', STRICT_UTF8).decode(Uint8Array.from(bytes))) as unknown;
    canonicalize(value);
    return value;
  } catch {
    throw new ChannelError('malformed');
  }
}

const random = (bytes: number) => base64urlEncode(crypto.getRandomValues(new Uint8Array(bytes)));
const encoded = (message: object) => utf8(canonicalize(message));
const SIG_PLACEHOLDER: Sig = { kid: 'A'.repeat(22), value: 'A'.repeat(86) };
const MAC_PLACEHOLDER = 'A'.repeat(43);

function pageFrom(org: OrgView, from: number, base: Fields, limit: number): Page {
  const { states, transitions } = org.since(from);
  if (states.length === 0) return {};
  const size = (value: unknown) => encoded(value as object).length;
  let total = size(base) + '"states":[],"transitions":[],'.length;
  const page: { states: SignedOrgState[]; transitions: Signed<RootTransition>[] } = { states: [], transitions: [] };
  for (const s of states) {
    const needed = transitions.filter((t) => t.body.fromVersion === s.state.version - 1);
    const added = [s, ...needed].reduce((n, item) => n + size(item) + 1, 0);
    if (total + added > limit) break;
    total += added;
    page.states.push(s);
    page.transitions.push(...needed);
  }
  const shaped = (): Page => (page.states.length === 0 ? {} : page.transitions.length === 0 ? { states: page.states } : page);
  while (page.states.length > 0 && size({ ...base, ...shaped() }) > limit) {
    const dropped = page.states.pop() as SignedOrgState;
    page.transitions = page.transitions.filter((t) => t.body.fromVersion < dropped.state.version - 1);
  }
  return shaped();
}

/** Merge an optional inline MachineCert for `ref` into `certs` before running `machineKeys`, which enforces all cert rules. */
function certsWithInline(state: OrgState, certs: Certificates, ref: string, inline: Signed<MachineCert> | undefined): Certificates {
  if (inline === undefined || inline.body.org !== state.org || inline.body.machine !== ref) return certs;
  const canon = canonicalize(inline);
  if (certs.certs.some((existing) => canonicalize(existing) === canon)) return certs;
  return { certs: [...certs.certs, inline], retirements: certs.retirements };
}

function refused(io: ByteDuplex, error: unknown): ChannelError {
  const failure = error instanceof ChannelError ? error : new ChannelError('malformed');
  closeQuietly(io, failure.reason);
  return failure;
}

/**
 * Initiator machine's end: sends `p1`, adopts `p2`'s org-state page, verifies responder's machine key (with optional
 * inline `p2.cert`), sends `p3`, and resolves once responder's first sealed message (`peer-ready`) arrives.
 */
export async function openPeerChannel(
  io: ByteDuplex,
  me: PeerMachineIdentity,
  org: OrgView,
  options: HandshakeOptions & { machine: string },
): Promise<OutboundPeerChannel> {
  const inbox = new Inbox(io);
  const timeoutMs = options.timeoutMs ?? HANDSHAKE_TIMEOUT_MS;
  const pageBytes = options.pageBytes ?? HANDSHAKE_PAGE_BYTES;
  const now = options.now ?? (() => new Date());
  try {
    if (options.machine === me.ref) throw new ChannelError('wrong-machine');
    const ephemeral: Ephemeral = options.ephemeral ?? (await generateEphemeral());
    const before = org.head().state.version;
    const p1: P1 = {
      t: 'p1',
      protocol: { ...(options.protocol ?? RL2_PEER_PROTOCOL) },
      build: me.build,
      capabilities: me.capabilities,
      org: me.org,
      machine: options.machine,
      peer: me.ref,
      stateVersion: before,
      e: ephemeral.pub,
      n: options.nonce ?? random(NONCE_BYTES),
      ...(me.cert === undefined ? {} : { cert: me.cert }),
    };
    io.send(encoded(p1));
    const p2 = readJson(await inbox.next(timeoutMs), pageBytes);
    if (!isP2(p2)) throw new ChannelError('malformed');
    if (p2.protocol.major !== RL2_PEER_PROTOCOL.major) throw new ChannelError('protocol');
    await org.advance(p2.states ?? [], p2.transitions ?? []);
    const head = org.head().state;
    const certs = certsWithInline(head, org.certificates(), options.machine, p2.cert);
    const { keys, contested } = await machineKeys(head, options.machine, certs, now());
    const responderPub =
      p2.sig.kid === p2.keyId ? ((await Promise.all(keys.map(async (k) => ((await keyId(k)) === p2.keyId ? k : null)))).find((k) => k !== null) ?? null) : null;
    if (responderPub === null) {
      if (head.version < p2.stateVersion) throw new ChannelError('behind', { stateVersion: p2.stateVersion, advanced: head.version > before });
      if (contested) throw new ChannelError('contested');
      throw new ChannelError(head.revoked.some((r) => r.keyId === p2.keyId) ? 'revoked' : 'unknown-machine');
    }
    const p2bare = bare(p2);
    let z: Uint8Array<ArrayBuffer>;
    try {
      z = await sharedSecret(ephemeral, p2.e);
    } catch {
      throw new ChannelError('malformed');
    }
    const secrets = await peerHandshakeSecrets(z, p1, p2bare);
    if (!(await macVerifies(secrets.kmR, peerResponderMacInput(options.machine, p2.keyId), p2.mac))) throw new ChannelError('bad-mac');
    if (!(await verifyInput(peerResponderTranscript(p1, p2bare), p2.sig, responderPub))) throw new ChannelError('bad-signature');

    const myKid = await keyId(me.key.pub);
    const p3base: Fields = { t: 'p3', keyId: myKid };
    const p3bare: Fields = {
      ...p3base,
      ...(head.version > p2.stateVersion ? pageFrom(org, p2.stateVersion, { ...p3base, sig: SIG_PLACEHOLDER, mac: MAC_PLACEHOLDER }, pageBytes) : {}),
    };
    const sig = await signBody(SIGNING_DOMAINS.rl2Peer, { role: 'initiator', p1, p2: p2bare, p3: p3bare }, me.key.privateKey, me.key.pub);
    const mac = await handshakeMac(secrets.kmI, peerInitiatorMacInput(me.ref, myKid));
    io.send(encoded({ ...p3bare, sig, mac }));

    const clock = () => now().getTime();
    const peer: PeerInfo = { protocol: p2.protocol, build: p2.build, capabilities: p2.capabilities, stateVersion: p2.stateVersion };
    const channel = new SealedChannel(io, inbox, new FrameSealer(secrets.i2r, { now: clock }), new FrameOpener(secrets.r2i), secrets.channelId, peer);
    try {
      await channel.whenFirst(timeoutMs);
    } catch (error) {
      const stateVersion = error instanceof ChannelError ? error.stateVersion : undefined;
      const reason = error instanceof ChannelError ? error.reason : 'closed';
      throw new ChannelError(reason, { stateVersion, advanced: reason === 'behind' && stateVersion !== undefined && stateVersion > p2.stateVersion });
    }
    return Object.assign(channel, { responderPub });
  } catch (error) {
    throw refused(io, error);
  }
}

/**
 * Responder machine's end: reads `p1`, answers `p2` with org-state catch-up + optional own cert, reads `p3`, adopts
 * `p3`'s page, and verifies initiator's machine key (with optional inline `p1.cert`). Caller must immediately send
 * `{ t: 'peer-ready', ... }` or close the returned channel.
 */
export async function acceptPeerChannel(
  io: ByteDuplex,
  me: PeerMachineIdentity,
  org: OrgView,
  options: HandshakeOptions = {},
): Promise<{ channel: Channel; peer: PeerMachinePeer }> {
  const inbox = new Inbox(io);
  const timeoutMs = options.timeoutMs ?? HANDSHAKE_TIMEOUT_MS;
  const pageBytes = options.pageBytes ?? HANDSHAKE_PAGE_BYTES;
  const now = options.now ?? (() => new Date());
  const clock = () => now().getTime();
  try {
    const p1 = readJson(await inbox.next(timeoutMs), H1_MAX_BYTES);
    if (!isP1(p1)) throw new ChannelError('malformed');
    if (p1.protocol.major !== RL2_PEER_PROTOCOL.major) throw new ChannelError('protocol');
    const start = org.head().state;
    if (p1.machine !== me.ref || p1.org !== start.org || p1.peer === me.ref) throw new ChannelError('wrong-machine');
    const ephemeral = options.ephemeral ?? (await generateEphemeral());
    const myKid = await keyId(me.key.pub);
    const base: Fields = {
      t: 'p2',
      protocol: { ...(options.protocol ?? RL2_PEER_PROTOCOL) },
      build: me.build,
      capabilities: me.capabilities,
      stateVersion: start.version,
      keyId: myKid,
      e: ephemeral.pub,
      n: options.nonce ?? random(NONCE_BYTES),
      ...(me.cert === undefined ? {} : { cert: me.cert }),
    };
    const p2bare: Fields = {
      ...base,
      ...(p1.stateVersion < start.version ? pageFrom(org, p1.stateVersion, { ...base, sig: SIG_PLACEHOLDER, mac: MAC_PLACEHOLDER }, pageBytes) : {}),
    };
    let z: Uint8Array<ArrayBuffer>;
    try {
      z = await sharedSecret(ephemeral, p1.e);
    } catch {
      throw new ChannelError('malformed');
    }
    const secrets = await peerHandshakeSecrets(z, p1, p2bare);
    const sig = await signBody(SIGNING_DOMAINS.rl2Peer, { role: 'responder', p1, p2: p2bare }, me.key.privateKey, me.key.pub);
    const mac = await handshakeMac(secrets.kmR, peerResponderMacInput(me.ref, myKid));
    io.send(encoded({ ...p2bare, sig, mac }));

    const p3 = readJson(await inbox.next(timeoutMs), pageBytes);
    if (!isP3(p3)) throw new ChannelError('malformed');
    await org.advance(p3.states ?? [], p3.transitions ?? []);
    const head = org.head().state;
    const makeChannel = () =>
      new SealedChannel(io, inbox, new FrameSealer(secrets.r2i, { now: clock }), new FrameOpener(secrets.i2r), secrets.channelId, {
        protocol: p1.protocol,
        build: p1.build,
        capabilities: p1.capabilities,
        stateVersion: p1.stateVersion,
      });
    const certs = certsWithInline(head, org.certificates(), p1.peer, p1.cert);
    const { keys, contested } = await machineKeys(head, p1.peer, certs, now());
    const initiatorPub =
      p3.sig.kid === p3.keyId ? ((await Promise.all(keys.map(async (k) => ((await keyId(k)) === p3.keyId ? k : null)))).find((k) => k !== null) ?? null) : null;
    if (initiatorPub === null) {
      if (head.version < p1.stateVersion) {
        await makeChannel().closeWith('behind', head.version);
        throw new ChannelError('behind', { stateVersion: head.version, advanced: head.version > start.version });
      }
      if (contested) throw new ChannelError('contested');
      throw new ChannelError(head.revoked.some((r) => r.keyId === p3.keyId) ? 'revoked' : 'unknown-machine');
    }
    if (!(await macVerifies(secrets.kmI, peerInitiatorMacInput(p1.peer, p3.keyId), p3.mac))) throw new ChannelError('bad-mac');
    if (!(await verifyInput(peerInitiatorTranscript(p1, p2bare, bare(p3)), p3.sig, initiatorPub))) throw new ChannelError('bad-signature');
    const accepted = makeChannel();
    return {
      channel: accepted,
      peer: { ...accepted.peer, peer: p1.peer, keyId: p3.keyId, pub: initiatorPub, ...(p1.cert === undefined ? {} : { cert: p1.cert }) },
    };
  } catch (error) {
    throw refused(io, error);
  }
}

/** `openPeerChannel` retrying on `behind` while either side's org head advances. */
export async function connectPeerChannel(
  dial: () => ByteDuplex | Promise<ByteDuplex>,
  me: PeerMachineIdentity,
  org: OrgView,
  options: HandshakeOptions & { machine: string; maxConnections?: number },
): Promise<OutboundPeerChannel> {
  const limit = options.maxConnections ?? MAX_CATCH_UP_CONNECTIONS;
  for (let attempt = 0; attempt < limit; attempt++) {
    const io = await dial();
    try {
      return await openPeerChannel(io, me, org, options);
    } catch (error) {
      if (error instanceof ChannelError && error.reason === 'behind' && error.advanced === true) continue;
      throw error;
    }
  }
  throw new ChannelError('behind');
}

// ---- Directional peer-machine channel messages (Spec C2) ------------------------------------------------------------

export type PeerRpcName = 'peer.spawn' | 'peer.stop';
export type PeerReadyMessage = { t: 'peer-ready'; ref: string; stateVersion: number; capabilities: string[] };
export type PeerActMessage = {
  t: 'peer-act';
  opId: string;
  opCreated: string;
  created: string;
  nonce: string;
  rpc: PeerRpcName;
  project?: string;
  args: Record<string, unknown>;
};
export type PeerAckMessage =
  | { t: 'peer-ack'; opId: string; state: 'accepted' }
  | { t: 'peer-ack'; opId: string; state: 'refused'; code: string; message: string };
export type PeerDoneMessage = { t: 'peer-done'; opId: string; outcome: unknown };
export type PeerQueryMessage = { t: 'peer-query'; opId: string; opCreated: string };
export type PeerQueriedMessage = {
  t: 'peer-queried';
  opId: string;
  state: 'done' | 'in-progress' | 'refused' | 'not-received' | 'expired' | 'unavailable';
  outcome?: unknown;
};
export type PeerTombstoneMessage = { t: 'peer-tombstone'; opId: string; opCreated: string };
export type PeerTombstonedMessage = { t: 'peer-tombstoned'; opId: string; ok: boolean; state: string; outcome?: unknown };
export type PeerPingMessage = { t: 'ping'; at?: number };
export type PeerPongMessage = { t: 'pong'; at?: number };
export type PeerStateMessage = { t: 'state'; states?: SignedOrgState[]; transitions?: Signed<RootTransition>[] };

export type PeerInboundMessage = PeerActMessage | PeerQueryMessage | PeerTombstoneMessage | PeerPingMessage | PeerPongMessage | PeerStateMessage;
export type PeerOutboundMessage = PeerReadyMessage | PeerAckMessage | PeerDoneMessage | PeerQueriedMessage | PeerTombstonedMessage | PeerPingMessage | PeerPongMessage;
export type PeerMessage = PeerInboundMessage | PeerOutboundMessage;

const KNOWN_PEER_KINDS = new Set([
  'peer-ready',
  'peer-act',
  'peer-ack',
  'peer-done',
  'peer-query',
  'peer-queried',
  'peer-tombstone',
  'peer-tombstoned',
  'ping',
  'pong',
  'state',
]);

export function readPeerMessage(message: ChannelMessage): { ok: true; message: PeerMessage } | { ok: 'unknown' } | { ok: false } {
  if (!KNOWN_PEER_KINDS.has(message.t)) return { ok: 'unknown' };
  switch (message.t) {
    case 'peer-ready':
      return isMachineRef(message.ref) && isCount(message.stateVersion) && isCapabilities(message.capabilities)
        ? { ok: true, message: message as PeerReadyMessage }
        : { ok: false };
    case 'peer-act':
      return typeof message.opId === 'string' &&
        OP_ID_RE.test(message.opId) &&
        isIsoMillis(message.opCreated) &&
        isIsoMillis(message.created) &&
        isText(message.nonce, 128) &&
        typeof message.rpc === 'string' &&
        PEER_RPCS.has(message.rpc) &&
        (message.project === undefined || (typeof message.project === 'string' && message.project.length <= 256)) &&
        isPlainObject(message.args)
        ? { ok: true, message: message as PeerActMessage }
        : { ok: false };
    case 'peer-ack':
      if (typeof message.opId !== 'string' || !OP_ID_RE.test(message.opId)) return { ok: false };
      if (message.state === 'accepted') return { ok: true, message: message as PeerAckMessage };
      if (message.state === 'refused' && isText(message.code, 64) && typeof message.message === 'string') return { ok: true, message: message as PeerAckMessage };
      return { ok: false };
    case 'peer-done':
      return typeof message.opId === 'string' && OP_ID_RE.test(message.opId) && 'outcome' in message
        ? { ok: true, message: message as PeerDoneMessage }
        : { ok: false };
    case 'peer-query':
      return typeof message.opId === 'string' && OP_ID_RE.test(message.opId) && isIsoMillis(message.opCreated)
        ? { ok: true, message: message as PeerQueryMessage }
        : { ok: false };
    case 'peer-queried':
      return typeof message.opId === 'string' &&
        OP_ID_RE.test(message.opId) &&
        typeof message.state === 'string' &&
        ['done', 'in-progress', 'refused', 'not-received', 'expired', 'unavailable'].includes(message.state)
        ? { ok: true, message: message as PeerQueriedMessage }
        : { ok: false };
    case 'peer-tombstone':
      return typeof message.opId === 'string' && OP_ID_RE.test(message.opId) && isIsoMillis(message.opCreated)
        ? { ok: true, message: message as PeerTombstoneMessage }
        : { ok: false };
    case 'peer-tombstoned':
      return typeof message.opId === 'string' && OP_ID_RE.test(message.opId) && typeof message.ok === 'boolean' && isText(message.state, 64)
        ? { ok: true, message: message as PeerTombstonedMessage }
        : { ok: false };
    case 'ping':
    case 'pong':
      return message.at === undefined || typeof message.at === 'number' ? { ok: true, message: message as PeerPingMessage | PeerPongMessage } : { ok: false };
    case 'state':
      return isPage(message) ? { ok: true, message: message as PeerStateMessage } : { ok: false };
  }
  return { ok: false };
}

/** Stable SHA-256 fingerprint of a peer-machine operation, invariant across reseals/retries. */
export async function peerActionFingerprint(op: { rpc: PeerRpcName; project?: string; peer: string; target: string; args: Record<string, unknown> }): Promise<string> {
  const bytes = utf8(canonicalize({ rpc: op.rpc, project: op.project ?? '', peer: op.peer, target: op.target, args: op.args }));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}
