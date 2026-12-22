// A reply is a press (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, M4; acceptance 11 and 12 on H2's
// double of the hub, with M4's "What it proves", and acceptance 5's loads): the store's engine as the endpoint builds it,
// given the `message` kind over the endpoint's records (a stand-in here, with shares) and its journal in a real state
// directory, its press check over StoreSigner's org with the real authorizer's ranks and the converse standing, and the
// words door through mawsd's real seam (`wordsDoor`) over a spine stand-in that counts its loads, whose words service
// runs the scripted door (test/support/fake-sminos-cli.mjs) from a login shell that keeps a session's variable.
//
// "Off" is no daemon; "killed" is a daemon stopped while the door's run waits between keeping the reply and printing its
// verdict, the run then ended with nothing printed. What became of a press is read from the double, what the door was
// run with from its log, and what it kept from its `kept.json`.
import { randomUUID } from 'node:crypto';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NO_CERTIFICATES, streamWriter, type PressFate, type Right, type StoreRecord } from 'org-protocol';
import type { HostResponse } from '@shared/ipc/host-protocol';
import { SIGNER_NOW } from '../../apps/org-protocol/test-support/store-signer.ts';
import { Authorizer, type AuthorizeContext } from '../../src/endpoint/authorize';
import { journalFileName, MessageJournal, type HostMessage } from '../../src/endpoint/message/journal';
import { MessageKind } from '../../src/endpoint/message/kind';
import { messagePresses } from '../../src/endpoint/message/press';
import type { PressCheckContext } from '../../src/endpoint/press-check';
import type { SeenWhat } from '../../src/endpoint/rl10/members';
import type { SessionRecord, SessionTarget } from '../../src/endpoint/sources';
import type { DoorContext, KindAdmit, StoreKind } from '../../src/endpoint/store/kind';
import { wordsDoor } from '../../src/mawsd/message-seam';
import type { SpineRoot } from '../../src/services/spine-root';
import { createWordsService } from '../../src/services/words/service';
import { MESSAGE_KEPT_MAX, MESSAGE_KEPT_MS } from '../../src/shared/message-store/records';
import { pressOfProof, type WordsDoor } from '../../src/shared/message-store/reply';
import { answered, nextKey, SIGNER_OTHER, SIGNER_OWNER, storeSigner } from './store-press-rig';
import { StoreHub } from './store-hub';
import { TestKind } from './store-kind';
import { daemon, ENROLLED, enrolledState, scratch, sleep, until } from './store-rig';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const FAKE = join(__dirname, '..', 'support', 'fake-sminos-cli.mjs');
const PARENT = '6d000000-0000-4000-8000-0000000000ee';
const PROJECT = '7a1d2c3b-2222-4222-8222-222222222222';
const MACHINE = 'mini'; // this machine's enrolled name, its sessions' writers' machine part
const TERMINAL = '5e0c1f2a-1111-4111-8111-111111111111'; // a terminal session (lane A), the owner's by `@machine`
const RUN = '6f1d2e3b-4444-4444-8444-444444444444'; // a session MAWS runs (lane B)
const UNHELD = '9a9a9a9a-1111-4222-8333-444455556666'; // a session the endpoint holds no record of: a thread's earlier one
/** Owners past the store's bound, the signer among them: a session they own is not carried (MS12), and the signer may still converse with it. */
const UNCARRIED = [SIGNER_OWNER, ...Array.from({ length: 64 }, (_, i) => (i + 1).toString(16).padStart(32, '0'))];
const GONE_ON = "session 5e0c1f2a: its thread has gone on in another session: reply again from the page, which shows the one it holds now; nothing was written";

