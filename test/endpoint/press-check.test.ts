// The press check (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, M2; acceptance 6, 7's last sentence
// for one judgment and its step, and 11): `judgePress` over StoreSigner's org, with the real authorizer's ranks and the
// sheet's own standing step. Nothing here calls a door: a kind's `stage`, `known` and `door` are counted only to show
// that the check never reaches them. Fleet View's FV2 (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md,
// F9 and M3): a press aimed at a thread, judged by the channel's own standing over the machine's threads as the
// reader fills them (a stand-in here) and the endpoint's records. The hosted store's H5
// (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, MS11 and M4): a reply aimed at one who may converse
// with a session, judged by the converse standing on the endpoint's own record of the session the press names.
import { NO_CERTIFICATES, STORE_PRESS_MAX_AGE_MS, type Certificates, type HandedPress, type OrgState, type Press, type Right, type SignedOrgState } from 'org-protocol';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { HostResponse } from '@shared/ipc/host-protocol';
import { SIGNER_NOW, SIGNER_OTHER, SIGNER_OWNER, StoreSigner } from '../../apps/org-protocol/test-support/store-signer.ts';
import { Authorizer, type AuthorizeContext } from '../../src/endpoint/authorize';
import { ChannelUnavailable, type ThreadSource } from '../../src/endpoint/channel-standing';
import type { ConverseStandingContext } from '../../src/endpoint/converse-standing';
import { judgePress, type PressCheckContext, type PressHeld, type PressJudged } from '../../src/endpoint/press-check';
import type { SessionRecord, SessionTarget } from '../../src/endpoint/sources';
import type { KindAdmit, PressTarget, StoreKind } from '../../src/endpoint/store/kind';
import { STORE_TIMING } from '../../src/endpoint/store/timing';
import type { SheetRecordOf } from '../../src/endpoint/targets';

