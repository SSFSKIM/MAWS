// Held words are judged again (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, M5; acceptance 13 on the
// frame rig, but for its last sentence, with M5's "What it proves"): an `Rl10` link served on a real socket, the scripted
// sminos (fake-sminos.ts) on it, whose `member` frames are the records the converse standing reads, and a press check
// context the suite moves (the head, the certificates, the read-only setting, the hub link's freshness and sites, the
// clock). Replies are signed with the protocol's test signer (StoreSigner): the owner's Mac, the other member's Mac and
// the owner's browser, whose key a passkey of the hosted site certified.
//
// A word is what the link writes: over the socket where the link's own part is the point (the welcome, the frames, the
// connection the answer goes to, an ask sent twice), and through `decidePress`, the very function the link is given,
// where the case lies between the judgment and the step that writes the frame. "No answer" is a null judgment, or a
// step that answers null.
import * as fs from 'node:fs';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { NO_CERTIFICATES, type Certificates, type Press, type SignedOrgState, type UnsignedPress } from 'org-protocol';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SIGNER_MACHINE, SIGNER_NOW, SIGNER_ORG, SIGNER_OTHER, SIGNER_OWNER, StoreSigner } from '../../../apps/org-protocol/test-support/store-signer.ts';
import { EndpointPolicy } from '../../../src/endpoint/policy';
import type { HeldWord, PressCheckContext } from '../../../src/endpoint/press-check';
import { Rl10, welcomeCapabilities, PRESS_CAPABILITY, type Rl10Context } from '../../../src/endpoint/rl10/link';
import { ASK_PATTERN, ASK_PROOF_MAX, decidePress, isPressAsk } from '../../../src/endpoint/rl10/press';
import { EndpointState } from '../../../src/endpoint/state/store';
import type { StoreKind } from '../../../src/endpoint/store/kind';
import { OFFERS } from '../../../src/endpoint/offers';
import { proofOf, REPLY_PATTERNS, REPLY_TEXT_MAX } from '../../../src/shared/message-store/reply';
import { bind, FakeSminos, type Frame } from './fake-sminos';

const SET = join(__dirname, '..', '..', '..', 'src', 'shared', 'message-store', 'words', 'set');
const readSet = (path: string): unknown => JSON.parse(readFileSync(join(SET, path), 'utf8'));
const FIXTURE = JSON.parse(readFileSync(join(__dirname, 'press.json'), 'utf8')) as { ask: Frame; answer: Frame };

const DAY_MS = 86_400_000;
const P = '7d2b9c40-1f3e-4a6b-8c5d-9e0f1a2b3c4d';
const S = '22222222-2222-4222-8222-222222222222'; // a terminal session; its record is what each case's member frame says
const UNHELD = '9a9a9a9a-1111-4222-8333-444455556666'; // a session the endpoint holds no record of
const NOT_A_PRESS = 'eyJhIjoxfQ'; // the canonical `{"a":1}`, which decodes and is no press

const dirs: string[] = [];
const closers: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

let signer: StoreSigner;
beforeAll(async () => {
  signer = await StoreSigner.make();
});

let asks = 0;
const askId = () => (++asks).toString(16).padStart(24, '0');
let keys = 0;
const pressKey = () => `reply-${String(++keys).padStart(4, '0')}`;

/** The head with `device` dropped from its member: a later version. */
function without(head: SignedOrgState, device: string): SignedOrgState {
  const state = structuredClone(head.state);
  for (const member of state.members) member.devices = member.devices.filter((d) => d.id !== device);
  return { state: { ...state, version: state.version + 1 }, sigs: [] };
}

/** The machine as the press check reads it, every part of it the suite's to move. */
type Machine = { head: SignedOrgState; certificates: Certificates; tooOld: boolean; readOnly: boolean; link: { epoch: number; fresh: boolean; sites: readonly string[] } | null; offset: number; owners: Promise<readonly string[]> };

