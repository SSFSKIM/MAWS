// What the machines said of themselves, as this app holds and keeps it (RW11 H1): which statement stands as live, whose it
// must be to be shown or kept, and what takes it away.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { validateEventPayload } from '@shared/ipc/validate';
import type { MachineRef } from '@shared/machine/ref';
import { MACHINE_RESTART_CAPABILITY, MACHINE_STOPS_CALL } from '@shared/machine/restart';
import { MACHINE_CHECK_CALL, MACHINE_SAYS_CAPABILITY, NEEDS, type MachineFacts, type MachineSays } from '@shared/machine/says';
import { FakeLink, MINI } from '../../../test/lane-b/fake-link';
import { record as sessionRecord } from '../../../test/support/builders';
import type { Bound } from '../keep/binding';
import type { CallResult } from './remote/link';
import { createMachinesSaid, MACHINE_SAID_FILE, TRY_MS } from './said';

const T0 = Date.parse('2026-12-30T10:00:00.000Z');
const PEERS = ['rl2.feeds', MACHINE_SAYS_CAPABILITY];
const MAY = { chat: true, terminal: true, folder: true, manage: true };
const factsOf = (claude: MachineFacts['parts']['claude'] = { is: 'ok', looked: new Date(T0 - 60_000).toISOString() }): MachineFacts => ({ platform: 'darwin', parts: { maws: { is: 'ok', version: '1.2.0' }, chats: { is: 'ok' }, claude }, needs: NEEDS });
let dir: string;
beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  dir = mkdtempSync(join(tmpdir(), 'machines-said-'));
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

function lab({ link = new FakeLink(), peers = PEERS }: { link?: FakeLink | null; peers?: string[] } = {}) {
  const file = join(dir, MACHINE_SAID_FILE);
  if (link !== null) link.peers = [...peers];
  const roster = new Set<(machines: readonly MachineRef[]) => void>();
  const bounds = new Set<() => void>();
  const s = { link, bound: { is: 'bound', binding: 'me.keys-1' } as Bound, at: 'me.keys-1' as string | null | Promise<string | null>, changes: 0, probed: 0, logs: [] as string[] };
  const watch = (one: FakeLink) => void (one.probe = () => void (s.probed += 1));
  if (link !== null) watch(link);
  const told: unknown[] = [];
  const said = createMachinesSaid({
    file, remote: () => s.link, onRemote: (listener) => (roster.add(listener), () => void roster.delete(listener)),
    bound: () => s.bound, boundAt: () => s.at, onBound: (listener) => (bounds.add(listener), () => void bounds.delete(listener)),
    changed: () => void ((s.changes += 1), told.push(said.of(MINI))), now: () => Date.now(), log: (line) => void s.logs.push(line), feedRetryMs: [1000, 30_000],
  });
  const lists = () => [...roster].forEach((listener) => listener(s.link === null ? [] : [MINI]));
  lists();
  let seq = 0;
  let at = T0;
  const says = (given: Partial<MachineSays> = {}, start = 'start-1'): MachineSays => ({ mark: { start, at: (at += 1) }, may: MAY, facts: factsOf(), ...given });
  const feed = () => s.link!.open().find((sub) => sub.request.feed === 'machine');
  const tell = (value: unknown) => feed()!.sink.event({ epoch: 'machine:start-1', seq: ++seq }, value);
  const rebind = (bound: Bound, now: string | null = bound.is === 'bound' ? bound.binding : null) => {
    s.bound = bound;
    s.at = now;
    bounds.forEach((listener) => listener());
  };
  const kept = () => (existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { machines: Array<{ under: string; at: string; facts: MachineFacts }> }).machines : null);
  return { s, said, told, lists, says, feed, tell, rebind, kept, file, heard: () => said.of(MINI)?.heard, watch };
}
type Lab = ReturnType<typeof lab>;
/** The next start of the app: what one left is what the next reads. */
const restarted = (l: Lab, options: Parameters<typeof lab>[0] = { link: null }) => (l.said.stop(), lab(options));

