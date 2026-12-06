// A rig for the hosted store's press suites (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, M3): the
// engine as the endpoint builds it (store-rig.ts), its press check over StoreSigner's org with the real authorizer's ranks
// and the sheet's own standing step, against the hub's double and the kind made for the test. The machine (`m`) is all
// mutable, as press-check.test.ts's is: its org's head, the read-only setting, the clock, the sessions and the sheets.
import { NO_CERTIFICATES, type Certificates, type Press, type PressFate, type Right, type SignedOrgState, type UnsignedPress } from 'org-protocol';
import { join } from 'node:path';
import type { HostResponse } from '@shared/ipc/host-protocol';
import { SIGNER_NOW, SIGNER_OTHER, SIGNER_OWNER, StoreSigner } from '../../apps/org-protocol/test-support/store-signer.ts';
import { Authorizer, type AuthorizeContext } from '../../src/endpoint/authorize';
import type { PressCheckContext } from '../../src/endpoint/press-check';
import type { SessionRecord, SessionTarget } from '../../src/endpoint/sources';
import type { StoreKind } from '../../src/endpoint/store/kind';
import type { SheetRecordOf } from '../../src/endpoint/targets';
import { StoreHub } from './store-hub';
import { TestKind, type TestKindOptions } from './store-kind';
import { daemon, enrolledState, ENROLLED, scratch, type DaemonOptions } from './store-rig';