/** RL10 served over a scratch state, `press?` answered through `decide` (the press check's, unless given), and a welcomed sminos. */
async function served(options: { decide?: (frame: Record<string, unknown>, check: PressCheckContext) => Promise<(() => HeldWord | null) | null>; kind?: StoreKind } = {}) {
  const s = signer;
  const dir = fs.mkdtempSync(join(tmpdir(), 'rl10p-'));
  fs.chmodSync(dir, 0o700);
  dirs.push(dir);
  const state = EndpointState.open(dir);
  const m: Machine = { head: { state: s.state, sigs: [] }, certificates: NO_CERTIFICATES, tooOld: false, readOnly: false, link: { epoch: 1, fresh: true, sites: s.sites }, offset: 0, owners: Promise.resolve([SIGNER_OWNER]) };
  const began = Date.now();
  const now = () => Date.parse(SIGNER_NOW) + 1_000 + (Date.now() - began) + m.offset;
  const logs: string[] = [];
  const kindAsked = { count: 0 };
  let rl10: Rl10 | null = null;
  const records = { recordOf: (session: string) => rl10!.members.recordOf(session), linked: () => rl10!.members.linked() };
  const check: PressCheckContext = {
    ref: () => s.machine,
    org: () => ({ head: m.head, certificates: m.certificates, tooOld: m.tooOld }),
    link: () => m.link,
    readOnly: () => m.readOnly,
    ranks: () => Promise.reject(new Error('no ranks are asked for held words')),
    sheet: { ranks: () => Promise.reject(new Error('no sheet')), dispatch: () => Promise.reject(new Error('no index')), bindings: { ready: () => false, of: () => null, record: () => null }, records: { record: () => null } },
    converse: { machineOwners: () => ({ owners: m.owners, stands: () => true }), records },
    kind: (name) => {
      kindAsked.count += 1;
      return options.kind?.name === name ? options.kind : null;
    },
    now,
    log: (line) => void logs.push(line),
  };
  const decided: Frame[] = [];
  const decide = options.decide ?? decidePress;
  const ctx: Rl10Context = {
    stateDir: () => dir,
    build: 'press',
    state: () => state,
    head: () => ({ state: m.head.state, certificates: m.certificates }),
    identity: () => ({ org: SIGNER_ORG, hub: 'http://127.0.0.1:1', name: 'mini', ref: SIGNER_MACHINE, enrolled: '2026-12-01T08:00:00.000Z' }),
    key: () => null,
    policy: new EndpointPolicy(() => state),
    hub: { openProject: () => () => {}, send: () => true },
    listings: { report: async () => {}, gone: async () => {}, refresh: async () => {}, listedSessions: () => [] },
    notifier: { pendingSet: () => {}, requestMessage: () => {}, hostMessage: () => {}, forget: () => {} },
    machineOwners: async () => [SIGNER_OWNER],
    dispatch: async () => Promise.reject(new Error('none')),
    press: (frame) => {
      decided.push(frame as Frame);
      return decide(frame, check);
    },
    now: Date.now,
    log: (line) => void logs.push(line),
  };
  rl10 = new Rl10(ctx);
  await rl10.serve();
  closers.push(() => rl10!.unserve());
  const info = JSON.parse(fs.readFileSync(join(dir, 'rl10.json'), 'utf8')) as { socket: string; token: string };
  const open = async () => {
    const sminos = await FakeSminos.open(info.socket);
    closers.push(() => sminos.close());
    sminos.send({ t: 'hello', protocol: { major: 1, minor: 0 }, capabilities: [], token: info.token, sminos: { version: 'press' }, policy: { read_only: false, ceiling: 'settings' } });
    return { sminos, welcome: await sminos.next((f) => f.t === 'welcome', 'the welcome') };
  };
  const { sminos, welcome } = await open();
  const link = rl10;
  /** S's record as sminos states it, with `record` laid over a terminal session the machine's owners own. */
  const member = async (record: Record<string, unknown> = {}) => {
    sminos.send({ t: 'member', session: S, alias: 'seat', project: P, lane: 'A', state: 'idle', cwd: '/w', owners: ['@machine'], ownersProof: [], origin: { kind: 'terminal' }, ...record });
    const said = JSON.stringify([record.access, record.shares ?? []]);
    await expect.poll(() => { const held = link.members.recordOf(S); return held !== null && JSON.stringify([held.access, held.shares ?? []]) === said; }).toBe(true);
  };
  /** sminos's restatement done: the records are whole. */
  const restated = async () => {
    sminos.send({ t: 'restated' });
    await expect.poll(() => link.members.linked()).toBe(true);
  };
  return { s, m, rl10: link, sminos, welcome, open, member, restated, check, logs, decided, kindAsked, now };
}