describe('what a machine said of itself', () => {
  it('is followed where the machine lists it, live as it comes, and kept with its time over a restart: never what somebody may do', () => {
    const l = lab();
    expect(l.said.of(MINI), 'nothing came yet, which is not that there is nothing').toBeUndefined();
    l.tell(l.says());
    expect(l.said.of(MINI)).toEqual({ heard: { at: new Date(T0).toISOString(), live: true, may: MAY, facts: factsOf() } });
    expect(l.kept()).toMatchObject([{ under: 'me.keys-1', facts: factsOf() }]);
    expect(JSON.stringify(l.kept())).not.toContain('"may"');
    expect(statSync(l.file).mode & 0o777).toBe(0o600);
    vi.setSystemTime(T0 + 3_600_000);
    (l.s.link as { heardAt?: () => number }).heardAt = () => T0 + 1_800_000;
    const next = restarted(l);
    expect(next.said.of(MINI)).toEqual({ heard: { at: new Date(T0 + 1_800_000).toISOString(), live: false, facts: factsOf() } });
  });

  it('is asked of no machine that doesn’t list it, and of the next channel’s that does', () => {
    const l = lab({ peers: ['rl2.feeds'] });
    expect(l.feed()).toBeUndefined();
    l.s.link!.lose();
    l.s.link!.relink(PEERS);
    expect(l.feed()).toBeDefined();
  });

  it('is not live through a short loss, though the link shows up; a new channel’s own statement makes it live again', () => {
    const l = lab();
    l.tell(l.says());
    l.s.link!.lose();
    expect(l.s.link!.state()).toBe('up');
    expect(l.heard()).toMatchObject({ live: false, facts: factsOf() });
    l.s.link!.relink();
    expect(l.heard()).toMatchObject({ live: false });
    l.tell(l.says());
    expect(l.heard()).toMatchObject({ live: true });
  });

  it('an older one of the same start never replaces a newer; a new start’s does', async () => {
    const l = lab();
    const old = l.says({ facts: factsOf({ is: 'missing' }) });
    l.tell(l.says({ facts: factsOf({ is: 'signed-out' }) }));
    l.tell(old);
    expect(l.heard()!.facts!.parts.claude!.is).toBe('signed-out');
    l.tell({ ...old, mark: { start: 'start-2', at: 5 } });
    expect(l.heard()!.facts!.parts.claude!.is).toBe('missing');
  });

  it('names the start of its mawsd, and whether that is its word of now; not kept over a restart of this app', () => {
    const l = lab();
    expect(l.said.start(MINI)).toBeNull();
    l.tell(l.says());
    expect(l.said.start(MINI)).toEqual({ start: 'start-1', live: true });
    l.s.link!.lose();
    expect(l.said.start(MINI)).toEqual({ start: 'start-1', live: false });
    expect(restarted(l).said.start(MINI)).toBeNull();
  });

  it('a feed that ends alone leaves nothing live, and is asked again unless this channel refuses it', () => {
    const l = lab();
    l.tell(l.says());
    l.feed()!.sink.ended('unavailable');
    expect(l.heard()).toMatchObject({ live: false });
    expect(l.feed()).toBeUndefined();
    vi.advanceTimersByTime(1_000);
    l.tell(l.says());
    expect(l.heard()).toMatchObject({ live: true });
    l.feed()!.sink.ended('not-offered');
    vi.advanceTimersByTime(120_000);
    expect(l.feed()).toBeUndefined();
    expect(l.heard()).toMatchObject({ live: false });
  });

  it('what doesn’t read is left out and takes nothing away', () => {
    const l = lab();
    l.tell(l.says());
    l.tell({ omitted: 'too-large' });
    l.tell({ ...l.says(), facts: 7 });
    expect(l.heard()).toMatchObject({ live: true, facts: factsOf() });
  });

  it('a look’s time is by this Mac’s clock, however wrong the machine’s is', () => {
    const l = lab();
    const ahead = 3 * 3_600_000;
    l.tell({ ...l.says(), mark: { start: 'start-1', at: T0 + ahead }, facts: factsOf({ is: 'missing', looked: new Date(T0 + ahead - 5_000).toISOString() }) });
    expect(l.heard()!.facts!.parts.claude!.looked).toBe(new Date(T0 - 5_000).toISOString());
  });
});