export const DAY_MS = 86_400_000;
const session = (n: number) => `5eed0000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
/** A sheet's storage session, the session that keeps it now (the owner's) and one the other member owns. */
export const [STORAGE, KEPT, CLAIMED] = [session(0x501), session(0x502), session(0x503)];
export { SIGNER_OTHER, SIGNER_OWNER };

/** The machine, as its press check reads it. */
export type Machine = {
  head: SignedOrgState;
  certificates: Certificates;
  tooOld: boolean;
  readOnly: boolean;
  /** The clock is the press's signing time and a second, plus the time the test has run, plus `offset`. */
  offset: number;
  rights: Record<string, Right[]>;
  sessions: Map<string, SessionRecord>;
  sheets: Map<string, SheetRecordOf>;
  bindingsReady: boolean;
};

let signer: StoreSigner | null = null;
/** The signer, made once a suite (its keys take a moment). */
export async function storeSigner(): Promise<StoreSigner> {
  return (signer ??= await StoreSigner.make());
}

/** The head with `device` dropped from its member: a later version. */
export function without(head: SignedOrgState, device: string): SignedOrgState {
  const state = structuredClone(head.state);
  for (const member of state.members) member.devices = member.devices.filter((d) => d.id !== device);
  return { state: { ...state, version: state.version + 1 }, sigs: [] };
}

let keys = 0;
/** A key a press or a line may carry: a word with a number. */
export const nextKey = (word: string) => `${word}-${String(++keys).padStart(4, '0')}`;

/**
 * A machine enrolled with the hub's double, its kind and its press check; `start` is one daemon over that state. The kind
 * is the test's (`TestKind`, made with `options.kind`) unless `options.make` makes another, given the world's root. The
 * test's kind's signature is the last, so `Parameters<typeof pressWorld>` reads it.
 */
export function pressWorld<K extends StoreKind>(cleanups: Array<() => void | Promise<void>>, options: { make: (root: string) => K }): ReturnType<typeof world<K>>;
export function pressWorld(cleanups: Array<() => void | Promise<void>>, options?: { kind?: TestKindOptions }): ReturnType<typeof world<TestKind>>;
export function pressWorld(cleanups: Array<() => void | Promise<void>>, options: { kind?: TestKindOptions; make?: (root: string) => StoreKind } = {}) {
  return world(cleanups, options.make ?? ((root) => new TestKind(join(root, 'kind'), options.kind)));
}

async function world<K extends StoreKind>(cleanups: Array<() => void | Promise<void>>, make: (root: string) => K) {
  const s = await storeSigner();
  const root = scratch(cleanups as Array<() => void>, 'maws-store-press-');
  const stateDir = join(root, 'endpoint');
  await enrolledState(stateDir, ENROLLED);
  const hub = new StoreHub();
  const kind = make(root);
  const began = Date.now();
  const m: Machine = {
    head: { state: s.state, sigs: [] },
    certificates: NO_CERTIFICATES,
    tooOld: false,
    readOnly: false,
    offset: 0,
    rights: { [SIGNER_OWNER]: ['spawn', 'shell', 'machine-admin'] },
    sessions: new Map<string, SessionRecord>([
      [KEPT, { lane: 'A', session: KEPT, owners: [SIGNER_OWNER] }],
      [CLAIMED, { lane: 'A', session: CLAIMED, owners: [SIGNER_OTHER] }],
    ]),
    // the conversation stored under STORAGE moved twice; the machine's record says KEPT keeps it now
    sheets: new Map<string, SheetRecordOf>([[STORAGE, { storage: STORAGE, keeper: KEPT, keeperGen: 2 }]]),
    bindingsReady: true,
  };
  const now = () => Date.parse(SIGNER_NOW) + 1_000 + (Date.now() - began) + m.offset;
  const records = { record: (target: SessionTarget) => (target.lane === 'A' ? (m.sessions.get(target.session) ?? null) : null), onChange: () => () => {} };
  const dispatch: AuthorizeContext['dispatch'] = async (owner, name): Promise<HostResponse> =>
    owner === 'machine' && name === 'sheet.session' ? { t: 'res', id: '0', ok: true, value: { placement: null } } : { t: 'res', id: '0', ok: false, error: { code: 'internal', message: 'no index' } };
  const authorizer = new Authorizer({
    ref: () => s.machine,
    org: () => ({ head: m.head.state, certificates: m.certificates, tooOld: m.tooOld }),
    rights: async (member) => m.rights[member] ?? [],
    policy: () => ({ read_only: m.readOnly, ceiling: 'settings' }),
    settingsMode: () => 'default',
    records,
    checkouts: { known: () => false },
    dispatch,
    log: () => {},
    webauthn: { origin: () => null, counter: () => 0, setCounter: () => {} },
  });
  const ranks = (member: string) => authorizer.ranks(member, now());
  const logs: string[] = [];
  const check = (link: PressCheckContext['link']): PressCheckContext => ({
    ref: () => s.machine,
    org: () => ({ head: m.head, certificates: m.certificates, tooOld: m.tooOld }),
    link,
    readOnly: () => m.readOnly,
    ranks,
    sheet: { ranks, dispatch, bindings: { ready: () => m.bindingsReady, of: () => null, record: (id) => m.sheets.get(id) ?? null }, records },
    kind: (name) => (name === kind.name ? kind : null),
    now,
    log: (line) => void logs.push(line),
  });
  const readOnly = {
    get value() {
      return m.readOnly;
    },
    set value(on: boolean) {
      m.readOnly = on;
    },
  };
  const start = (opts: DaemonOptions = {}) => {
    const d = daemon(stateDir, hub, [kind], { check, now, readOnly, ...opts });
    cleanups.push(() => d.stop());
    return d;
  };
  /** The time a press is recorded at the hub: in the order of the calls, a millisecond apart. */
  let recorded = Date.parse(SIGNER_NOW);
  const at = () => new Date((recorded += 1)).toISOString();
  /**
   * A press of the owner's Mac on the kind's record `t1` (revision 1), with `fields` laid over it, recorded at the hub;
   * `line`: fields of its one line. Signed by `key` (the Mac's channel unless given).
   */
  const sign = (fields: Partial<UnsignedPress> = {}, line: Record<string, unknown> = {}, key = s.keys.macChannel): Promise<Press> =>
    s.native({ key: nextKey('press-key'), kind: kind.name, record: 't1', bytes: [], lines: [{ key: nextKey('line-key'), act: 'done', revision: 1, ...line }], ...fields }, key);
  /** Any press object recorded at the hub as it is, a press out of shape among them. */
  const put = (press: unknown): void => void hub.record({ press: press as Press, recorded: at() });
  const press = async (fields: Partial<UnsignedPress> = {}, line: Record<string, unknown> = {}, key = s.keys.macChannel): Promise<Press> => {
    const signed = await sign(fields, line, key);
    put(signed);
    return signed;
  };
  /** The same from the other member's Mac, who is listed and owns neither the machine nor the record's keeper. */
  const byOther = (fields: Partial<UnsignedPress> = {}) => press({ member: SIGNER_OTHER, device: 'dev-other-mac', ...fields }, {}, s.keys.otherChannel);
  /** What became of the press under `key`. */
  const fate = (key: string): PressFate | undefined => hub.fates().find((f) => f.key === key);
  return { signer: s, root, stateDir, hub, kind, m, now, logs, start, sign, put, press, byOther, at, fate };
}

/** A press's fate, answered. */
export const answered = (fate: PressFate | undefined): boolean => fate?.state === 'answered';