type World = Awaited<ReturnType<typeof served>>;

/** A reply to S by the owner's Mac (or `by` another signer), with `over` laid over the press and `line` over its one line. */
async function reply(w: World, options: { over?: Partial<UnsignedPress>; line?: Record<string, unknown>; by?: 'owner' | 'other' | 'browser' } = {}): Promise<Press> {
  const line = { v: 1, key: randomUUID(), act: 'reply', session: S, text: 'Yes, push it once the tests pass.', ...options.line };
  const fields = { key: pressKey(), kind: 'message', record: null, bound: null, bytes: [], lines: [line], ...options.over } as Partial<UnsignedPress>;
  if (options.by === 'other') return w.s.native({ member: SIGNER_OTHER, device: 'dev-other-mac', ...fields }, w.s.keys.otherChannel);
  if (options.by === 'browser') return w.s.certified(fields);
  return w.s.native(fields);
}

/** The `press?` sminos sends for `press`: the fixture's ask, bound to the press's own line and proof unless `over` says otherwise. */
function ask(press: Press | null, over: { id?: string; session?: string; key?: string; text?: string; proof?: string } = {}): Frame {
  const line = (press?.lines[0] ?? {}) as { key?: string; text?: string };
  return bind(FIXTURE.ask, {
    id: over.id ?? askId(),
    project: P,
    session: over.session ?? S,
    key: over.key ?? line.key ?? randomUUID(),
    text: over.text ?? line.text ?? 'Yes.',
    at: '2026-12-03T09:00:00.500Z',
    proof: over.proof ?? (press === null ? 'eA' : proofOf(press)),
  }) as Frame;
}

/** The word the link would write for `frame` now: null for no answer. */
async function word(w: World, frame: Frame): Promise<HeldWord | null> {
  const step = await decidePress(frame, w.check);
  return step === null ? null : step();
}

/** A world whose S is the owner's terminal session, its records whole. */
async function ready(options: Parameters<typeof served>[0] = {}, record: Record<string, unknown> = {}): Promise<World> {
  const w = await served(options);
  await w.member(record);
  await w.restated();
  return w;
}

describe('the frames, held to the words set', () => {
  it('copies the set’s `press?` and its three answers: the fixture bound to the example’s values is each example frame', () => {
    const [example, ...answers] = readSet('examples/asks.json') as Frame[];
    const held = example!.reply as Record<string, string>;
    const bindings = { id: example!.id, project: example!.project, session: example!.session, key: held.key, text: held.text, at: held.at, proof: held.proof };
    expect(bind(FIXTURE.ask, bindings)).toEqual(example);
    expect(answers.map((a) => a.verdict)).toEqual(['words', 'peer', 'refuse']);
    for (const answer of answers) expect(bind(FIXTURE.answer, { id: example!.id, verdict: answer.verdict })).toEqual(answer);
  });

  it('reads an ask by the schema’s own patterns and bounds, and takes the example', () => {
    type Def = { pattern?: string; maxLength?: number; minLength?: number };
    const schema = readSet('schema/ask.schema.json') as { $defs: Record<string, Def> };
    expect(ASK_PATTERN.source).toBe(schema.$defs.ask!.pattern);
    expect(REPLY_PATTERNS.uuid.source).toBe(schema.$defs.uuid!.pattern);
    expect(REPLY_PATTERNS.time.source).toBe(schema.$defs.time!.pattern);
    expect(REPLY_PATTERNS.proof.source).toBe(schema.$defs.proof!.pattern);
    expect(ASK_PROOF_MAX).toBe(schema.$defs.proof!.maxLength);
    expect(REPLY_TEXT_MAX).toBe(schema.$defs.text!.maxLength);
    const [example] = readSet('examples/asks.json') as Frame[];
    expect(isPressAsk(example!)).toBe(true);
  });

  it('takes no ask out of shape', () => {
    const [example] = readSet('examples/asks.json') as Array<Frame & { reply: Record<string, unknown> }>;
    const withReply = (over: Record<string, unknown>) => ({ ...example!, reply: { ...example!.reply, ...over } });
    const { proof: _proof, ...noProof } = example!.reply;
    void _proof;
    const cases: Array<[string, Record<string, unknown>]> = [
      ['a field beyond the five', { ...example!, thread: S }],
      ['an id of 23 hex', { ...example!, id: (example!.id as string).slice(1) }],
      ['an empty project', { ...example!, project: '' }],
      ['a session that is no UUID', { ...example!, session: 'seat' }],
      ['a reply without its proof', { ...example!, reply: noProof }],
      ['a reply with a field beyond the four', withReply({ press: {} })],
      ['a key in upper case', withReply({ key: (example!.reply.key as string).toUpperCase() })],
      ['a text of 20,001 characters', withReply({ text: 'x'.repeat(20_001) })],
      ['an empty text', withReply({ text: '' })],
      ['a time with no milliseconds', withReply({ at: '2026-12-04T09:00:12Z' })],
      ['a proof with a space', withReply({ proof: 'ab cd' })],
      ['a proof past its bound', withReply({ proof: 'a'.repeat(ASK_PROOF_MAX + 1) })],
    ];
    for (const [why, frame] of cases) expect(isPressAsk(frame), why).toBe(false);
    expect(isPressAsk(withReply({ text: '😀'.repeat(20_000) })), 'characters are counted as the schema counts them').toBe(true);
  });
});