describe('whose it is', () => {
  it.each([
    ['another key for the machine', { is: 'bound', binding: 'me.keys-2' }],
    ['another person', { is: 'bound', binding: 'you.keys-1' }],
    ['nobody signed in, or a machine that left the org', { is: 'none' }],
  ] as const)('%s: nothing of it is shown, nor kept', (_name, bound) => {
    const l = lab();
    l.tell(l.says());
    l.rebind(bound);
    expect(l.said.of(MINI)).toBeUndefined();
    expect(l.kept()).toEqual([]);
    const next = lab({ link: null });
    expect(next.said.of(MINI)).toBeUndefined();
  });

  it('while it can’t be told whose it is, it is neither shown nor deleted, and shown once it can', () => {
    const first = lab();
    first.tell(first.says());
    const l = restarted(first);
    l.rebind({ is: 'unread' });
    expect(l.said.of(MINI)).toBeUndefined();
    expect(l.kept()).toHaveLength(1);
    const before = l.s.changes;
    l.rebind({ is: 'bound', binding: 'me.keys-1' });
    expect(l.heard()).toMatchObject({ live: false, facts: factsOf() });
    expect(l.s.changes).toBe(before + 1);
  });

  it('a statement under keys that changed while it was out is dropped, and never kept under the new ones', async () => {
    const l = lab();
    let answered: (answer: CallResult) => void = () => {};
    l.s.link!.answers.set(MACHINE_CHECK_CALL, () => new Promise<CallResult>((resolve) => (answered = resolve)));
    const checking = l.said.check(MINI);
    await vi.advanceTimersByTimeAsync(0);
    l.rebind({ is: 'bound', binding: 'me.keys-2' });
    l.tell(l.says());
    answered({ ok: true, output: { says: l.says() } });
    expect(await checking).toBe(false);
    expect(l.heard()).toBeUndefined();
    expect(l.kept() ?? []).toEqual([]);
  });

  it('keys that are still being checked when a channel opens are waited for', async () => {
    const l = lab({ link: null });
    let found: (binding: string | null) => void = () => {};
    l.s.at = new Promise((resolve) => (found = resolve));
    l.s.link = new FakeLink();
    l.s.link.peers = [...PEERS];
    l.lists();
    l.tell(l.says());
    expect(l.heard()).toBeUndefined();
    found('me.keys-1');
    await vi.advanceTimersByTimeAsync(0);
    expect(l.heard()).toMatchObject({ live: true });
  });

  it('and a feed that ended meanwhile makes nothing live', async () => {
    const l = lab();
    let found: (binding: string | null) => void = () => {};
    l.s.at = new Promise((resolve) => (found = resolve));
    l.tell(l.says());
    l.feed()!.sink.ended('unavailable');
    found('me.keys-1');
    await vi.advanceTimersByTimeAsync(0);
    expect(l.heard()?.live).not.toBe(true);
  });

  it('a damaged file is no answer, and the next one is kept', () => {
    writeFileSync(join(dir, MACHINE_SAID_FILE), '{"version":1,"machines":[{"ref":"x"}, 3,');
    const l = lab();
    expect(l.said.of(MINI)).toBeUndefined();
    expect(l.s.logs.join()).toContain('could not be read');
    l.tell(l.says());
    expect(l.kept()).toHaveLength(1);
  });
});