/** The endpoint's records (`rl10.members`), either lane, with shares, telling `onSeen` as Members does. */
class Records {
  readonly held = new Map<string, SessionRecord>();
  #linked = false;
  readonly #seen = new Set<(what: SeenWhat) => void>();
  recordOf(session: string): SessionRecord | null {
    return this.held.get(session) ?? null;
  }
  projectOf(session: string): string | null {
    return this.held.has(session) ? PROJECT : null;
  }
  linked(): boolean {
    return this.#linked;
  }
  onSeen(listener: (what: SeenWhat) => void): () => void {
    this.#seen.add(listener);
    return () => this.#seen.delete(listener);
  }
  #tell(what: SeenWhat): void {
    for (const listener of [...this.#seen]) listener(what);
  }
  put(record: SessionRecord): void {
    this.held.set(record.session, record);
    this.#tell('frame');
  }
  /** sminos linked: a restatement opened and done. */
  link(): void {
    this.#linked = false;
    this.#tell('opened');
    this.#linked = true;
    this.#tell('done');
  }
  /** sminos's link ended: what it left behind proves nothing. */
  end(): void {
    this.#linked = false;
    this.#tell('ended');
  }
}

type Run = { args: string[]; stdin: string; parent: string | null };

/** A machine enrolled with the hub's double, its records, the scripted door behind a counted spine; no daemon until `start`. */
async function world(options: { registry?: string } = {}) {
  const s = await storeSigner();
  const root = scratch(cleanups as Array<() => void>, 'maws-message-press-');
  const stateDir = join(root, 'endpoint');
  await enrolledState(stateDir, ENROLLED);
  const hub = new StoreHub();
  const records = new Records();
  records.held.set(TERMINAL, { session: TERMINAL, lane: 'A', owners: ['@machine'] });
  records.held.set(RUN, { session: RUN, lane: 'B', owners: [SIGNER_OWNER] });
  const began = Date.now();
  /** The machine's clock, `skew` ahead of the world's (the hub's double keeps its own). */
  const clock = { skew: 0 };
  const now = () => Date.parse(SIGNER_NOW) + 1_000 + (Date.now() - began) + clock.skew;
  const owners = { value: [SIGNER_OWNER] as readonly string[] };
  const machineOwners = () => ({ owners: Promise.resolve(owners.value), stands: () => true });
  const readOnly = { value: false };

  // the scripted door, launched from a plugin's `bin/sminos`, its files under the world's root
  const plugin = join(root, 'plugin');
  const command = join(plugin, 'bin', 'sminos');
  for (const where of [join(plugin, 'bin'), join(plugin, '.claude-plugin'), join(root, 'sminos')]) mkdirSync(where, { recursive: true });
  writeFileSync(command, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  chmodSync(command, 0o755);
  writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'sminos', version: '1.93.0' }));
  const files = { root, log: join(root, 'runs.jsonl'), knobs: join(root, 'door.json'), barrier: join(root, 'print'), die: join(root, 'die'), kept: join(root, 'sminos', 'words', 'kept.json') };
  writeFileSync(files.barrier, ''); // a run prints at once, unless a test takes the barrier away
  // `registry`: sminos found as an installed MAWS finds it, by the plugin registry, which holds this text
  const registry = (text: string) => {
    mkdirSync(join(root, 'claude', 'plugins'), { recursive: true });
    writeFileSync(join(root, 'claude', 'plugins', 'installed_plugins.json'), text);
    writeFileSync(join(root, 'claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'sminos@market': true } }));
  };
  if (options.registry !== undefined) registry(options.registry);
  const service = createWordsService({
    home: Promise.resolve(join(root, 'sminos')),
    shell: Promise.resolve({ PATH: process.env.PATH ?? '/usr/bin:/bin', FAKE_SMINOS_LOG: files.log, FAKE_SMINOS_DOOR: files.knobs, FAKE_SMINOS_PRINT_BARRIER: files.barrier, FAKE_SMINOS_DIE: files.die, CLAUDE_CODE_SESSION_ID: PARENT }),
    env: options.registry === undefined ? { MAWS_SMINOS_CLI: command } : {},
    configHome: Promise.resolve(join(root, 'claude')),
    locate: options.registry === undefined ? { underTest: true } : { underTest: false, systemRoot: join(root, 'system') },
  });
  cleanups.push(() => service.stop());
  /** The spine, as mawsd's seam loads it: every load counted. `beforeAct` runs as the service is asked to run the door. */
  const spine = { loads: 0, beforeAct: null as (() => void) | null };
  const root_ = {
    words: {
      doorSet: () => service.doorSet(),
      act: (line: string, token: string, stands: () => boolean) => {
        spine.beforeAct?.();
        return service.act(line, token, stands);
      },
      stop: () => {},
    },
  } as unknown as SpineRoot;
  const door: WordsDoor = wordsDoor({
    ensure: (reason) => {
      expect(reason).toBe('event');
      spine.loads += 1;
      return Promise.resolve(root_);
    },
  });

  const rights: Record<string, Right[]> = { [SIGNER_OWNER]: ['spawn', 'shell', 'machine-admin'] };
  const held = { record: (target: SessionTarget) => (records.recordOf(target.session)?.lane === target.lane ? records.recordOf(target.session) : null), onChange: () => () => {} };
  const dispatch: AuthorizeContext['dispatch'] = async (): Promise<HostResponse> => ({ t: 'res', id: '0', ok: false, error: { code: 'internal', message: 'no index' } });
  const authorizer = new Authorizer({
    ref: () => s.machine,
    org: () => ({ head: s.state, certificates: NO_CERTIFICATES, tooOld: false }),
    rights: async (m) => rights[m] ?? [],
    policy: () => ({ read_only: readOnly.value, ceiling: 'settings' }),
    settingsMode: () => 'default',
    records: held,
    checkouts: { known: () => false },
    dispatch,
    log: () => {},
    webauthn: { origin: () => null, counter: () => 0, setCounter: () => {} },
  });
  const ranks = (m: string) => authorizer.ranks(m, now());
  const head = { state: s.state, sigs: [] }; // one object: a head adopted anew is a moved judgment
  const logs: string[] = [];
  const welcome: { value: readonly string[] } = { value: [] };

  /** One daemon: the kind (on, unless `on` says off), the engine and its press check; sminos linked, the hub welcomed. */
  /** `instead`: the daemon is built with this kind alone, and no message kind (a restart where its mark was lost). */
  const start = (options: { on?: boolean; pollMs?: number; instead?: StoreKind } = {}) => {
    let d: ReturnType<typeof daemon> | null = null;
    const kind = new MessageKind({
      on: options.on ?? true,
      door,
      records,
      machineOwners,
      machineName: () => MACHINE,
      journalDir: () => {
        const state = d?.state.current;
        const of = state?.storeOf() ?? null;
        return of === null ? null : state!.messageJournalDir(of);
      },
      removeJournal: () => d?.state.current.removeMessages(),
      hubReads: () => welcome.value.includes('store-waits'),
      now,
      log: (line) => void logs.push(line),
    });
    const check = (link: PressCheckContext['link']): PressCheckContext => ({
      ref: () => s.machine,
      org: () => ({ head, certificates: NO_CERTIFICATES, tooOld: false }),
      link,
      readOnly: () => readOnly.value,
      ranks,
      sheet: { ranks, dispatch, bindings: { ready: () => false, of: () => null, record: () => null }, records: held },
      converse: { machineOwners, records },
      kind: (name) => (options.instead !== undefined ? (name === options.instead.name ? options.instead : null) : name === kind.kind.name ? kind.kind : null),
      now,
      log: (line) => void logs.push(line),
    });
    d = daemon(stateDir, hub, [options.instead ?? kind.kind], { check, now, readOnly, ...(options.pollMs === undefined ? {} : { timing: { pollMs: options.pollMs } }) });
    kind.start();
    const stop = async () => {
      kind.stop();
      await d!.stop();
    };
    cleanups.push(stop);
    const connect = () => {
      welcome.value = hub.welcomeCapabilities();
      kind.hubMoved();
      return d!.connect();
    };
    records.link();
    connect();
    return { d, kind, stop, connect };
  };

  let recorded = Date.parse(SIGNER_NOW);
  /** A reply to `to` (TERMINAL unless given) by the owner's Mac or the other member's, recorded at the hub (at `recordedAt` where given, else a millisecond after the press before it); `over` lays fields over the press. */
  const press = async (to = TERMINAL, by: 'owner' | 'other' = 'owner', over: Record<string, unknown> = {}, recordedAt?: number) => {
    const line = { v: 1, key: randomUUID(), act: 'reply', session: to, text: 'Yes, push it once the tests pass.' };
    const fields = { key: nextKey('reply-key'), kind: 'message', record: null, bound: null, bytes: [], lines: [line], ...over } as Parameters<typeof s.native>[0];
    const signed = by === 'owner' ? await s.native(fields) : await s.native({ ...fields, member: SIGNER_OTHER, device: 'dev-other-mac' }, s.keys.otherChannel);
    const at = new Date(recordedAt ?? (recorded += 1)).toISOString();
    hub.record({ press: signed, recorded: at });
    return { key: signed.key, line, signed, at };
  };
  const fate = (key: string): PressFate | undefined => hub.fates().find((f) => f.key === key);
  const knobs = (k: Record<string, unknown>) => writeFileSync(files.knobs, JSON.stringify(k));
  const runs = (): Run[] => (existsSync(files.log) ? readFileSync(files.log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Run) : []);
  /** The door's runs of a line: `words act` with no `--set`. */
  const acts = () => runs().filter((r) => r.args.join(' ') === 'words act');
  const kept = (): Record<string, { signed: string; verdict: Record<string, unknown> }> => (existsSync(files.kept) ? (JSON.parse(readFileSync(files.kept, 'utf8')) as never) : {});
  /** The registry an installed sminos is read from, naming the scripted door's plugin. */
  const installed = () => registry(JSON.stringify({ version: 2, plugins: { 'sminos@market': [{ scope: 'user', installPath: plugin }] } }));
  return { s, hub, records, owners, readOnly, spine, files, logs, now, clock, start, press, fate, knobs, runs, acts, kept, installed };
}

const receipt = (fate: PressFate | undefined) => (fate !== undefined && 'receipt' in fate ? fate.receipt : undefined);
const refusal = (fate: PressFate | undefined) => (fate !== undefined && 'refusal' in fate ? { refusal: fate.refusal, ...(fate.detail === undefined ? {} : { detail: fate.detail }) } : fate);

describe('acceptance 11: a reply waits, then is applied once', () => {
  it('pressed while the machine is off, it waits; started, the door is run once with the signed line, its `press` added, and its verdict is the receipt word for word', async () => {
    const w = await world();
    const { key, line, signed, at } = await w.press();
    await sleep(50);
    expect(w.fate(key)).toEqual({ key, state: 'waiting' });
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    // the door, run once, with no session variable set, one line on its standard input
    const [run, ...more] = w.acts();
    expect(more).toEqual([]);
    expect(run!.parent).toBeNull();
    expect(run!.stdin.endsWith('\n') && run!.stdin.split('\n').length).toBe(2);
    const written = JSON.parse(run!.stdin) as Record<string, unknown>;
    // the bytes are the signed line with `"v":1` and `press` added, and nothing else changed
    expect(run!.stdin).toBe(`${JSON.stringify({ ...line, press: written.press })}\n`);
    expect(run!.stdin.startsWith('{"v":1,')).toBe(true);
    const added = written.press as { at: string; proof: string };
    expect(Object.keys(added)).toEqual(['at', 'proof']);
    expect(added.at).toBe(at); // the time the hub recorded the press
    expect(pressOfProof(added.proof)).toEqual(signed); // the press the member signed, as judged
    // the door's verdict, as the press's receipt
    expect(receipt(w.fate(key))).toEqual(w.kept()[line.key]!.verdict);
    expect(receipt(w.fate(key))).toMatchObject({ v: 1, key: line.key, act: 'reply', verdict: 'applied', delivery: 'running' });
    expect(Object.keys(w.kept())).toEqual([line.key]);
    expect(w.logs.join('\n')).not.toContain(line.text);
  });

  it.each([
    ['waking', { delivery: 'waking' }, { verdict: 'applied', delivery: 'waking' }],
    ['held for MAWS’s lane', { delivery: 'held', hold: 'lane' }, { verdict: 'applied', delivery: 'held', hold: 'lane' }],
  ])('answers the door’s %s verdict the same way, for the session MAWS runs as for a terminal’s', async (_name, verdict, shown) => {
    const w = await world();
    w.knobs({ wordsVerdict: verdict });
    const terminal = await w.press(TERMINAL);
    const run = await w.press(RUN);
    w.start();
    await until(() => answered(w.fate(terminal.key)) && answered(w.fate(run.key)), 'both presses answered');
    for (const { key, line } of [terminal, run]) {
      expect(receipt(w.fate(key))).toEqual(w.kept()[line.key]!.verdict);
      expect(receipt(w.fate(key))).toMatchObject(shown);
    }
    expect(w.acts()).toHaveLength(2);
  });

  it('killed after the door kept the reply and before it printed: handed again, it is answered with the door’s kept verdict, and the door kept one reply', async () => {
    const w = await world();
    rmSync(w.files.barrier); // the run keeps the reply, then waits to print
    const { key, line } = await w.press();
    const first = w.start();
    await until(() => w.kept()[line.key] !== undefined, 'the reply kept');
    await first.stop();
    writeFileSync(w.files.die, ''); // the run ends with its daemon, having printed nothing
    await until(() => !existsSync(w.files.die), 'the first run ended');
    expect(answered(w.fate(key))).toBe(false);
    writeFileSync(w.files.barrier, '');
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual(w.kept()[line.key]!.verdict);
    expect(Object.keys(w.kept())).toEqual([line.key]);
    const runs = w.acts();
    expect(runs).toHaveLength(2);
    expect(runs[1]!.stdin).toBe(runs[0]!.stdin);
  });
});

describe('acceptance 12: a reply that cannot be applied says why', () => {
  it('refuses not-theirs (session) a member who may not converse with the session, and one the machine holds no record of; the door never run', async () => {
    const w = await world();
    const other = await w.press(TERMINAL, 'other'); // the session is `listed`: the other member reaches it, and may not converse
    const unheld = await w.press(UNHELD);
    w.start();
    await until(() => answered(w.fate(other.key)) && answered(w.fate(unheld.key)), 'both answered');
    expect(refusal(w.fate(other.key))).toEqual({ refusal: 'not-theirs', detail: 'session' });
    expect(refusal(w.fate(unheld.key))).toEqual({ refusal: 'not-theirs', detail: 'session' });
    expect(w.acts()).toEqual([]);
  });

  it('runs the door for a session whose thread goes on between the check and the door, and its kept refusal is the receipt', async () => {
    const w = await world();
    w.knobs({ wordsVerdict: { refused: GONE_ON } });
    const { key, line } = await w.press();
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual({ v: 1, key: line.key, act: 'reply', verdict: 'refused', words: GONE_ON });
    expect(w.kept()[line.key]!.verdict).toEqual(receipt(w.fate(key)));
  });

  it('sends nothing and runs no door for a session whose owners are past the store’s bound, or do not resolve, where the member still may converse; once its owners can be written, it is applied', async () => {
    const w = await world();
    // each of its owners may converse with a session of too many; and with the machine's owners resolving `@machine` to none, a
    // session's owners do not resolve, where a member with a share still may converse with it
    w.owners.value = [];
    w.records.held.set(TERMINAL, { session: TERMINAL, lane: 'A', owners: UNCARRIED });
    w.records.held.set(RUN, { session: RUN, lane: 'B', owners: ['@machine'], shares: [{ member: SIGNER_OTHER, grade: 'converse' }] });
    const own = await w.press(TERMINAL);
    const shared = await w.press(RUN, 'other');
    const d = w.start();
    await until(() => w.logs.filter((l) => l.includes('is not one the store may carry')).length === 2, 'both waits said');
    await sleep(200);
    expect(w.fate(own.key)).toEqual({ key: own.key, state: 'handed' });
    expect(w.fate(shared.key)).toEqual({ key: shared.key, state: 'handed' });
    expect(w.acts()).toEqual([]);
    // each said once, naming the press and nothing of the session
    expect(w.logs.filter((l) => l.includes(own.key))).toHaveLength(1);
    expect(w.logs.join('\n')).not.toContain(TERMINAL);
    w.owners.value = [SIGNER_OWNER];
    w.records.put({ session: TERMINAL, lane: 'A', owners: [SIGNER_OWNER] });
    w.records.put({ session: RUN, lane: 'B', owners: [SIGNER_OWNER], shares: [{ member: SIGNER_OTHER, grade: 'converse' }] });
    d.connect(); // the hub's nudge at the next link
    await until(() => answered(w.fate(own.key)) && answered(w.fate(shared.key)), 'both applied');
    expect(receipt(w.fate(own.key))).toMatchObject({ verdict: 'applied' });
    expect(receipt(w.fate(shared.key))).toMatchObject({ verdict: 'applied' });
  });

  it('applies its owner’s reply to a private session, and refuses another member’s not-theirs', async () => {
    const w = await world();
    w.records.held.set(TERMINAL, { session: TERMINAL, lane: 'A', owners: ['@machine'], access: 'private' });
    const own = await w.press(TERMINAL);
    const theirs = await w.press(TERMINAL, 'other');
    w.start();
    await until(() => answered(w.fate(own.key)) && answered(w.fate(theirs.key)), 'both answered');
    expect(receipt(w.fate(own.key))).toMatchObject({ verdict: 'applied' });
    expect(refusal(w.fate(theirs.key))).toEqual({ refusal: 'not-theirs', detail: 'session' });
    expect(w.acts()).toHaveLength(1);
  });

  it('refuses not-theirs a member whose only leave was the session’s `org-converse` access, once it turned private', async () => {
    const w = await world();
    w.records.held.set(TERMINAL, { session: TERMINAL, lane: 'A', owners: ['@machine'], access: 'org-converse' });
    const before = await w.press(TERMINAL, 'other');
    w.start();
    await until(() => answered(w.fate(before.key)), 'the first answered');
    expect(receipt(w.fate(before.key))).toMatchObject({ verdict: 'applied' });
    const w2 = await world();
    w2.records.held.set(TERMINAL, { session: TERMINAL, lane: 'A', owners: ['@machine'], access: 'private' });
    const after = await w2.press(TERMINAL, 'other');
    w2.start();
    await until(() => answered(w2.fate(after.key)), 'the second answered');
    expect(refusal(w2.fate(after.key))).toEqual({ refusal: 'not-theirs', detail: 'session' });
    expect(w2.acts()).toEqual([]);
  });

  it('refuses read-only on a machine set read-only, switched-off with the switch at 0, and old-door (no-door) at a sminos with no words door', async () => {
    const ro = await world();
    ro.readOnly.value = true;
    const a = await ro.press();
    ro.start();
    const off = await world();
    const b = await off.press();
    off.start({ on: false });
    const old = await world();
    old.knobs({ words: 'none' });
    const c = await old.press();
    old.start();
    await until(() => answered(ro.fate(a.key)) && answered(off.fate(b.key)) && answered(old.fate(c.key)), 'all three answered');
    expect(refusal(ro.fate(a.key))).toEqual({ refusal: 'read-only' });
    expect(refusal(off.fate(b.key))).toEqual({ refusal: 'switched-off' });
    expect(refusal(old.fate(c.key))).toEqual({ refusal: 'old-door', detail: 'no-door' });
    for (const w of [ro, off, old]) expect(w.acts()).toEqual([]);
    expect(off.runs()).toEqual([]); // off, not even the door's set is asked
  });

  it.each([75, 1])('sends no answer for exit %i, and tries the press again', async (exit) => {
    const w = await world();
    w.knobs({ wordsAct: { exit } });
    const { key, line } = await w.press();
    w.start();
    await until(() => w.acts().length >= 2, 'the door run twice');
    expect(w.fate(key)).toEqual({ key, state: 'handed' });
    w.knobs({});
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual(w.kept()[line.key]!.verdict);
  });

  it('refuses malformed a press out of a reply’s shape: a `v` of 2, two lines, a bound', async () => {
    const w = await world();
    const line = (n: number, over: Record<string, unknown> = {}) => ({ v: 1, key: randomUUID(), act: 'reply', session: TERMINAL, text: `reply ${n}`, ...over });
    const v2 = await w.press(TERMINAL, 'owner', { lines: [line(1, { v: 2 })] });
    const two = await w.press(TERMINAL, 'owner', { lines: [line(2), line(3)] });
    const bound = await w.press(TERMINAL, 'owner', { bound: { shown: 1 } });
    w.start();
    await until(() => [v2, two, bound].every((p) => answered(w.fate(p.key))), 'all answered');
    for (const p of [v2, two, bound]) expect(refusal(w.fate(p.key))).toEqual({ refusal: 'malformed' });
    expect(w.runs()).toEqual([]); // admitted nothing, so the door's set was not asked either
  });
});

describe('M4: a reply between its judgment and the door', () => {
  it('launches nothing for a session no longer carried between the judgment and the door’s start, and is applied once it is carried again', async () => {
    const w = await world();
    const { key } = await w.press();
    w.spine.beforeAct = () => {
      w.spine.beforeAct = null;
      w.records.held.set(TERMINAL, { session: TERMINAL, lane: 'A', owners: UNCARRIED });
    };
    const d = w.start();
    await until(() => w.logs.some((l) => l.includes('is not one the store may carry')), 'the wait said');
    expect(w.acts()).toEqual([]);
    expect(w.fate(key)).toEqual({ key, state: 'handed' });
    w.records.put({ session: TERMINAL, lane: 'A', owners: ['@machine'] });
    d.connect();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(w.acts()).toHaveLength(1);
  });

  it('sends no receipt for a session no longer carried once the door ran: the press waits, and the door’s kept verdict is the receipt once it is carried again', async () => {
    const w = await world();
    rmSync(w.files.barrier); // the run keeps the reply, then waits to print
    const { key, line } = await w.press();
    const d = w.start();
    await until(() => w.kept()[line.key] !== undefined, 'the reply kept');
    w.records.held.set(TERMINAL, { session: TERMINAL, lane: 'A', owners: UNCARRIED });
    writeFileSync(w.files.barrier, ''); // the run prints its verdict now, after the launch's look held
    await until(() => w.logs.some((l) => l.includes('is not one the store may carry')), 'the wait said');
    await sleep(200);
    expect(w.fate(key)).toEqual({ key, state: 'handed' });
    expect(w.logs.filter((l) => l.includes(key))).toHaveLength(1);
    expect(w.acts()).toHaveLength(1); // and no try since: not carried, the door is not run
    w.records.put({ session: TERMINAL, lane: 'A', owners: ['@machine'] });
    d.connect();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual(w.kept()[line.key]!.verdict);
    expect(Object.keys(w.kept())).toEqual([line.key]);
    expect(w.acts()).toHaveLength(2);
  });

  it('sends no receipt where sminos’s link ended while the door ran, its old public record still cached; re-linked, the door’s kept verdict is the receipt', async () => {
    const w = await world();
    rmSync(w.files.barrier); // the run keeps the reply, then waits to print
    const { key, line } = await w.press();
    const d = w.start();
    await until(() => w.kept()[line.key] !== undefined, 'the reply kept');
    w.records.end(); // the link drops; the public record stays held, as Members.stop() leaves it
    expect(w.records.recordOf(TERMINAL)?.access).toBeUndefined();
    writeFileSync(w.files.barrier, '');
    await until(() => w.logs.some((l) => l.includes('link is not whole')), 'the wait said');
    await sleep(200);
    expect(w.fate(key)).toEqual({ key, state: 'handed' });
    expect(w.logs.filter((l) => l.includes(key))).toHaveLength(1);
    expect(w.acts()).toHaveLength(1);
    w.records.link();
    d.connect();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual(w.kept()[line.key]!.verdict);
    expect(Object.keys(w.kept())).toEqual([line.key]);
    expect(w.acts()).toHaveLength(2);
  });

  it('waits where the installed sminos cannot be read, never old-door, and is applied once it reads', async () => {
    const w = await world({ registry: '{"version": 2, "plugins": ' }); // a registry torn mid-write
    const { key } = await w.press();
    const d = w.start();
    await sleep(300);
    expect(w.fate(key)).toEqual({ key, state: 'handed' });
    expect(w.runs()).toEqual([]);
    w.installed();
    d.connect();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toMatchObject({ verdict: 'applied', delivery: 'running' });
  });

  it('waits while sminos’s link is not whole, and is applied once it is', async () => {
    const w = await world();
    const { key } = await w.press();
    const d = w.start();
    w.records.end();
    await sleep(200);
    expect(answered(w.fate(key))).toBe(false);
    expect(w.acts()).toEqual([]);
    w.records.link();
    d.connect();
    await until(() => answered(w.fate(key)), 'the press answered');
  });

  it.each([
    ['two lines', (key: string) => `{"v":1,"key":"${key}","act":"reply","verdict":"applied","delivery":"running","words":"a"}\n{"v":1,"key":"${key}","act":"reply","verdict":"applied","delivery":"running","words":"b"}\n`],
    ['a verdict under another key', () => `{"v":1,"key":"d0e50000-0000-4000-8000-0000000000ff","act":"reply","verdict":"applied","delivery":"running","words":"a"}\n`],
  ])('waits on a run that exits 0 with %s, said once', async (_name, stdout) => {
    const w = await world();
    const { key, line } = await w.press();
    w.knobs({ wordsAct: { stdout: stdout(line.key) } });
    w.start();
    await until(() => w.acts().length >= 3, 'the door run three times');
    expect(w.fate(key)).toEqual({ key, state: 'handed' });
    expect(w.logs.filter((l) => l.includes('printed no verdict'))).toEqual([`endpoint: the store's words door printed no verdict of press ${key}'s line (exit 0); it waits`]);
  });

  it('refuses malformed (door) a line the door took for none, exit 2', async () => {
    const w = await world();
    w.knobs({ wordsAct: { exit: 2 } });
    const { key } = await w.press();
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(refusal(w.fate(key))).toEqual({ refusal: 'malformed', detail: 'door' });
  });
});

// MS17: a reply the door applied, journaled before its receipt and sent as a stream of its replier's own.
describe('acceptance 17: a reply’s words are kept, for its replier alone', () => {
  const host = (at: number, seq: number): HostMessage => ({ project: PROJECT, session: TERMINAL, event: { kind: 'message', writer: `${MACHINE}/${TERMINAL}`, seq, text: `Report ${seq}.`, from: 'seat-1', ts: new Date(at - 60_000).toISOString(), src: null } });
  /** The stream a reply to `session` by `member` is kept on: the session's writer for an audience of one. */
  const replyWriter = (session: string, member = SIGNER_OWNER) => streamWriter(`${MACHINE}/${session}`, [member]);
  const replies = (w: Awaited<ReturnType<typeof world>>): StoreRecord[] => w.hub.records('message').map((r) => r.record).filter((r) => 'reply' in r.body);
  /** What `member` would read, by the hub's one rule (desk-hub `audienceOf`): a session's record is the owners its envelope names. */
  const indexOf = (w: Awaited<ReturnType<typeof world>>, member: string) => w.hub.records('message').filter((r) => r.record.envelope.whose.of === 'session' && r.record.envelope.whose.owners.includes(member)).map((r) => r.record);
  const listed = (w: Awaited<ReturnType<typeof world>>) => {
    const list = w.hub.list('message');
    return list?.form === 'streams' ? list.streams.map((st) => st.writer) : [];
  };

  it('journals an applied reply once: its handing again, a daemon started again and a list sent again add none; its record is the replier’s alone', async () => {
    const w = await world();
    w.owners.value = [SIGNER_OWNER, SIGNER_OTHER]; // the session's `@machine` resolves to both owners
    rmSync(w.files.barrier); // the run keeps the reply, then waits to print
    const { key, line, at } = await w.press();
    const first = w.start();
    first.kind.take(host(w.now(), 1), false);
    await until(() => w.kept()[line.key] !== undefined, 'the reply kept by the door');
    await first.stop();
    writeFileSync(w.files.die, ''); // the run ends with its daemon, having printed nothing
    await until(() => !existsSync(w.files.die), 'the first run ended');
    expect(replies(w)).toEqual([]);
    writeFileSync(w.files.barrier, '');
    const second = w.start();
    await until(() => answered(w.fate(key)) && replies(w).length === 1, 'the press answered and its reply on the hub');
    expect(w.acts()).toHaveLength(2); // the door's kept verdict, handed again
    const [kept] = replies(w);
    const writer = replyWriter(TERMINAL);
    expect(kept!.envelope).toEqual({
      v: 1,
      kind: 'message',
      id: `${PROJECT}/${writer}/${Date.parse(at)}`,
      stream: { project: PROJECT, writer, seq: Date.parse(at) },
      whose: { of: 'session', session: TERMINAL, project: PROJECT, owners: [SIGNER_OWNER] },
      lapses: new Date(Date.parse(at) + MESSAGE_KEPT_MS).toISOString(),
      bytes: [],
    });
    expect(kept!.body).toEqual({ v: 1, project: PROJECT, session: TERMINAL, reply: { key, at, text: line.text } });
    // the replier reads it beside the session's message; the session's other owner reads the message and no reply
    expect(indexOf(w, SIGNER_OWNER).map((r) => r.envelope.stream?.writer).sort()).toEqual([`${MACHINE}/${TERMINAL}`, writer].sort());
    expect(indexOf(w, SIGNER_OTHER).map((r) => r.envelope.stream?.writer)).toEqual([`${MACHINE}/${TERMINAL}`]);
    expect(JSON.stringify(indexOf(w, SIGNER_OTHER))).not.toContain(line.text);
    expect(w.logs.join('\n')).not.toContain(line.text);
    // a list sent again, and a daemon started again, add none
    const lists = w.hub.calls('list').length;
    second.connect();
    await until(() => w.hub.calls('list').length > lists, 'a list sent again');
    await second.stop();
    const third = w.start();
    await until(() => w.hub.calls('list').length > lists + 1, 'the next daemon’s list');
    await third.d.idle();
    expect(replies(w)).toHaveLength(1);
    expect(replies(w)[0]).toEqual(kept);
  });

  it('journals none for a refusal at the door, a press refused before the door, or one that waits', async () => {
    const w = await world();
    w.knobs({ wordsVerdict: { refused: GONE_ON } });
    w.records.held.set(RUN, { session: RUN, lane: 'B', owners: UNCARRIED });
    const refused = await w.press(TERMINAL);
    const before = await w.press(TERMINAL, 'other'); // not-theirs: the door is never run
    const waits = await w.press(RUN); // its session not carried, it waits
    const { kind } = w.start();
    kind.take(host(w.now(), 1), false);
    await until(() => answered(w.fate(refused.key)) && answered(w.fate(before.key)), 'both answered');
    await until(() => w.logs.some((l) => l.includes(waits.key)), 'the wait said');
    await until(() => w.hub.records('message').length === 1, 'the message on the hub');
    expect(receipt(w.fate(refused.key))).toMatchObject({ verdict: 'refused' });
    expect(refusal(w.fate(before.key))).toEqual({ refusal: 'not-theirs', detail: 'session' });
    expect(answered(w.fate(waits.key))).toBe(false);
    expect(replies(w)).toEqual([]);
    expect(listed(w)).toEqual([`${MACHINE}/${TERMINAL}`]);
  });

  it('sends the reply stream of a session it does not carry in no list, and sends it again once it is carried', async () => {
    const w = await world();
    const { key } = await w.press();
    w.start();
    await until(() => answered(w.fate(key)) && listed(w).includes(replyWriter(TERMINAL)), 'the reply listed');
    w.records.put({ session: TERMINAL, lane: 'A', owners: UNCARRIED });
    await until(() => !listed(w).includes(replyWriter(TERMINAL)), 'the reply’s stream left out');
    w.records.put({ session: TERMINAL, lane: 'A', owners: ['@machine'] });
    await until(() => listed(w).includes(replyWriter(TERMINAL)), 'the reply’s stream listed again');
    expect(replies(w)).toHaveLength(1);
  });

  it('drops no reply by the project’s bound: a reply recorded between two kept ones, the project full, takes a number the hub does not hold', async () => {
    const w = await world();
    const t = Date.parse(SIGNER_NOW) + 100;
    const keyOf = (r: StoreRecord) => (r.body.reply as { key: string }).key;
    const seqOf = (key: string) => replies(w).find((r) => keyOf(r) === key)?.envelope.stream?.seq;
    // a reply recorded at t journaled first, then one recorded at t - 2 handed later, journaled above it
    const first = w.start();
    const x = await w.press(TERMINAL, 'owner', {}, t);
    first.d.connect();
    await until(() => answered(w.fate(x.key)) && replies(w).length === 1, 'reply X on the hub');
    const y = await w.press(TERMINAL, 'owner', {}, t - 2);
    first.d.connect();
    await until(() => answered(w.fate(y.key)) && replies(w).length === 2, 'reply Y on the hub');
    expect([seqOf(x.key), seqOf(y.key)]).toEqual([t, t + 1]);
    await first.stop();
    // with no daemon, the project fills past its bound with a held-nowhere session's messages, newer than both
    const state = first.d.state.current;
    const dir = state.messageJournalDir(state.storeOf()!);
    const unheld = `${MACHINE}/${UNHELD}`;
    const ts = new Date(t + 10).toISOString();
    const message = (seq: number) => JSON.stringify({ v: 1, project: PROJECT, writer: unheld, seq, session: UNHELD, from: '', text: `Report ${seq}.`, at: ts, src: null, journaled: ts, notice: null });
    appendFileSync(join(dir, journalFileName(PROJECT)), Array.from({ length: MESSAGE_KEPT_MAX }, (_, i) => `${message(i + 1)}\n`).join(''));
    const journal = new MessageJournal({ dir, log: () => {} });
    expect(journal.take({ project: PROJECT, session: UNHELD, event: { kind: 'message', writer: unheld, seq: MESSAGE_KEPT_MAX + 1, text: 'Last.', from: '', ts, src: null } }, false, w.now())).toBe(true);
    expect(journal.replyStreams()[0]!.replies.map((r) => r.key)).toEqual([x.key, y.key]);
    // a reply recorded at t - 1, the project full: taken, above both, and neither is dropped
    const z = await w.press(TERMINAL, 'owner', {}, t - 1);
    w.start();
    await until(() => answered(w.fate(z.key)) && replies(w).length === 3, 'reply Z on the hub');
    expect([seqOf(x.key), seqOf(y.key), seqOf(z.key)]).toEqual([t, t + 1, t + 2]);
    expect(replies(w).find((r) => keyOf(r) === z.key)!.body.reply).toEqual({ key: z.key, at: z.at, text: z.line.text });
  });

  it('numbers a retried press above a reply that lapsed while the hub still holds it, by the stream’s high-water', async () => {
    const w = await world();
    const DAY = 86_400_000;
    const t = Date.parse(SIGNER_NOW) - 9 * DAY;
    const keyOf = (r: StoreRecord) => (r.body.reply as { key: string }).key;
    const seqOf = (key: string) => replies(w).find((r) => keyOf(r) === key)?.envelope.stream?.seq;
    // X recorded at t journaled first; Y recorded twenty days before it, handed later, numbered above it
    const { d } = w.start();
    const x = await w.press(TERMINAL, 'owner', {}, t);
    d.connect();
    await until(() => answered(w.fate(x.key)) && replies(w).length === 1, 'reply X on the hub');
    const y = await w.press(TERMINAL, 'owner', {}, t - 20 * DAY);
    d.connect();
    await until(() => answered(w.fate(y.key)) && replies(w).length === 2, 'reply Y on the hub');
    expect([seqOf(x.key), seqOf(y.key)]).toEqual([t, t + 1]);
    // the machine's clock passes Y's thirty days (X's stand); the hub's double, sent no list since, still holds Y
    w.clock.skew = Date.parse(y.at) + MESSAGE_KEPT_MS - w.now() + 1_000;
    // Z, recorded ten days before X, handed now: above the high-water Y left, never at Y's number
    const z = await w.press(TERMINAL, 'owner', {}, t - 10 * DAY);
    d.connect();
    await until(() => answered(w.fate(z.key)) && replies(w).some((r) => keyOf(r) === z.key), 'reply Z on the hub');
    await until(() => seqOf(y.key) === undefined, 'reply Y gone from the hub');
    expect([seqOf(x.key), seqOf(z.key)]).toEqual([t, t + 2]);
    expect(replies(w).find((r) => keyOf(r) === z.key)!.body.reply).toEqual({ key: z.key, at: z.at, text: z.line.text });
  });

  it('numbers two replies recorded in the same millisecond apart', async () => {
    const w = await world();
    const a = await w.press();
    const b = await w.press(TERMINAL, 'owner', {}, Date.parse(a.at));
    expect(b.at).toBe(a.at);
    w.start();
    await until(() => answered(w.fate(a.key)) && answered(w.fate(b.key)) && replies(w).length === 2, 'both replies on the hub');
    const seqs = replies(w).map((r) => r.envelope.stream!.seq).sort((x, y) => x - y);
    expect(seqs).toEqual([Date.parse(a.at), Date.parse(a.at) + 1]);
  });

  it('waits, with no receipt, where the journal cannot keep the reply, and journals it at the next try', async () => {
    const w = await world();
    const { d, kind } = w.start();
    kind.take(host(w.now(), 1), false);
    await until(() => w.hub.records('message').length === 1, 'the message on the hub');
    const state = d.state.current;
    const file = join(state.messageJournalDir(state.storeOf()!), journalFileName(PROJECT));
    chmodSync(file, 0o400); // the next write to the project's file fails
    const { key, line } = await w.press();
    d.connect();
    await until(() => w.logs.some((l) => l.includes('could not keep its reply')), 'the wait said');
    expect(w.fate(key)).toEqual({ key, state: 'handed' });
    expect(Object.keys(w.kept())).toEqual([line.key]); // the door kept its verdict
    chmodSync(file, 0o600);
    d.connect();
    await until(() => answered(w.fate(key)) && replies(w).length === 1, 'the press answered and its reply on the hub');
    expect(receipt(w.fate(key))).toEqual(w.kept()[line.key]!.verdict);
    expect(w.logs.filter((l) => l.includes('could not keep its reply'))).toHaveLength(1);
  });
});

// The branch review: a receipt queued while its session stops being carried leaves only once it is carried again.
describe('a receipt leaves only while its session is carried', () => {
  const sentAnswers = (w: Awaited<ReturnType<typeof world>>) => w.hub.calls('answers').length;

  it('sends nothing at the retry of a receipt whose first send failed once its session is no longer carried; carried again, it is sent', async () => {
    const w = await world();
    w.hub.fault('answers', 'fail'); // the first send of the answer is answered 503
    const { key, line } = await w.press();
    const { d } = w.start();
    await until(() => w.kept()[line.key] !== undefined && sentAnswers(w) >= 1, 'the receipt sent once, and refused');
    w.records.put({ session: TERMINAL, lane: 'A', owners: UNCARRIED });
    const tried = sentAnswers(w);
    await until(() => d.lines.some((l) => l.includes(`answer to press ${key} is held`)), 'the hold said');
    await sleep(500); // several of the retry's rounds (40 to 200 ms)
    expect(sentAnswers(w)).toBe(tried);
    expect(w.fate(key)).toEqual({ key, state: 'handed' });
    w.records.put({ session: TERMINAL, lane: 'A', owners: ['@machine'] });
    d.connect();
    await until(() => answered(w.fate(key)), 'the receipt sent once the session is carried');
    expect(receipt(w.fate(key))).toEqual(w.kept()[line.key]!.verdict);
    expect(w.acts()).toHaveLength(1); // its door ran once: the answer kept is what left
  });

  it('holds it across a restart: the daemon started again with the session not carried sends nothing, and carried again it is sent', async () => {
    const w = await world();
    w.hub.fault('answers', 'drop'); // the answer never reaches the hub
    const { key, line } = await w.press();
    const first = w.start();
    await until(() => w.kept()[line.key] !== undefined && sentAnswers(w) >= 1, 'the receipt sent once, and lost');
    await first.stop();
    w.records.held.set(TERMINAL, { session: TERMINAL, lane: 'A', owners: UNCARRIED });
    const tried = sentAnswers(w);
    const { d } = w.start();
    await until(() => d.lines.some((l) => l.includes(`answer to press ${key} is held`)), 'the hold said');
    await sleep(500);
    expect(sentAnswers(w)).toBe(tried);
    expect(w.fate(key)).toEqual({ key, state: 'handed' });
    w.records.put({ session: TERMINAL, lane: 'A', owners: ['@machine'] });
    d.connect();
    await until(() => answered(w.fate(key)), 'the receipt sent once the session is carried');
    expect(receipt(w.fate(key))).toEqual(w.kept()[line.key]!.verdict);
    expect(w.acts()).toHaveLength(1);
  });

  it('sends nothing at a restart where the message kind is not built and another kind is on', async () => {
    const w = await world();
    w.hub.fault('answers', 'drop'); // the answer never reaches the hub
    const { key, line } = await w.press();
    const first = w.start();
    await until(() => w.kept()[line.key] !== undefined && sentAnswers(w) >= 1, 'the receipt sent once, and lost');
    await first.stop();
    const tried = sentAnswers(w);
    const other = new TestKind(join(w.files.root, 'other'));
    const { d } = w.start({ instead: other });
    await until(() => d.lines.some((l) => l.includes(`answer to press ${key} is held: its absent kind`)), 'the hold said');
    await sleep(500); // several of the retry's rounds
    expect(sentAnswers(w)).toBe(tried);
    expect(w.fate(key)).toEqual({ key, state: 'handed' });
  });
});

// The branch review: the hub's recorded time is its word, unsigned.
describe('a press the hub says it recorded ahead of the machine’s clock', () => {
  it('waits before anything runs, said once by key, and runs once the clock reaches it', async () => {
    const w = await world();
    const ahead = Date.parse(SIGNER_NOW) + 10 * 60_000; // ten minutes ahead of the machine's clock, past the skew
    const { key } = await w.press(TERMINAL, 'owner', {}, ahead);
    const { d } = w.start();
    await until(() => w.logs.some((l) => l.includes(`${key} waits: the hub says it was recorded later`)), 'the wait said');
    d.connect();
    await sleep(300);
    expect(w.fate(key)).toEqual({ key, state: 'handed' });
    expect(w.acts()).toEqual([]); // the door never run (admit read its set)
    expect(w.logs.filter((l) => l.includes(key))).toHaveLength(1);
    w.clock.skew = ahead - w.now();
    d.connect();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toMatchObject({ verdict: 'applied' });
  });
});

describe('acceptance 5’s loads: only a press loads the spine', () => {
  const host = (at: number, seq: number): HostMessage => ({ project: PROJECT, session: TERMINAL, event: { kind: 'message', writer: `mini/${TERMINAL}`, seq, text: `Report ${seq}. ***Ready?***`, from: 'seat-1', ts: new Date(at - 60_000).toISOString(), src: null } });

  it('a stamp, a read, a reconnect and slow passes over a journal that holds messages load no spine and run no command; a press loads it', async () => {
    const w = await world();
    const { d, kind, connect } = w.start({ pollMs: 40 });
    kind.take(host(w.now(), 1), true);
    kind.take(host(w.now(), 2), true);
    await until(() => w.hub.records('message').length === 2, 'both messages on the hub');
    d.drop();
    connect();
    await sleep(300); // several slow passes
    await d.idle();
    expect(w.spine.loads).toBe(0);
    expect(w.runs()).toEqual([]);
    const { key } = await w.press();
    connect();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(w.spine.loads).toBeGreaterThan(0);
  });

  it('holds the door’s set as read in the stamp, and says it in the status', async () => {
    const w = await world();
    const { d, kind } = w.start();
    kind.take(host(w.now(), 1), true);
    await until(() => w.hub.list('message') !== null, 'the first list');
    expect(w.hub.list('message')!.status.set).toBeNull();
    const { key } = await w.press();
    d.connect();
    await until(() => answered(w.fate(key)), 'the press answered');
    await until(() => w.hub.list('message')!.status.set === 1, 'the list that says the set');
  });
});

// The door's run, mapped (Interfaces, the `door` table), on the kind's presses with a scripted door and the engine's context.
describe('the door’s run, as the kind reads it', () => {
  const SESSION = TERMINAL;
  async function admitted(door: Partial<WordsDoor> = {}) {
    const s = await storeSigner();
    const signed = await s.native({ key: nextKey('reply-key'), kind: 'message', record: null, bound: null, bytes: [], lines: [{ v: 1, key: randomUUID(), act: 'reply', session: SESSION, text: 'go on' }] } as Parameters<typeof s.native>[0]);
    const lines: string[] = [];
    const runs: string[] = [];
    let set: Awaited<ReturnType<WordsDoor['doorSet']>> = { is: 'set', set: 1, acts: ['reply'], token: 'tok-1' };
    const scripted: WordsDoor = { doorSet: async () => set, act: async (line, _token, stands) => (stands() ? (runs.push(line), { started: true, timedOut: false, code: 0, stdout: '' }) : { started: false }), ...door };
    const records = new Records();
    records.held.set(SESSION, { session: SESSION, lane: 'A', owners: ['@machine'] });
    records.link();
    const presses = messagePresses({ on: true, door: scripted, records, machineOwners: () => ({ owners: Promise.resolve([SIGNER_OWNER]), stands: () => true }), journalReply: () => true, setRead: () => {}, now: () => Date.parse('2026-12-04T09:00:12.345Z'), log: (l) => void lines.push(l) });
    const admission = (await presses.admit(signed)) as Extract<KindAdmit, { ok: true }>;
    const ctx: DoorContext = { recorded: '2026-12-04T09:00:12.345Z', files: new Map(), holds: () => true };
    return { signed, presses, admission, ctx, lines, runs, records, setDoor: (next: typeof set) => (set = next) };
  }
  const run = (code: number | null, stdout = '', timedOut = false): WordsDoor['act'] => async () => ({ started: true, timedOut, code, stdout });

  it('names the session its line names as the target, at the token it read', async () => {
    const a = await admitted();
    expect(a.admission).toMatchObject({ ok: true, target: { of: 'converse', session: SESSION } });
    expect(a.admission.stands()).toBe(true);
  });

  it.each([
    ['exit 3', run(3)],
    ['exit 75', run(75)],
    ['exit 1', run(1)],
    ['another exit', run(9)],
    ['no exit code', run(null)],
    ['a timeout', run(null, '', true)],
    ['a run that did not start', async () => ({ started: false }) as const],
  ])('waits on %s', async (_name, act) => {
    const a = await admitted({ act });
    expect(await a.presses.run(a.signed, a.ctx)).toMatchObject({ is: 'wait' });
  });

  it('refuses malformed (door) exit 2', async () => {
    const a = await admitted({ act: run(2) });
    expect(await a.presses.run(a.signed, a.ctx)).toEqual({ is: 'refusal', refusal: 'malformed', detail: 'door' });
  });

  it('runs nothing where the engine’s judgment no longer holds at the launch', async () => {
    const a = await admitted();
    expect(await a.presses.run(a.signed, { ...a.ctx, holds: () => false })).toEqual({ is: 'wait', why: 'not-started' });
    expect(a.runs).toEqual([]);
  });

  it('no longer stands once a later probe reads another sminos; refuses old-door (set-1) for a set without `reply`; waits on a probe that could not be read', async () => {
    const a = await admitted();
    a.setDoor({ is: 'set', set: 1, acts: ['reply'], token: 'tok-2' });
    await a.presses.admit(a.signed);
    expect(a.admission.stands()).toBe(false);
    a.setDoor({ is: 'set', set: 2, acts: ['say'], token: 'tok-3' });
    expect(await a.presses.admit(a.signed)).toEqual({ ok: false, refusal: 'old-door', detail: 'set-1' });
    // a `--set` line naming a set below 1 is no set: the service answers it `unknown` (its own suite), which waits
    a.setDoor({ is: 'unknown' });
    expect(await a.presses.admit(a.signed)).toEqual({ ok: false, wait: 'door-unknown' });
  });

  it('sends no receipt where the session is no longer carried when the run ends, and waits', async () => {
    let drop = () => {};
    const a = await admitted({
      act: async (line) => {
        drop(); // the session no longer carried once the door ran
        const { key } = JSON.parse(line) as { key: string };
        return { started: true, timedOut: false, code: 0, stdout: `${JSON.stringify({ v: 1, key, act: 'reply', verdict: 'applied', delivery: 'running', words: 'recorded' })}\n` };
      },
    });
    drop = () => a.records.held.set(SESSION, { session: SESSION, lane: 'A', owners: UNCARRIED });
    expect(await a.presses.run(a.signed, a.ctx)).toEqual({ is: 'wait', why: 'not-carried' });
    expect(a.lines).toEqual([`endpoint: the store's message press ${a.signed.key} waits: its session is not one the store may carry now`]);
  });

  it('sends no receipt where sminos’s link ended while the door ran, its old public record still held, and waits', async () => {
    let unlink = () => {};
    const a = await admitted({
      act: async (line) => {
        unlink();
        const { key } = JSON.parse(line) as { key: string };
        return { started: true, timedOut: false, code: 0, stdout: `${JSON.stringify({ v: 1, key, act: 'reply', verdict: 'applied', delivery: 'running', words: 'recorded' })}\n` };
      },
    });
    unlink = () => a.records.end(); // the records stay as the link left them: public
    expect(await a.presses.run(a.signed, a.ctx)).toEqual({ is: 'wait', why: 'not-linked' });
    expect(await a.presses.run(a.signed, a.ctx)).toEqual({ is: 'wait', why: 'not-linked' });
    expect(a.lines).toEqual([`endpoint: the store's message press ${a.signed.key} waits: sminos's link is not whole, so whose its session is cannot be told`]);
  });
});