describe('the welcome', () => {
  it('lists `press` exactly where `press?` is answered', async () => {
    expect(welcomeCapabilities(OFFERS, true)).toEqual([...welcomeCapabilities(OFFERS), PRESS_CAPABILITY]);
    expect(welcomeCapabilities(OFFERS)).not.toContain(PRESS_CAPABILITY);
    const w = await served();
    expect(w.welcome.capabilities).toContain('press');
  });
});

describe('acceptance 13: held words are judged again', () => {
  it('answers each of the set’s three words, as the set frames them, on the connection that asked', async () => {
    const w = await ready();
    const [example, ...answers] = readSet('examples/asks.json') as Frame[];
    const id = example!.id as string;
    // `words`: the owner, who may converse with the session
    w.sminos.send(ask(await reply(w), { id }));
    expect(await w.sminos.next((f) => f.t === 'press', 'the answer')).toEqual(answers[0]);
    // `peer`: the other member, who holds `list` on the private session and no more
    await w.member({ access: 'private', shares: [{ member: SIGNER_OTHER, grade: 'list' }], policyRev: 2 });
    w.sminos.send(ask(await reply(w, { by: 'other' }), { id }));
    expect(await w.sminos.next((f) => f.t === 'press', 'the answer')).toEqual(answers[1]);
    // `refuse`: the same, holding nothing on it
    await w.member({ access: 'private', policyRev: 3 });
    w.sminos.send(ask(await reply(w, { by: 'other' }), { id }));
    expect(await w.sminos.next((f) => f.t === 'press', 'the answer')).toEqual(answers[2]);
    expect(w.kindAsked.count).toBe(0); // no kind is asked: the door's set is no part of it
  });

  it('answers `words` where everything still holds: the owner’s Mac, the owner’s browser, and a member with `converse` on the session', async () => {
    const w = await ready();
    expect(await word(w, ask(await reply(w)))).toBe('words');
    expect(await word(w, ask(await reply(w, { by: 'browser' })))).toBe('words');
    await w.member({ access: 'private', shares: [{ member: SIGNER_OTHER, grade: 'converse' }], policyRev: 2 });
    expect(await word(w, ask(await reply(w, { by: 'other' })))).toBe('words');
    await w.member({ access: 'org-converse', policyRev: 3 });
    expect(await word(w, ask(await reply(w, { by: 'other' })))).toBe('words');
  });

  it('refuses where the member’s device was removed since, or the proof’s signature no longer verifies', async () => {
    const w = await ready();
    const held = await reply(w);
    w.m.head = without(w.m.head, 'dev-mac');
    expect(await word(w, ask(held))).toBe('refuse');
    w.m.head = { state: w.s.state, sigs: [] };
    // a press whose line was changed after it was signed, and asked about as changed
    const signed = await reply(w);
    const changed = { ...signed, lines: [{ ...signed.lines[0]!, text: 'Push it now.' }] } as Press;
    expect(await word(w, ask(changed))).toBe('refuse');
    // a certificate whose passkey's site is no longer one of the hub's
    const certified = await reply(w, { by: 'browser' });
    w.m.link = { epoch: 2, fresh: true, sites: [] };
    expect(await word(w, ask(certified))).toBe('refuse');
  });

  it('refuses a proof whose line names another key, session or text than the ask, or that is no reply though those three are the ask’s', async () => {
    const w = await ready();
    const held = await reply(w);
    expect(await word(w, ask(held, { key: randomUUID() }))).toBe('refuse');
    expect(await word(w, ask(held, { text: 'Push it now.' }))).toBe('refuse');
    await w.sminos.write({ t: 'member', session: UNHELD, alias: 'other-seat', project: P, lane: 'A', state: 'idle', cwd: '/w', owners: ['@machine'], ownersProof: [], origin: { kind: 'terminal' } });
    await expect.poll(() => w.rl10.members.recordOf(UNHELD)).not.toBeNull();
    expect(await word(w, ask(held, { session: UNHELD }))).toBe('refuse');
    const line = (over: Record<string, unknown> = {}) => ({ line: over });
    expect(await word(w, ask(await reply(w, line({ act: 'say' }))))).toBe('refuse'); // another act
    expect(await word(w, ask(await reply(w, { over: { bound: { shown: 'the thread' } } })))).toBe('refuse'); // a bound
    const first = { v: 1, key: randomUUID(), act: 'reply', session: S, text: 'Yes, push it.' };
    const two = await reply(w, { over: { lines: [first, { v: 1, key: randomUUID(), act: 'reply', session: S, text: 'And tag it.' }] } });
    expect(await word(w, ask(two, { key: first.key, text: first.text }))).toBe('refuse'); // a second line
    expect(await word(w, ask(await reply(w, { over: { kind: 'task' } })))).toBe('refuse'); // another kind
  });

  it('refuses on a machine since set read-only, whatever the standing', async () => {
    const w = await ready();
    const held = await reply(w);
    w.m.readOnly = true;
    expect(await word(w, ask(held))).toBe('refuse');
  });

  it('answers `peer` where the member lost the leave to converse and still holds `list` on the session, `refuse` where they hold nothing', async () => {
    const w = await ready({}, { access: 'org-converse', policyRev: 1 });
    const held = await reply(w, { by: 'other' });
    expect(await word(w, ask(held))).toBe('words');
    await w.member({ access: 'private', shares: [{ member: SIGNER_OTHER, grade: 'list' }], policyRev: 2 });
    expect(await word(w, ask(held))).toBe('peer');
    await w.member({ access: 'private', shares: [{ member: SIGNER_OTHER, grade: 'view' }], policyRev: 3 });
    expect(await word(w, ask(held))).toBe('peer');
    await w.member({ access: 'private', policyRev: 4 });
    expect(await word(w, ask(held))).toBe('refuse');
  });

  it('answers nothing while the org’s state was not read afresh on the hub’s link, whatever the proof holds, and answers once it was', async () => {
    const w = await ready();
    const held = await reply(w);
    for (const link of [null, { epoch: 1, fresh: false, sites: w.s.sites }]) {
      w.m.link = link;
      expect(await word(w, ask(held))).toBeNull();
      expect(await word(w, ask(null, { proof: NOT_A_PRESS }))).toBeNull(); // a proof that decodes to no press
      expect(await word(w, ask(null, { proof: 'a.b' }))).toBeNull(); // nor to anything
    }
    w.m.link = { epoch: 2, fresh: true, sites: w.s.sites };
    w.m.tooOld = true;
    expect(await word(w, ask(held))).toBeNull();
    w.m.tooOld = false;
    expect(await word(w, ask(held))).toBe('words');
    expect(await word(w, ask(null, { proof: NOT_A_PRESS }))).toBe('refuse');
    expect(await word(w, ask(null, { proof: 'a.b' }))).toBe('refuse');
  });

  it('answers nothing while sminos’s restatement is open, and nothing for a session the endpoint holds no record of', async () => {
    const w = await served();
    await w.member();
    const held = await reply(w);
    expect(await word(w, ask(held))).toBeNull(); // the records are what a link left behind
    await w.restated();
    expect(await word(w, ask(held))).toBe('words');
    const elsewhere = await reply(w, { line: { session: UNHELD } });
    expect(await word(w, ask(elsewhere, { session: UNHELD }))).toBeNull();
  });

  it('answers nothing for a proof that names another org or machine than this one, whatever its line, nor for one signed ahead of the clock', async () => {
    const w = await ready();
    expect(await word(w, ask(await reply(w, { over: { machine: 'mref-store-0000002' } })))).toBeNull();
    expect(await word(w, ask(await reply(w, { over: { org: 'org-elsewhere' } })))).toBeNull();
    // another machine's, whose line also differs from the ask
    const elsewhere = await reply(w, { over: { machine: 'mref-store-0000002' } });
    expect(await word(w, ask(elsewhere, { text: 'Push it now.' }))).toBeNull();
    expect(await word(w, ask(await reply(w, { over: { signed: new Date(w.now() + DAY_MS).toISOString() } })))).toBeNull();
  });

  it('answers nothing where the machine’s owners cannot be read', async () => {
    const w = await ready();
    const held = await reply(w);
    w.m.owners = Promise.reject(new Error('the head moved'));
    w.m.owners.catch(() => {});
    expect(await word(w, ask(held))).toBeNull();
  });

  it('refuses a press signed thirty-one days ago, and still sends `refuse` at the frame’s writing', async () => {
    const w = await ready();
    const held = await reply(w);
    w.m.offset = 31 * DAY_MS;
    const step = await decidePress(ask(held), w.check);
    expect(step).not.toBeNull();
    w.m.offset += 1_000;
    expect(step!()).toBe('refuse');
  });

  it('changes no answer for an unreadable door: the kind is never asked', async () => {
    const broken = { name: 'message', admit: () => Promise.reject(new Error('sminos words act --set failed')) } as unknown as StoreKind;
    const w = await ready({ kind: broken });
    expect(await word(w, ask(await reply(w)))).toBe('words');
    w.m.readOnly = true;
    expect(await word(w, ask(await reply(w)))).toBe('refuse');
    expect(w.kindAsked.count).toBe(0);
  });
});