describe('a right that was lost', () => {
  it('a statement without facts takes them from here and from the disk before the window hears of it', () => {
    const l = lab();
    l.tell(l.says());
    const none = { chat: false, terminal: false, folder: false, manage: false };
    const was = l.s.changes;
    l.tell({ mark: l.says().mark, may: none });
    expect(l.s.changes).toBe(was + 1);
    expect(l.kept()).toEqual([]);
    expect(l.said.of(MINI)).toEqual({ heard: { at: new Date(T0).toISOString(), live: true, may: none } });
    l.s.link!.set('down');
    expect(restarted(l).said.of(MINI), 'the network cut and the app started again').toBeUndefined();
  });

  it('a machine that says this Mac was removed takes all of it, before anything tells of the loss', async () => {
    const l = lab();
    l.tell(l.says());
    const before = l.told.length;
    l.s.link!.lose();
    l.s.link!.end('removed'); // what the manager tells of it, it asks for here
    expect([l.said.of(MINI), l.kept()]).toEqual([undefined, []]);
    await vi.advanceTimersByTimeAsync(0);
    expect(l.told.slice(before).filter((each) => JSON.stringify(each ?? {}).includes('facts'))).toEqual([]);
  });

  it('the channel’s word that all rights went takes the facts before the feed says so, an answer made before it brings none back, and a right given again brings them', async () => {
    const l = lab();
    l.tell(l.says());
    const caps = (...grades: Array<'spawn' | 'shell'>) => l.s.link!.setCaps({ ...l.s.link!.caps()!, machine: { grades } });
    caps();
    const none = { chat: false, terminal: false, folder: false, manage: false };
    expect([l.heard()!.facts, l.heard()!.may, l.kept()]).toEqual([undefined, none, []]);
    l.tell(l.says());
    expect([l.heard()!.facts, l.kept()]).toEqual([undefined, []]);
    const was = l.feed();
    caps('spawn');
    expect(l.feed(), 'the feed is opened anew, since what it said was said for nothing').not.toBe(was);
    expect(l.heard()?.live ?? false, 'nor does it speak for the new right until the new feed does').toBe(false);
    l.tell(l.says());
    expect(l.heard()).toMatchObject({ live: true, facts: factsOf() });
  });
});

describe('a machine that says nothing of itself', () => {
  it('leaves behind that this person has no right there, until its channel gives one', async () => {
    const l = lab({ peers: ['rl2.feeds'] });
    const caps = (...grades: Array<'spawn' | 'shell'>) => l.s.link!.setCaps({ ...l.s.link!.caps()!, machine: { grades } });
    expect(l.heard()).toBeUndefined();
    caps();
    l.s.link!.lose();
    expect(l.heard()).toMatchObject({ live: false, may: { chat: false, terminal: false, folder: false, manage: false } });
    expect(l.kept()).toBeNull();
    l.s.link!.relink();
    caps('spawn');
    expect(l.heard()).toBeUndefined();
  });
});

// RW11 H3: ./departures.ts tells it.
describe('a machine that was removed, or enrolled again', () => {
  const mark = { version: 4, hash: 'h', certified: {} };
  const removed = new Map([[MINI as string, { is: 'removed' as const, name: 'mini' }]]);

  it('is forgotten here and on the disk, once, with the mark in the same write; what it said since is left', () => {
    const l = lab();
    expect(l.said.departures.mark()).toBeNull();
    l.tell(l.says());
    l.s.bound = { is: 'unread' }; // nobody can say yet whose it would be
    void l.said.departures.tell(removed, mark);
    expect([l.kept(), l.said.of(MINI)?.heard]).toEqual([[], undefined]);
    l.s.bound = { is: 'bound', binding: 'me.keys-2' };
    l.s.at = 'me.keys-2';
    l.s.link!.lose();
    l.s.link!.relink(PEERS);
    l.tell(l.says());
    void l.said.departures.tell(removed, { ...mark, version: 5 });
    expect(l.kept()).toMatchObject([{ under: 'me.keys-2' }]);
    expect(restarted(l).said.departures.mark()).toEqual({ ...mark, version: 5 });
  });

  it('is told again where the disk refuses it', () => {
    const l = lab();
    l.tell(l.says());
    l.s.bound = { is: 'none' };
    rmSync(l.file);
    mkdirSync(join(l.file, 'in-the-way'), { recursive: true });
    expect(() => l.said.departures.tell(removed, mark)).toThrow('could not be written');
    expect([l.said.departures.mark(), l.heard()]).toEqual([null, undefined]);
  });
});