const DAY_MS = 86_400_000;
const NOW = Date.parse(SIGNER_NOW) + 1_000;
const iso = (ms: number) => new Date(ms).toISOString();
const session = (n: number) => `5eed0000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
/** A sheet's storage session, and two sessions that each kept it in turn: the owner owns KEPT, the other member CLAIMED. */
const [STORAGE, KEPT, CLAIMED, ALSO] = [session(0x501), session(0x502), session(0x503), session(0x504)];
/** A thread of this machine's listing, and one session no record of the endpoint's names. */
const THREAD = '7d000000-0000-4000-8000-000000000001';
const UNHELD = session(0x505);

/**
 * The machine's threads as the reader fills them (`ThreadSource`): its listing by thread, whether sminos is linked and
 * the listing readable, and a generation that stands for N and the listing `of` answers from.
 */
class Threads implements ThreadSource {
  rows = new Map<string, string>([[THREAD, KEPT]]);
  linked = true;
  readable = true;
  generation = 1;
  asks = 0;
  onAsk: (count: number) => void = () => {};
  async ask(): Promise<void> {
    this.onAsk(++this.asks);
    if (!this.linked) throw new ChannelUnavailable('not-linked');
    if (!this.readable) throw new ChannelUnavailable('failed');
  }
  mark(): string | null {
    return this.linked ? `mark-${this.generation}` : null;
  }
  of(thread: string): { session: string } | null {
    const session = this.linked ? this.rows.get(thread) : undefined;
    return session === undefined ? null : { session };
  }
}

/** An admission whose `stands` is an ordinary method reading `this`, as a kind may write it: called off its object, it throws. */
class Admission {
  readonly ok = true;
  constructor(
    readonly target: PressTarget,
    private readonly kind: CheckKind,
    private readonly version: number,
  ) {}
  stands(): boolean {
    return this.kind.on && this.kind.version === this.version;
  }
}

/** A kind made for the check: it names a target and counts what is called. Its door is never reached here. */
class CheckKind implements StoreKind {
  readonly form = 'whole' as const;
  on = true;
  /** Its door is older than a press needs; `detail` the word its refusal gives. */
  oldDoor: { detail?: string } | null = null;
  busy = false;
  /** The word its `admit` waits with. */
  busyWord = 'busy';
  throws = false;
  /** Bumped to make a kind's `stands()` turn false with the switch still on. */
  version = 1;
  readonly calls: string[] = [];
  onAdmit: (press: Press) => void = () => {};

  constructor(
    readonly name: string,
    public aim: (press: Press) => PressTarget,
  ) {}

  async stamp(): Promise<string | null> {
    return null;
  }
  watch(): () => void {
    return () => {};
  }
  async read(): Promise<null> {
    return null;
  }
  stub(): { title: string; state: string } {
    return { title: '', state: '' };
  }
  async open(): Promise<null> {
    return null;
  }
  async admit(press: Press): Promise<KindAdmit> {
    this.calls.push('admit');
    this.onAdmit(press);
    if (this.throws) throw new Error('a secret the log must not carry');
    if (!this.on) return { ok: false, refusal: 'switched-off' };
    if (this.oldDoor !== null) return { ok: false, refusal: 'old-door', ...this.oldDoor };
    if (this.busy) return { ok: false, wait: this.busyWord };
    return new Admission(this.aim(press), this, this.version);
  }
  async stage(): Promise<{ ok: true }> {
    this.calls.push('stage');
    return { ok: true };
  }
  async known(): Promise<null> {
    this.calls.push('known');
    return null;
  }
  async door(): Promise<{ is: 'wait'; why: string }> {
    this.calls.push('door');
    return { is: 'wait', why: 'never reached' };
  }
}

/** The machine, its org's state as the endpoint holds it, its link, its settings, its sessions and its sheets, all mutable. */
type World = {
  signer: StoreSigner;
  head: SignedOrgState;
  certificates: Certificates;
  tooOld: boolean;
  link: { epoch: number; fresh: boolean; sites: readonly string[] } | null;
  readOnly: boolean;
  /** The grant ledger's identity, which the authorizer's stamp holds: a new object is a ledger changed. */
  ledger: object;
  rights: Record<string, Right[]>;
  now: number;
  kinds: Map<string, CheckKind>;
  /** Lane A records by session (sminos's), which a sheet's keeper is placed and owned by. */
  sessions: Map<string, SessionRecord>;
  /** The sheet service's records by any session that has a role on them. */
  sheets: Map<string, SheetRecordOf>;
  bindingsReady: boolean;
  spineUp: boolean;
  /** Called at each read of the ranks, counted, before the authorizer reads them. */
  onRanks: (count: number) => void;
  logs: string[];
  ctx: PressCheckContext;
  machine: CheckKind;
  sheet: CheckKind;
  channel: CheckKind;
  threads: Threads;
  /** Sessions the endpoint holds as lane B (MAWS runs them). */
  laneB: Set<string>;
  /** H5: the `message` kind, whose reply names the session of its one line. */
  converse: CheckKind;
  /** H5: whether sminos's link is whole (`Members.linked()`), and a read of the machine's owners as the endpoint makes it. */
  linked: boolean;
  owners: { members: string[]; generation: number; reads: number; fails: boolean };
};

let signer: StoreSigner;
let w: World;

function headOf(state: OrgState): SignedOrgState {
  return { state, sigs: [] };
}

function world(): World {
  const machine = new CheckKind('task', () => ({ of: 'machine' }));
  const sheet = new CheckKind('sheet', (press) => ({ of: 'sheet', session: press.record ?? '' }));
  // a channel act names its thread and session in its one line; a create needs the machine too, a pin the machine alone
  const channel = new CheckKind('channel', (press) => {
    const line = press.lines[0] as { act?: string; thread?: string; session?: string };
    if (line.act === 'pin' || line.act === 'unpin') return { of: 'machine' };
    return { of: 'channel', thread: line.thread ?? '', session: line.session ?? '', ...(line.act === 'create' ? { machine: true as const } : {}) };
  });
  const converse = new CheckKind('message', (press) => ({ of: 'converse', session: (press.lines[0] as { session?: string }).session ?? '' }));
  let ranksRead = 0;
  const made: Omit<World, 'ctx'> = {
    signer,
    head: headOf(signer.state),
    certificates: NO_CERTIFICATES,
    tooOld: false,
    link: { epoch: 1, fresh: true, sites: signer.sites },
    readOnly: false,
    ledger: {},
    rights: { [SIGNER_OWNER]: ['spawn', 'shell', 'machine-admin'] },
    now: NOW,
    kinds: new Map([
      [machine.name, machine],
      [sheet.name, sheet],
      [channel.name, channel],
      [converse.name, converse],
    ]),
    sessions: new Map<string, SessionRecord>([
      [KEPT, { lane: 'A', session: KEPT, owners: [SIGNER_OWNER] }],
      [CLAIMED, { lane: 'A', session: CLAIMED, owners: [SIGNER_OTHER] }],
      [ALSO, { lane: 'A', session: ALSO, owners: [SIGNER_OWNER] }],
    ]),
    // the conversation stored under STORAGE moved twice; the machine's record says KEPT keeps it now
    sheets: new Map<string, SheetRecordOf>([[STORAGE, { storage: STORAGE, keeper: KEPT, keeperGen: 2 }]]),
    bindingsReady: true,
    spineUp: true,
    onRanks: () => {},
    logs: [],
    machine,
    sheet,
    channel,
    threads: new Threads(),
    laneB: new Set(),
    converse,
    linked: true,
    owners: { members: [SIGNER_OWNER], generation: 1, reads: 0, fails: false },
  };
  const records = {
    record: (target: SessionTarget) => (target.lane === 'A' ? (made.sessions.get(target.session) ?? null) : null),
    onChange: () => () => {},
  };
  const dispatch: AuthorizeContext['dispatch'] = async (owner, name): Promise<HostResponse> =>
    owner === 'machine' && name === 'sheet.session' && made.spineUp ? { t: 'res', id: '0', ok: true, value: { placement: null } } : { t: 'res', id: '0', ok: false, error: { code: 'internal', message: 'The index is unavailable: no session is placed.' } };
  const authorizer = new Authorizer({
    ref: () => signer.machine,
    org: () => ({ head: made.head.state, certificates: made.certificates, tooOld: made.tooOld }),
    rights: async (member) => made.rights[member] ?? [],
    policy: () => ({ read_only: made.readOnly, ceiling: 'settings' }),
    settingsMode: () => 'default',
    records,
    checkouts: { known: () => false },
    dispatch,
    log: () => {},
    webauthn: { origin: () => null, counter: () => 0, setCounter: () => {} },
    stamp: () => made.ledger,
  });
  const ranks = (member: string) => {
    made.onRanks(++ranksRead);
    return authorizer.ranks(member, made.now);
  };
  const ctx: PressCheckContext = {
    ref: () => signer.machine,
    org: () => ({ head: made.head, certificates: made.certificates, tooOld: made.tooOld }),
    link: () => made.link,
    readOnly: () => made.readOnly,
    ranks,
    sheet: { ranks, dispatch, bindings: { ready: () => made.bindingsReady, of: () => null, record: (s) => made.sheets.get(s) ?? null }, records },
    channel: { ranks, threads: made.threads, lane: (s) => (made.laneB.has(s) ? 'B' : made.sessions.has(s) ? 'A' : null) },
    converse: converseOf(made),
    kind: (name) => made.kinds.get(name) ?? null,
    now: () => made.now,
    log: (line) => made.logs.push(line),
  };
  return Object.assign(made, { ctx }); // the same object the closures read, so a test's change is the machine's
}

/** H5: the converse standing's context over the machine: its records either lane, sminos's link, and its owners' read. */
function converseOf(made: Omit<World, 'ctx'>): ConverseStandingContext {
  return {
    machineOwners: () => {
      made.owners.reads += 1;
      const generation = made.owners.generation;
      const members = made.owners.members;
      return { owners: made.owners.fails ? Promise.reject(new Error('no head')) : Promise.resolve(members), stands: () => made.owners.generation === generation };
    },
    records: {
      recordOf: (s) => {
        const held = made.sessions.get(s);
        return held === undefined ? null : made.laneB.has(s) ? { ...held, lane: 'B' } : held;
      },
      linked: () => made.linked,
    },
  };
}

const handed = (press: unknown): HandedPress => ({ press: press as HandedPress['press'], recorded: SIGNER_NOW });
const judge = (press: unknown): Promise<PressJudged> => judgePress(handed(press), w.ctx);

/** The step of a judgment that holds, run to its end: its continuation as well, where the standing was prepared again. */
async function stepOf(judged: PressJudged): Promise<PressHeld> {
  if (!judged.ok) throw new Error(`the judgment did not hold: ${JSON.stringify(judged)}`);
  const held = judged.step();
  return held instanceof Promise ? (await held)() : held;
}

/** A press of the owner's Mac on the machine's kind, or (`sheet`) on the sheet stored under STORAGE, shown its first keeper. */
const onMachine = (fields: Partial<Press> = {}) => signer.native({ kind: 'task', ...fields });
const onSheet = (fields: Partial<Press> = {}) => signer.native({ kind: 'sheet', record: STORAGE, bound: { keeper: STORAGE, keeperGen: 0 }, ...fields });
/** The same press from the other member's Mac, who is listed and owns neither the machine nor the record's keeper. */
const byOther = (fields: Partial<Press> = {}) => signer.native({ member: SIGNER_OTHER, device: 'dev-other-mac', ...fields }, signer.keys.otherChannel);
/** A channel act on THREAD, shown the session `shown` (KEPT unless given): one line, no record, no bound. */
const act = (what: string, fields: Partial<Press> = {}, line: Record<string, unknown> = {}) => ({
  kind: 'channel',
  record: null,
  bound: null,
  lines: [{ key: 'c4a70000-0000-4000-8000-000000000001', v: 1, act: what, channel: 'c0ffee00-0000-8000-8000-000000000001', thread: THREAD, session: KEPT, ...line }],
  ...fields,
});
const onThread = (what = 'add', fields: Partial<Press> = {}, line: Record<string, unknown> = {}) => signer.native(act(what, fields, line));
const onThreadByOther = (what = 'add', line: Record<string, unknown> = {}) => byOther(act(what, {}, line));
/** H5: a reply to `to` (KEPT unless given): one line, no record, no bound. */
const reply = (to = KEPT, fields: Partial<Press> = {}) => ({ kind: 'message', record: null, bound: null, lines: [{ key: 'd0e50000-0000-4000-8000-000000000001', v: 1, act: 'reply', session: to, text: 'go on' }], ...fields });
const onSession = (to = KEPT, fields: Partial<Press> = {}) => signer.native(reply(to, fields));
const onSessionByOther = (to = KEPT) => byOther(reply(to));

const without = (device: string): SignedOrgState => {
  const state = structuredClone(signer.state);
  for (const member of state.members) member.devices = member.devices.filter((d) => d.id !== device);
  return headOf({ ...state, version: state.version + 1 });
};

/** Nothing past the check was called on any kind. */
const neverPastTheCheck = () => {
  for (const kind of w.kinds.values()) expect(kind.calls.filter((c) => c !== 'admit')).toEqual([]);
};

beforeAll(async () => {
  signer = await StoreSigner.make();
});
beforeEach(() => {
  w = world();
});

describe('a press that may reach its door', () => {
  it('holds on the machine for its owner, and on a sheet for the owner of the record’s keeper, with the pair judged', async () => {
    const onIt = await judge(await onMachine());
    expect(onIt).toMatchObject({ ok: true, kind: w.machine });
    expect(await stepOf(onIt)).toEqual({ is: 'holds' });
    const sheet = await judge(await onSheet());
    const held = await stepOf(sheet);
    // shown its first keeper before two moves: judged on the keeper the machine's record names now, and given that pair
    expect(held).toMatchObject({ is: 'holds', kept: { keeper: KEPT, keeperGen: 2 } });
    expect(held.is === 'holds' && typeof held.standing).toBe('function');
    neverPastTheCheck();
  });

  it('takes a certified press only where `sites` names its passkey’s relying party; with none, only a native device’s', async () => {
    expect(await stepOf(await judge(await signer.certified()))).toEqual({ is: 'holds' });
    // the phone's passkey was made on the hub's own host, which certifies nothing
    expect(await judge(await signer.certified({ device: 'dev-phone' }, await signer.certify(undefined, { by: 'phone' })))).toEqual({ ok: false, refusal: 'not-proven', detail: 'origin' });
    w.link = { epoch: 1, fresh: true, sites: [] };
    expect(await judge(await signer.certified())).toEqual({ ok: false, refusal: 'not-proven', detail: 'origin' });
    expect(await stepOf(await judge(await onMachine()))).toEqual({ is: 'holds' });
  });
});

describe('refused before the door, each with its reason (acceptance 6)', () => {
  it('refuses each with the reason written beside it, and calls no stage, known or door', async () => {
    const press = await onMachine();
    const cases: Array<[string, () => Promise<unknown>, PressJudged]> = [
      ['a signature over other bytes', async () => ({ ...press, lines: [{ ...press.lines[0], text: 'other words' }] }), { ok: false, refusal: 'not-proven', detail: 'bad-signature' }],
      [
        'a device the head no longer lists',
        async () => {
          w.head = without('dev-mac');
          return press;
        },
        { ok: false, refusal: 'not-proven', detail: 'not-listed' },
      ],
      ['a listed member who owns neither the machine', () => byOther(), { ok: false, refusal: 'not-theirs', detail: 'machine' }],
      ['nor the session', () => byOther({ kind: 'sheet', record: STORAGE }), { ok: false, refusal: 'not-theirs', detail: 'sheet' }],
      [
        'a read-only machine',
        async () => {
          w.readOnly = true;
          return press;
        },
        { ok: false, refusal: 'read-only' },
      ],
      ['signed 31 days ago', () => onMachine({ signed: iso(NOW - 31 * DAY_MS) }), { ok: false, refusal: 'too-old' }],
      ['another machine’s ref', () => onMachine({ machine: 'mref-store-0000002' }), { ok: false, refusal: 'not-here' }],
      ['a kind the machine was not given', () => onMachine({ kind: 'reply' }), { ok: false, refusal: 'switched-off', detail: 'not-given' }],
      [
        'a kind that says it is off',
        async () => {
          w.machine.on = false;
          return press;
        },
        { ok: false, refusal: 'switched-off' },
      ],
      [
        'a kind whose door is older than the press needs',
        async () => {
          w.machine.oldDoor = { detail: 'set-2' };
          return press;
        },
        { ok: false, refusal: 'old-door', detail: 'set-2' },
      ],
      ['a press out of shape', async () => ({ key: press.key }), { ok: false, refusal: 'malformed' }],
    ];
    for (const [name, make, refused] of cases) {
      w = world();
      expect(await judge(await make()), name).toEqual(refused);
      neverPastTheCheck();
    }
  });

  it('refuses a member who holds a grant on the machine and owns it not', async () => {
    w.rights[SIGNER_OTHER] = ['spawn', 'shell', 'machine-admin'];
    expect(await judge(await byOther())).toEqual({ ok: false, refusal: 'not-theirs', detail: 'machine' });
  });

  it('passes a kind’s detail on only where it is a plain word', async () => {
    const press = await onMachine();
    for (const [detail, sent] of [
      ['set-2', 'set-2'],
      ['v1.4.0', 'v1.4.0'],
      ['x'.repeat(64), 'x'.repeat(64)],
      ['x'.repeat(65), undefined],
      ['Set-2', undefined],
      ['needs set 2', undefined],
      [`for ${KEPT}/answers`, undefined],
      ['', undefined],
    ] as const) {
      w.machine.oldDoor = { detail };
      expect(await judge(press), detail).toEqual(sent === undefined ? { ok: false, refusal: 'old-door' } : { ok: false, refusal: 'old-door', detail: sent });
    }
  });

  it('refuses a sheet target naming no session as malformed', async () => {
    w.sheet.aim = () => ({ of: 'sheet', session: '' });
    expect(await judge(await onSheet())).toEqual({ ok: false, refusal: 'malformed', detail: 'no-session' });
  });

});

describe('a sheet is judged by the sheet’s own step, on the machine’s own record (acceptance 11)', () => {
  it('refuses a press whose bound claims a newer keeper the signer owns, judged on the record’s keeper', async () => {
    // the other member owns CLAIMED and names it the keeper at a generation past the record's: a signer's claim, never judged
    const claim = await byOther({ kind: 'sheet', record: STORAGE, bound: { keeper: CLAIMED, keeperGen: 9 } });
    expect(await judge(claim)).toEqual({ ok: false, refusal: 'not-theirs', detail: 'sheet' });
    neverPastTheCheck();
  });

  it('judges the keeper at the step, and gives the pair the verdict named there', async () => {
    const judged = await judge(await onSheet());
    w.sheets.set(STORAGE, { storage: STORAGE, keeper: ALSO, keeperGen: 3 }); // moved to another session the owner owns
    expect(await stepOf(judged)).toMatchObject({ is: 'holds', kept: { keeper: ALSO, keeperGen: 3 } });
    w.sheets.set(STORAGE, { storage: STORAGE, keeper: CLAIMED, keeperGen: 4 }); // and on to one the owner does not own
    expect(await stepOf(judged)).toEqual({ is: 'refused', refusal: 'not-theirs', detail: 'sheet' });
  });

  it('waits while the sheet cannot be read, and logs an unreadable record once', async () => {
    w.bindingsReady = false;
    expect(await judge(await onSheet())).toEqual({ ok: false, wait: 'sheet-unavailable' });
    w.bindingsReady = true;
    w.spineUp = false; // the preparation cannot ask the index
    expect(await judge(await onSheet())).toEqual({ ok: false, wait: 'sheet-unavailable' });
    w.spineUp = true;
    w.sheets.set(STORAGE, { storage: STORAGE, keeper: STORAGE, keeperGen: 0, unreadable: true });
    expect(await judge(await onSheet())).toEqual({ ok: false, wait: 'sheet-unavailable' });
    expect(await judge(await onSheet())).toEqual({ ok: false, wait: 'sheet-unavailable' });
    expect(w.logs.filter((line) => line.includes('could not be read'))).toHaveLength(1);
    expect(w.logs.join('\n')).not.toContain(STORAGE);
  });
});

describe('nothing before the org’s state is read afresh on the present link (acceptance 7)', () => {
  it('waits, checking nothing, with no link, a link not fresh, no state, or a head over 30 days old', async () => {
    const press = await onMachine();
    const cases: Array<[string, () => void, string]> = [
      ['no link', () => (w.link = null), 'no-link'],
      ['not fresh', () => (w.link = { epoch: 1, fresh: false, sites: signer.sites }), 'not-fresh'],
      ['no state', () => (w.ctx = { ...w.ctx, org: () => null }), 'no-state'],
      ['a head too old', () => (w.tooOld = true), 'state-too-old'],
    ];
    for (const [name, set, why] of cases) {
      w = world();
      set();
      expect(await judge(press), name).toEqual({ ok: false, wait: why });
      expect(w.machine.calls, name).toEqual([]);
    }
  });

  it('waits out a press signed ahead of the clock', async () => {
    expect(await judge(await onMachine({ signed: iso(NOW + 2 * 60_000) }))).toEqual({ ok: false, wait: 'too-new' });
  });

  it('waits on a kind that says wait or fails, logging nothing of its error', async () => {
    w.machine.busy = true;
    // a kind's wait is always the check's own `kind-wait`: the road logs a wait's reason and acts on `moved`
    for (const word of ['busy', 'Waiting on "Lighthouse keeper rota"', 'lighthouse-keeper-rota', 'moved']) {
      w.machine.busyWord = word;
      expect(await judge(await onMachine())).toEqual({ ok: false, wait: 'kind-wait' });
    }
    w.machine.busy = false;
    w.machine.throws = true;
    expect(await judge(await onMachine())).toEqual({ ok: false, wait: 'admit-failed' });
    expect(w.logs.join('\n')).not.toContain('secret');
  });

  it('keeps a refusal judged while the state moved under it from being the answer', async () => {
    w.readOnly = true;
    w.machine.onAdmit = () => (w.head = without('dev-phone')); // a head adopted while the kind admits
    expect(await judge(await onMachine())).toEqual({ ok: false, wait: 'moved' });
  });

  for (const target of ['machine', 'sheet', 'channel', 'converse'] as const) {
    describe(`between a judgment and its step, on a ${target}`, () => {
      const press = () => (target === 'machine' ? onMachine() : target === 'sheet' ? onSheet() : target === 'channel' ? onThread() : onSession());

      it('a state adopted that removes the device: moved, and the press proved again is refused', async () => {
        const p = await press();
        const judged = await judge(p);
        w.head = without('dev-mac');
        expect(await stepOf(judged)).toEqual({ is: 'moved' });
        expect(await judge(p)).toEqual({ ok: false, refusal: 'not-proven', detail: 'not-listed' });
      });

      it('a head adopted that changes nothing of the press, or new certificates: moved', async () => {
        const judged = await judge(await press());
        w.head = headOf(structuredClone(w.head.state));
        expect(await stepOf(judged)).toEqual({ is: 'moved' });
        const again = await judge(await press());
        w.certificates = { certs: [], retirements: [] };
        expect(await stepOf(again)).toEqual({ is: 'moved' });
      });

      it('the read-only setting turned on: refused', async () => {
        const judged = await judge(await press());
        w.readOnly = true;
        expect(await stepOf(judged)).toEqual({ is: 'refused', refusal: 'read-only' });
      });

      it('the kind switched off: moved, and judged again it is switched off', async () => {
        const p = await press();
        const judged = await judge(p);
        w[target].on = false;
        expect(await stepOf(judged)).toEqual({ is: 'moved' });
        expect(await judge(p)).toEqual({ ok: false, refusal: 'switched-off' });
      });

      it('a kind whose admission no longer stands: moved', async () => {
        const judged = await judge(await press());
        w[target].version += 1;
        expect(await stepOf(judged)).toEqual({ is: 'moved' });
      });

      it('the link ended, another named, or its `sites` replaced by an equal list: moved', async () => {
        for (const change of [() => (w.link = null), () => (w.link = { epoch: 2, fresh: true, sites: signer.sites }), () => (w.link = { epoch: 1, fresh: true, sites: [...signer.sites] })]) {
          w.link = { epoch: 1, fresh: true, sites: signer.sites };
          const judged = await judge(await press());
          change();
          expect(await stepOf(judged)).toEqual({ is: 'moved' });
        }
      });

      it('the press passing 30 days: refused too-old', async () => {
        const judged = await judge(await press());
        w.now = Date.parse(SIGNER_NOW) + STORE_PRESS_MAX_AGE_MS + 1;
        expect(await stepOf(judged)).toEqual({ is: 'refused', refusal: 'too-old' });
      });

      it('a judgment older than `judgedMs`, or a clock gone back behind it: moved', async () => {
        const judged = await judge(await press());
        w.now = NOW + STORE_TIMING.judgedMs;
        expect(await stepOf(judged)).toMatchObject({ is: 'holds' });
        w.now = NOW + STORE_TIMING.judgedMs + 1;
        expect(await stepOf(judged)).toEqual({ is: 'moved' });
        w.now = NOW - 1;
        expect(await stepOf(judged)).toEqual({ is: 'moved' });
      });

      it('holds a judgment to the `judgedMs` its context gives, the engine’s timing as resolved', async () => {
        const judged = await judgePress(handed(await press()), { ...w.ctx, judgedMs: 5 });
        w.now = NOW + 5;
        expect(await stepOf(judged)).toMatchObject({ is: 'holds' });
        w.now = NOW + 6;
        expect(await stepOf(judged)).toEqual({ is: 'moved' });
      });
    });
  }

  it('the head growing too old after a judgment, the press within its bounds: moved, and judged again it waits', async () => {
    for (const make of [onMachine, onSheet, onThread, () => onSession()]) {
      w = world();
      const press = await make();
      const judged = await judge(press);
      w.tooOld = true; // the head's age alone: the press is a second old
      expect(await stepOf(judged)).toEqual({ is: 'moved' });
      expect(await judge(press)).toEqual({ ok: false, wait: 'state-too-old' });
    }
  });

  it('hands on the very press whose signature was checked: neither the hub’s object nor the kind can change it', async () => {
    const signed = await onMachine();
    const given = handed(structuredClone(signed));
    const tried: string[] = [];
    w.machine.onAdmit = (press) => {
      // the handed object changed after its check, and the kind normalizing the press it was given in place
      (given.press as unknown as Press).lines[0].text = 'other words';
      for (const change of [() => (press.lines[0].text = 'other words'), () => (press.bytes as string[]).push('0'.repeat(64)), () => (press.member = SIGNER_OTHER)]) {
        try {
          change();
        } catch (error) {
          tried.push((error as Error).name);
        }
      }
    };
    const judged = await judgePress(given, w.ctx);
    if (!judged.ok) throw new Error(`the judgment did not hold: ${JSON.stringify(judged)}`);
    expect(tried).toEqual(['TypeError', 'TypeError', 'TypeError']);
    expect(judged.press).toEqual(signed);
    expect(Object.isFrozen(judged.press) && Object.isFrozen(judged.press.lines[0]) && Object.isFrozen(judged.press.sig)).toBe(true);
    expect(judged.press).not.toBe(given.press);
    expect(await stepOf(judged)).toEqual({ is: 'holds' });
  });

  it('refuses as malformed a handed press that cannot be copied as data', async () => {
    const press = await onMachine();
    expect(await judge({ ...press, lines: [{ ...press.lines[0], wake: () => null }] })).toEqual({ ok: false, refusal: 'malformed' });
  });

  it('re-proves everything on the continuation of a standing prepared again: the ledger changed, then read-only', async () => {
    const judged = await judge(await onSheet());
    // the grant ledger changed (the ranks are no longer current, the head the same), and the read-only setting turned on
    // as the standing is prepared again: the ranks read then are current, so only the continuation's own look sees it
    w.ledger = {};
    w.onRanks = () => void (w.readOnly = true);
    if (!judged.ok) throw new Error('the judgment did not hold');
    const first = judged.step();
    if (!(first instanceof Promise)) throw new Error(`the step answered at once: ${JSON.stringify(first)}`);
    expect((await first)()).toEqual({ is: 'refused', refusal: 'read-only' });
  });

  it('holds on the continuation where only the ranks moved, with the step prepared again', async () => {
    const judged = await judge(await onSheet());
    w.ledger = {};
    expect(await stepOf(judged)).toMatchObject({ is: 'holds', kept: { keeper: KEPT, keeperGen: 2 } });
  });
});

describe('a thread is judged by the channel’s standing, on the machine’s own listing and records (F9)', () => {
  it('holds for the owner of the session the listing holds for the thread, and a create only with the machine too', async () => {
    expect(await stepOf(await judge(await onThread('add')))).toEqual({ is: 'holds' });
    expect(await stepOf(await judge(await onThread('retire')))).toEqual({ is: 'holds' });
    expect(await stepOf(await judge(await onThread('create')))).toEqual({ is: 'holds' });
    // the other member owns CLAIMED and not the machine: an add holds, a create does not
    w.threads.rows.set(THREAD, CLAIMED);
    expect(await stepOf(await judge(await onThreadByOther('add', { session: CLAIMED })))).toEqual({ is: 'holds' });
    expect(await judge(await onThreadByOther('create', { session: CLAIMED }))).toEqual({ ok: false, refusal: 'not-theirs', detail: 'channel' });
    neverPastTheCheck();
  });

  it('takes a pin on the machine’s own standing', async () => {
    expect(await stepOf(await judge(await onThread('pin')))).toEqual({ is: 'holds' });
    expect(await judge(await onThreadByOther('pin'))).toEqual({ ok: false, refusal: 'not-theirs', detail: 'machine' });
  });

  it('refuses not-theirs (channel) a member who owns neither, a thread not listed here, a thread now another session’s, and a session MAWS runs', async () => {
    const cases: Array<[string, () => Promise<Press>]> = [
      ['a member who owns neither the session nor the machine', () => onThreadByOther('add')],
      [
        'a thread this machine’s listing does not hold',
        async () => {
          w.threads.rows.clear();
          return onThread('add');
        },
      ],
      [
        'a thread whose row names another session than the one the owner was shown',
        async () => {
          w.threads.rows.set(THREAD, ALSO); // the owner owns ALSO too: the press is about the session it was shown
          return onThread('add');
        },
      ],
      [
        'a session MAWS runs (lane B), a retire of it among them',
        async () => {
          w.laneB.add(KEPT);
          return onThread('retire');
        },
      ],
    ];
    for (const [name, make] of cases) {
      w = world();
      expect(await judge(await make()), name).toEqual({ ok: false, refusal: 'not-theirs', detail: 'channel' });
      neverPastTheCheck();
    }
  });

  it('refuses a target naming no thread or no session as malformed', async () => {
    for (const line of [{ thread: '' }, { session: '' }]) expect(await judge(await onThread('add', {}, line))).toEqual({ ok: false, refusal: 'malformed', detail: 'no-session' });
  });

  it('waits channel-unavailable with no standing given, sminos not linked, the listing unread, or a session the endpoint holds no record of', async () => {
    const cases: Array<[string, () => void]> = [
      ['no standing given', () => (w.ctx = { ...w.ctx, channel: undefined })],
      ['sminos not linked', () => (w.threads.linked = false)],
      ['the listing cannot be read', () => (w.threads.readable = false)],
      ['the listing ahead of the endpoint’s records', () => w.threads.rows.set(THREAD, UNHELD)],
    ];
    for (const [name, set] of cases) {
      w = world();
      set();
      expect(await judge(await onThread('add', {}, name.includes('ahead') ? { session: UNHELD } : {})), name).toEqual({ ok: false, wait: 'channel-unavailable' });
      neverPastTheCheck();
    }
  });

  it('reads the session’s owners as the record is in the step, not as they were judged', async () => {
    const judged = await judge(await onThread('add'));
    w.sessions.set(KEPT, { lane: 'A', session: KEPT, owners: [SIGNER_OTHER] });
    expect(await stepOf(judged)).toEqual({ is: 'refused', refusal: 'not-theirs', detail: 'channel' });
  });

  it('prepares the standing again where the ranks are no longer current, and holds', async () => {
    const judged = await judge(await onThread('add'));
    w.ledger = {};
    if (!judged.ok) throw new Error('the judgment did not hold');
    const first = judged.step();
    expect(first).toBeInstanceOf(Promise);
    expect((await (first as Promise<() => PressHeld>))()).toEqual({ is: 'holds' });
  });

  it('prepares it again where the machine’s sessions moved between the judgment and the step, and judges the thread as it is then', async () => {
    const judged = await judge(await onThread('add'));
    w.threads.generation += 1; // a session came: N moved, ids unchanged
    expect(await stepOf(judged)).toEqual({ is: 'holds' });
    expect(w.threads.asks).toBe(2);
    const again = await judge(await onThread('add'));
    w.threads.generation += 1;
    w.threads.rows.set(THREAD, CLAIMED); // the seat refilled under another owner
    expect(await stepOf(again)).toEqual({ is: 'refused', refusal: 'not-theirs', detail: 'channel' });
  });

  it('never answers from the records a link left behind: a link ended waits, and one that came back is judged again', async () => {
    const judged = await judge(await onThread('add'));
    // sminos's link ends: the records still name the owner, as the link left them, and prove nothing
    w.threads.linked = false;
    expect(await stepOf(judged)).toEqual({ is: 'wait', why: 'channel-unavailable' });
    // the link back, the restatement done, the owner changed meanwhile: every id the same, the mark not
    w.threads.linked = true;
    w.threads.generation += 1;
    w.sessions.set(KEPT, { lane: 'A', session: KEPT, owners: [SIGNER_OTHER] });
    expect(await stepOf(judged)).toEqual({ is: 'refused', refusal: 'not-theirs', detail: 'channel' });
  });

  it('waits where the standing moves again once prepared again', async () => {
    const judged = await judge(await onThread('add'));
    w.threads.mark = () => `mark-${++w.threads.generation}`; // the machine's sessions move at every look
    expect(await stepOf(judged)).toEqual({ is: 'wait', why: 'channel-unavailable' });
    expect(w.threads.asks).toBe(2);
  });

  it('re-proves everything on the continuation of a standing prepared again: read-only turned on meanwhile', async () => {
    const judged = await judge(await onThread('add'));
    w.threads.generation += 1;
    w.threads.onAsk = () => void (w.readOnly = true);
    expect(await stepOf(judged)).toEqual({ is: 'refused', refusal: 'read-only' });
  });
});

describe('a reply is judged by the converse standing, on the endpoint’s own record of the session it names (H5, MS11)', () => {
  /** KEPT's record, as the endpoint holds it, with `fields` laid over it. */
  const kept = (fields: Partial<SessionRecord>) => w.sessions.set(KEPT, { lane: 'A', session: KEPT, owners: [SIGNER_OWNER], ...fields });

  it('holds for the session’s owner, named or by `@machine`, and for a session MAWS runs as for any other', async () => {
    expect(await stepOf(await judge(await onSession()))).toEqual({ is: 'holds' });
    kept({ owners: ['@machine'] });
    expect(await stepOf(await judge(await onSession()))).toEqual({ is: 'holds' });
    w.laneB.add(KEPT);
    expect(await stepOf(await judge(await onSession()))).toEqual({ is: 'holds' });
    neverPastTheCheck();
  });

  it('holds for a share at `converse` or above, and not for one at `view` or `list`', async () => {
    for (const grade of ['converse', 'approve'] as const) {
      w = world();
      kept({ shares: [{ member: SIGNER_OTHER, grade }] });
      expect(await stepOf(await judge(await onSessionByOther())), grade).toEqual({ is: 'holds' });
    }
    for (const grade of ['view', 'list'] as const) {
      w = world();
      kept({ shares: [{ member: SIGNER_OTHER, grade }] });
      expect(await judge(await onSessionByOther()), grade).toEqual({ ok: false, refusal: 'not-theirs', detail: 'session' });
    }
  });

  it('holds for any member on an `org-converse` session, and stops for one with no share once it turns private', async () => {
    kept({ access: 'org-converse' });
    expect(await stepOf(await judge(await onSessionByOther()))).toEqual({ is: 'holds' });
    kept({ access: 'org-view' });
    expect(await judge(await onSessionByOther())).toEqual({ ok: false, refusal: 'not-theirs', detail: 'session' });
    kept({ access: 'private' });
    expect(await judge(await onSessionByOther())).toEqual({ ok: false, refusal: 'not-theirs', detail: 'session' });
    // its owner, and a member with a share, still may converse with it
    expect(await stepOf(await judge(await onSession()))).toEqual({ is: 'holds' });
    kept({ access: 'private', shares: [{ member: SIGNER_OTHER, grade: 'converse' }] });
    expect(await stepOf(await judge(await onSessionByOther()))).toEqual({ is: 'holds' });
  });

  it('refuses not-theirs (session) a session the endpoint holds no record of, a thread’s earlier session among them, and a member who may not converse', async () => {
    expect(await judge(await onSession(UNHELD))).toEqual({ ok: false, refusal: 'not-theirs', detail: 'session' });
    expect(await judge(await onSessionByOther())).toEqual({ ok: false, refusal: 'not-theirs', detail: 'session' });
    neverPastTheCheck();
  });

  it('judges the session the press names and no other: the owner owns ALSO too, and a reply to CLAIMED is refused', async () => {
    expect(await judge(await onSession(CLAIMED))).toEqual({ ok: false, refusal: 'not-theirs', detail: 'session' });
    expect(await stepOf(await judge(await onSession(ALSO)))).toEqual({ is: 'holds' });
  });

  it('refuses a target naming no session as malformed', async () => {
    expect(await judge(await onSession(''))).toEqual({ ok: false, refusal: 'malformed', detail: 'no-session' });
  });

  it('waits session-unavailable with no standing given, the machine’s owners unread, or sminos’s link not whole', async () => {
    const cases: Array<[string, () => void]> = [
      ['no standing given', () => (w.ctx = { ...w.ctx, converse: undefined })],
      ['the owners cannot be read', () => (w.owners.fails = true)],
      ['sminos’s link not whole: the records are what it left behind', () => (w.linked = false)],
    ];
    for (const [name, set] of cases) {
      w = world();
      set();
      expect(await judge(await onSession()), name).toEqual({ ok: false, wait: 'session-unavailable' });
      neverPastTheCheck();
    }
  });

  it('reads the session’s record as it is in the step, not as it was judged', async () => {
    const judged = await judge(await onSession());
    kept({ access: 'private', owners: [SIGNER_OTHER] });
    expect(await stepOf(judged)).toEqual({ is: 'refused', refusal: 'not-theirs', detail: 'session' });
    w = world();
    const again = await judge(await onSession());
    w.sessions.delete(KEPT); // sminos withdrew it
    expect(await stepOf(again)).toEqual({ is: 'refused', refusal: 'not-theirs', detail: 'session' });
  });

  it('prepares the standing again, once, where the owners’ read no longer stands, and judges the session as it is then', async () => {
    const judged = await judge(await onSession());
    w.owners.generation += 1;
    expect(await stepOf(judged)).toEqual({ is: 'holds' });
    expect(w.owners.reads).toBe(2);
    const again = await judge(await onSession());
    w.owners.generation += 1;
    w.owners.members = [SIGNER_OTHER]; // the machine changed hands: `@machine` is the other member's now
    kept({ owners: ['@machine'] });
    expect(await stepOf(again)).toEqual({ is: 'refused', refusal: 'not-theirs', detail: 'session' });
  });

  it('waits where the owners’ read moves again once prepared again, or cannot be read then', async () => {
    const judged = await judge(await onSession());
    w.owners.generation += 1;
    const read = w.ctx.converse!.machineOwners;
    w.ctx.converse!.machineOwners = () => {
      const made = read();
      return { owners: made.owners, stands: () => false }; // the owners move at every look
    };
    expect(await stepOf(judged)).toEqual({ is: 'wait', why: 'session-unavailable' });
    w = world();
    const again = await judge(await onSession());
    w.owners.generation += 1;
    w.owners.fails = true;
    expect(await stepOf(again)).toEqual({ is: 'wait', why: 'session-unavailable' });
  });

  it('never answers from the records a link left behind: a link ended waits', async () => {
    const judged = await judge(await onSession());
    w.linked = false;
    expect(await stepOf(judged)).toEqual({ is: 'wait', why: 'session-unavailable' });
  });
});

describe('MAWS #1074: `holds`, the step asked again where a kind launches', () => {
  /** The judgment, and the pair its step named (a sheet's), as the road hands a door both. */
  async function judgedWith(press: Press): Promise<{ judged: Extract<PressJudged, { ok: true }>; kept: Extract<PressHeld, { is: 'holds' }>['kept'] }> {
    const judged = await judge(press);
    if (!judged.ok) throw new Error(`the judgment did not hold: ${JSON.stringify(judged)}`);
    const held = await stepOf(judged);
    if (held.is !== 'holds') throw new Error(`the step did not hold: ${JSON.stringify(held)}`);
    return { judged, kept: held.kept };
  }

  it('holds while nothing moved, for the machine, a sheet, a thread and a session; not once the link’s `sites` are replaced or the press passed 30 days', async () => {
    for (const make of [onMachine, onSheet, onThread, () => onSession()]) {
      for (const move of [() => (w.link = { epoch: 1, fresh: true, sites: [...signer.sites] }), () => (w.now = Date.parse(SIGNER_NOW) + STORE_PRESS_MAX_AGE_MS + 1)]) {
        w = world();
        const { judged, kept } = await judgedWith(await make());
        expect(judged.holds(kept)).toBe(true);
        move();
        expect(judged.holds(kept)).toBe(false);
      }
    }
  });

  it('for a sheet, holds only on the pair the door was given', async () => {
    const { judged, kept } = await judgedWith(await onSheet());
    expect(kept).toEqual({ keeper: KEPT, keeperGen: 2 });
    expect(judged.holds({ keeper: KEPT, keeperGen: 1 })).toBe(false);
    w.sheets.set(STORAGE, { storage: STORAGE, keeper: KEPT, keeperGen: 3 });
    expect(judged.holds(kept)).toBe(false);
  });

  it('for a session, answers false once the record’s owners or the owners’ read moved, reading nothing again', async () => {
    for (const move of [() => w.sessions.set(KEPT, { lane: 'A', session: KEPT, owners: [SIGNER_OTHER] }), () => (w.owners.generation += 1), () => (w.linked = false)]) {
      w = world();
      const { judged } = await judgedWith(await onSession());
      const reads = w.owners.reads;
      move();
      expect(judged.holds()).toBe(false);
      await Promise.resolve();
      expect(w.owners.reads).toBe(reads);
    }
  });

  it('prepares nothing again: where the ranks moved it answers false, with no read of them', async () => {
    for (const make of [onMachine, onSheet, onThread]) {
      w = world();
      let reads = 0;
      w.onRanks = (count) => void (reads = count);
      const { judged, kept } = await judgedWith(await make());
      const before = reads;
      w.ledger = {};
      expect(judged.holds(kept)).toBe(false);
      await Promise.resolve();
      expect(reads).toBe(before);
    }
  });
});