describe('acceptance 13: between the judgment and the frame’s writing', () => {
  it('sends no answer where the device was removed, the machine set read-only, or the press’s thirty days passed meanwhile: for `words` and for `peer` alike', async () => {
    const w = await ready({}, { access: 'private', shares: [{ member: SIGNER_OTHER, grade: 'list' }], policyRev: 1 });
    const head = w.m.head; // the very head the judgment read: a step rests on that object
    const edge = () => new Date(w.now() - 30 * DAY_MS + 3_000).toISOString();
    const cases: Array<[string, () => Promise<Press>, () => void, () => void]> = [
      ['the owner’s device removed', () => reply(w), () => void (w.m.head = without(w.m.head, 'dev-mac')), () => void (w.m.head = head)],
      ['the other member’s device removed', () => reply(w, { by: 'other' }), () => void (w.m.head = without(w.m.head, 'dev-other-mac')), () => void (w.m.head = head)],
      ['read-only, for `words`', () => reply(w), () => void (w.m.readOnly = true), () => void (w.m.readOnly = false)],
      ['read-only, for `peer`', () => reply(w, { by: 'other' }), () => void (w.m.readOnly = true), () => void (w.m.readOnly = false)],
      // signed three seconds short of its thirty days, which five seconds pass, well within a judgment's own bound
      ['thirty days, for `words`', () => reply(w, { over: { signed: edge() } }), () => void (w.m.offset = 5_000), () => void (w.m.offset = 0)],
      ['thirty days, for `peer`', () => reply(w, { by: 'other', over: { signed: edge() } }), () => void (w.m.offset = 5_000), () => void (w.m.offset = 0)],
    ];
    for (const [why, sign, move, back] of cases) {
      const frame = ask(await sign());
      const step = await decidePress(frame, w.check);
      expect(step, why).not.toBeNull();
      move();
      expect(step!(), why).toBeNull();
      back();
      expect(step!(), `${why}, moved back`).not.toBeNull();
    }
  });

  it('sends no answer where the session’s record left meanwhile, or sminos’s link ended: for `words`, and for a `refuse` that no standing was asked for', async () => {
    const w = await ready();
    const step = await decidePress(ask(await reply(w)), w.check);
    expect(step!()).toBe('words');
    const undecoded = await decidePress(ask(null, { proof: 'a.b' }), w.check);
    expect(undecoded!()).toBe('refuse');
    w.sminos.send({ t: 'member', session: S, gone: true });
    await expect.poll(() => w.rl10.members.recordOf(S)).toBeNull();
    expect(step!()).toBeNull();
    expect(undecoded!()).toBeNull();
    await w.member();
    const again = await decidePress(ask(await reply(w)), w.check);
    expect(again!()).toBe('words');
    const changed = await reply(w);
    const unproven = await decidePress(ask({ ...changed, lines: [{ ...changed.lines[0]!, text: 'Push it now.' }] } as Press), w.check);
    expect(unproven!()).toBe('refuse');
    w.sminos.close();
    await expect.poll(() => w.rl10.members.linked()).toBe(false);
    expect(again!()).toBeNull();
    expect(unproven!()).toBeNull();
  });

  it('sends no answer where the standing moved meanwhile: the member’s leave to converse lost after `words`', async () => {
    const w = await ready({}, { access: 'org-converse', policyRev: 1 });
    const step = await decidePress(ask(await reply(w, { by: 'other' })), w.check);
    expect(step!()).toBe('words');
    await w.member({ access: 'private', shares: [{ member: SIGNER_OTHER, grade: 'list' }], policyRev: 2 });
    expect(step!()).toBeNull(); // `peer` now, which is another word than the one judged
  });

  it('never sends an answer to a connection that replaced the asking one: the stale step is never called', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const steps = { judged: 0, called: 0 };
    const w = await served({
      decide: async (frame, check) => {
        const step = await decidePress(frame, check);
        if (step === null) return null;
        steps.judged += 1;
        await gate; // after the judgment, which a replacement would leave no whole link to rest on (MAWS #1098)
        return () => ((steps.called += 1), step());
      },
    });
    await w.member();
    await w.restated();
    w.sminos.send(ask(await reply(w)));
    await expect.poll(() => steps.judged).toBe(1);
    // a replacement says its hello while the ask's turn is still held: the server's current connection from then, so the
    // asking one is no longer live, though the replacement's welcome waits for the ask's turn to end
    const opened = w.open();
    await expect.poll(() => w.rl10.connected).toBe(false);
    release();
    const next = await opened;
    expect(next.welcome.capabilities).toContain('press');
    expect(steps).toEqual({ judged: 1, called: 0 });
    expect(w.sminos.received.filter((f) => f.t === 'press')).toEqual([]);
    expect(next.sminos.received.filter((f) => f.t === 'press')).toEqual([]);
  });

  it('judges the same ask sent twice twice, and keeps no word by its key', async () => {
    const w = await ready();
    const frame = ask(await reply(w));
    w.sminos.send(frame);
    expect(await w.sminos.next((f) => f.t === 'press', 'the first answer')).toEqual({ t: 'press', id: frame.id, verdict: 'words' });
    w.m.readOnly = true;
    w.sminos.send(frame);
    expect(await w.sminos.next((f) => f.t === 'press', 'the second answer')).toEqual({ t: 'press', id: frame.id, verdict: 'refuse' });
    expect(w.decided).toHaveLength(2);
  });

  it('answers no ask out of shape, and says so once', async () => {
    const w = await ready();
    const frame = ask(await reply(w));
    w.sminos.send({ ...frame, id: 'ask-1' });
    w.sminos.send({ ...frame, id: 'ask-2' });
    w.sminos.send(frame);
    expect(await w.sminos.next((f) => f.t === 'press', 'the answer to the ask in shape')).toEqual({ t: 'press', id: frame.id, verdict: 'words' });
    expect(w.sminos.received.filter((f) => f.t === 'press')).toHaveLength(1);
    expect(w.logs.filter((line) => line.includes('`press?` out of its shape'))).toHaveLength(1);
  });
});