describe('a person asks', () => {
  const answers = (l: Lab, answer: () => CallResult | Promise<CallResult>) => l.s.link!.answers.set(MACHINE_CHECK_CALL, answer);

  it('one call on the channel there is; its answer is taken, and one that doesn’t come is told', async () => {
    const l = lab();
    l.tell(l.says({ facts: factsOf({ is: 'missing' }) }));
    answers(l, () => ({ ok: true, output: { says: l.says() } }));
    const checking = l.said.check(MINI);
    expect(l.said.of(MINI)!.check).toBe('asking');
    expect(await checking).toBe(true);
    expect(l.said.of(MINI)).toMatchObject({ heard: { live: true, facts: factsOf() } });
    expect(l.said.of(MINI)!.check).toBeUndefined();
    expect(l.s.link!.calls).toEqual([{ name: MACHINE_CHECK_CALL, input: null }]);
    answers(l, () => ({ ok: false, error: { code: 'unavailable' } }));
    expect(await l.said.check(MINI)).toBe(false);
    expect(l.said.of(MINI)).toMatchObject({ check: 'failed', heard: { facts: factsOf() } });
  });

  it('an answer that a lost channel took is not asked for again by itself', async () => {
    const l = lab();
    answers(l, () => new Promise<CallResult>(() => {}));
    const checking = l.said.check(MINI);
    await vi.advanceTimersByTimeAsync(0);
    l.s.link!.lose();
    expect(await checking).toBe(false);
    l.s.link!.relink();
    await vi.advanceTimersByTimeAsync(0);
    expect(l.s.link!.calls).toHaveLength(1);
  });

  it('with no channel the link is asked to try, and the look follows if it answers soon', async () => {
    const l = lab();
    answers(l, () => ({ ok: true, output: { says: l.says() } }));
    l.s.link!.lose();
    const trying = l.said.check(MINI);
    expect([l.s.probed, l.s.link!.calls.length]).toEqual([1, 0]);
    l.s.link!.relink();
    expect(await trying, 'the try’s end is the look’s').toBe(true);
    expect(l.s.link!.calls).toHaveLength(1);
    l.s.link!.lose();
    const again = l.said.check(MINI);
    await vi.advanceTimersByTimeAsync(TRY_MS);
    expect(await again).toBe(false);
    vi.advanceTimersByTime(3_600_000);
    l.s.link!.relink();
    expect(l.s.link!.calls, 'an hour later nobody waits for it').toHaveLength(1);
  });

  it('a machine that says nothing of itself is only asked whether it is there', async () => {
    const l = lab({ peers: ['rl2.feeds'] });
    expect(await l.said.check(MINI)).toBe(true);
    expect([l.s.probed, l.s.link!.calls.length, l.said.of(MINI)]).toEqual([1, 0, undefined]);
    l.s.link!.lose();
    const trying = l.said.check(MINI);
    l.s.link!.relink();
    expect(await trying, 'it answers, and is asked nothing it doesn’t know').toBe(true);
    expect([l.s.link!.calls.length, l.said.of(MINI)]).toEqual([0, undefined]);
  });
});

describe('terminals that run on in an older service', () => {
  const T1 = { kind: 'terminal', ptyId: 'p1', chat: 'mine', cwd: '/' };
  const answer = (more: Record<string, unknown> = {}) => ({ ok: true, output: { can: 'yes', start: 'w', stops: [T1], goesOn: [], known: { stops: true, goesOn: true }, ...more } }) as CallResult;
  const NONE = answer({ can: 'nothing', start: undefined, stops: [] });
  const RESTARTS = [...PEERS, MACHINE_RESTART_CAPABILITY];
  const look = async (l: Lab, says: unknown, chats?: string[]) => {
    l.s.link!.answers.set(MACHINE_CHECK_CALL, () => ({ ok: true, output: { says: l.says() } }));
    l.s.link!.answers.set(MACHINE_STOPS_CALL, (typeof says === 'function' ? says : () => says) as never);
    await l.said.check(MINI, chats);
    await vi.advanceTimersByTimeAsync(0);
  };
  const stops = (l: Lab) => l.s.link!.calls.filter(({ name }) => name === MACHINE_STOPS_CALL).map(({ input }) => input);
  const older = (l: Lab) => [l.heard()?.older, l.said.word(MINI)!.older];

  it('are asked of the machine as a restart would end them, with a look and for the chats that hold some here; told through the statements between, and never written down', async () => {
    const l = lab({ peers: RESTARTS });
    l.tell(l.says());
    expect(older(l)).toEqual([undefined, null]);
    await look(l, answer(), ['mine']);
    l.tell(l.says());
    expect(stops(l)).toEqual([{ of: 'terminals', chats: ['mine'] }]);
    expect(older(l)).toEqual([true, { is: true, asked: T0 }]);
    expect(readFileSync(l.file, 'utf8')).not.toContain('"older"');
    vi.setSystemTime(T0 + 1_000);
    await look(l, NONE);
    expect(older(l)).toEqual([undefined, { is: false, asked: T0 + 1_000 }]);
  });

  it('the first look asks once the machine has said what this person may do there', async () => {
    const l = lab({ peers: RESTARTS });
    await look(l, answer());
    l.tell(l.says());
    expect([stops(l).length, l.heard()!.older]).toEqual([1, true]);
  });

  it.each<[string, unknown]>([
    ['no answer', { ok: false, error: { code: 'closed' } }],
    ['a refusal', { ok: false, error: { code: 'grade' } }],
    ['a list that can’t be told', answer({ stops: [], known: { stops: false, goesOn: true } })],
    ['nothing, where it may lack some', answer({ can: 'nothing', start: undefined, stops: [], known: { stops: false, goesOn: true } })],
    ['what nobody can read', { ok: true, output: { can: 'later' } }],
  ])('%s is neither that there are some nor that there are none', async (_, says) => {
    const l = lab({ peers: RESTARTS });
    l.tell(l.says());
    await look(l, says);
    expect(older(l)).toEqual([undefined, null]);
    await look(l, answer());
    await look(l, says);
    expect(older(l)).toEqual([true, { is: true, asked: T0 }]);
  });

  it('are asked of no machine that takes no restart, and for nobody who may not manage it or has no terminals there', async () => {
    const l = lab();
    l.tell(l.says());
    await look(l, answer());
    expect(stops(l)).toEqual([]);
    for (const no of ['manage', 'terminal'] as const) {
      const one = lab({ peers: RESTARTS });
      one.tell(one.says({ may: { ...MAY, [no]: false } }));
      one.s.link!.answers.set(MACHINE_CHECK_CALL, () => ({ ok: true, output: { says: one.says({ may: { ...MAY, [no]: false } }) } }));
      await one.said.check(MINI);
      expect(stops(one)).toEqual([]);
    }
  });

  it.each(['manage', 'terminal'] as const)('are told while the machine answers alone, and to nobody whose right to %s went; nor by an answer to a question of before that', async (no) => {
    const l = lab({ peers: RESTARTS });
    l.tell(l.says());
    await look(l, answer());
    l.s.link!.lose();
    expect(l.heard()).toMatchObject({ live: false });
    expect(l.heard()!.older).toBeUndefined();
    l.s.link!.relink();
    l.tell(l.says());
    expect(l.heard()!.older).toBe(true);
    const moves = () => {
      l.tell(l.says({ may: { ...MAY, [no]: false } }));
      l.tell(l.says());
    };
    moves();
    expect(l.heard()!.older, 'the right given again brings back no look of before').toBeUndefined();
    await look(l, () => (moves(), answer()));
    expect(older(l)).toEqual([undefined, null]);
  });
});

describe('its sign-in, as the chats this person has open there met it', () => {
  const record = (observed: 'login' | 'claudeusage') => {
    const payload = { record: sessionRecord('app-1', { gateway: { routed: observed === 'claudeusage', baseUrl: null, autoModeServer: 'unknown', observed: { kind: observed, baseUrl: null } } }), cause: 'live', revision: 1 };
    expect(validateEventPayload('session.changed', payload)).toMatchObject({ ok: true });
    return payload;
  };
  const block = (at: number, more: Record<string, unknown> = {}) => ({ kind: 'assistant.block.complete', at: new Date(at).toISOString(), parentToolUseId: null, aborted: false, block: { type: 'text', text: '' }, ...more });
  const REFUSED = { isApiErrorMessage: true, error: 'authentication_failed' };
  const chat = (l: Lab, ...events: unknown[]) => l.said.heard(MINI, 'session.eventBatch', { appSessionId: 'app-1', events } as never);

  it('a refused request is told until an answer or a look says otherwise', async () => {
    const l = lab();
    l.tell(l.says());
    l.said.heard(MINI, 'session.changed', record('login') as never);
    chat(l, block(T0 + 1_000, REFUSED));
    expect(l.said.of(MINI)!.signIn).toEqual({ is: 'refused', at: new Date(T0 + 1_000).toISOString() });
    chat(l, block(T0 + 2_000));
    expect(l.said.of(MINI)!.signIn).toEqual({ is: 'answered', at: new Date(T0 + 2_000).toISOString() });
    chat(l, block(T0 + 3_000, REFUSED));
    l.tell(l.says({ facts: factsOf({ is: 'ok', looked: new Date(T0 + 4_000).toISOString() }) }));
    expect(l.said.of(MINI)!.signIn).toBeUndefined();
    l.tell(l.says({ facts: factsOf({ is: 'unknown' }) }, 'start-2'));
    expect(l.said.of(MINI)!.signIn, 'what a look settled stays so, though its machine began anew and says nothing of one').toBeUndefined();
    chat(l, block(T0 + 3_500, REFUSED));
    expect(l.said.of(MINI)!.signIn, 'an older event drawn again').toBeUndefined();
    chat(l, block(T0 + 5_000, REFUSED));
    expect(l.said.of(MINI)!.signIn).toMatchObject({ is: 'refused' });
    l.tell(l.says({ facts: factsOf({ is: 'unknown', looked: new Date(T0 + 6_000).toISOString() }) }, 'start-2'));
    expect(l.said.of(MINI)!.signIn, 'a look that didn’t learn it settles nothing').toMatchObject({ is: 'refused' });
    expect(JSON.stringify(l.kept()), 'it is of this run alone').not.toContain('refused');
  });

  it('nothing is told from a chat that goes another way, another fault, a subagent’s, words, or one of before this run', () => {
    const l = lab();
    l.tell(l.says());
    chat(l, block(T0 + 1_000, REFUSED)); // where it goes isn't known
    l.said.heard(MINI, 'session.changed', record('claudeusage') as never);
    chat(l, block(T0 + 1_000, REFUSED));
    l.said.heard(MINI, 'session.changed', record('login') as never);
    chat(l, block(T0 + 1_000, { isApiErrorMessage: true, error: 'rate_limit' }), block(T0 + 1_000, { ...REFUSED, parentToolUseId: 'toolu_1' }), block(T0 - 60_000, REFUSED));
    expect(l.said.of(MINI)!.signIn).toBeUndefined();
  });
});
