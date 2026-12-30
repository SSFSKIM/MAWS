// An update, a look, a start and a restart of another machine's MAWS over SSH: what they compare, what they leave alone, and
// what is told of them, against a machine played by its own scripts' real answers (./run.fake.ts).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateSigningKey } from 'org-protocol';
import { MACHINE_SAYS_CAPABILITY } from '@shared/machine/says';
import { UpkeepStatusSchema, type Finding } from '@shared/machine/update';
import { SshTimeout, type SshSession } from '../ssh';
import { APP, M, MANAGES, NEW, world, type World } from './run.fake';
import { OLD, OLD_SHA } from './service.fake';

vi.mock('electron', () => ({ systemPreferences: { promptTouchID: () => Promise.reject(new Error('no system prompt in the suites')) } }));
vi.setConfig({ testTimeout: 30_000 });

let w: World;
afterEach(() => w.close());
const NOW = { state: 'up' as const, build: `0.26.0+${APP.sha!.slice(0, 12)}` };
const SILENT = { state: 'down' as const, capabilities: undefined, rights: undefined, build: undefined, said: { heard: { at: '', live: false, facts: { platform: 'linux' as const, parts: {}, needs: {} } } } };
const TO = { version: '0.26.0', commit: APP.sha };
/** Its own sealed word that this device is none of its any more. */
const GONE = { refusal: 'removed' };
const upkeep = () => w.runs.of(M);
const finding = async (): Promise<Finding> => {
  expect(await w.runs.look(M)).toMatchObject({ is: 'begun' });
  const end = await w.ended();
  if (end.is !== 'found') throw new Error(JSON.stringify(end));
  return end.finding;
};
/** A session whose commands go through `mid` first. */
const through = (mid: (command: string, run: () => ReturnType<SshSession['run']>) => ReturnType<SshSession['run']>) => (session: SshSession): SshSession => ({ ...session, run: (command, options) => mid(JSON.stringify(command), () => session.run(command, options)) });

/** What the nth installer was told was confirmed. */
const told = (n: number) => JSON.parse(/ --update (\{.*?\})/.exec(w.installs()[n]!)![1]!) as Record<string, unknown>;

describe('the question of an update', () => {
  it('says from what to what, which way and what it stops, by the machine’s own ids', async () => {
    w = await world();
    w.stops = { ok: true, output: { can: 'nothing', stops: [{ kind: 'page', session: 's1' }], goesOn: [{ kind: 'terminal', ptyId: 'p1', cwd: '/w' }], known: { stops: true, goesOn: false } } };
    w.app();
    expect(await w.runs.ask(M, ['c1'])).toEqual({
      answered: true, question: '1',
      facts: { from: { version: '0.25.0', commit: OLD_SHA.slice(0, 12) }, to: TO, way: { by: 'ssh', host: 'mini' }, ends: { stops: [{ kind: 'page', session: 's1' }], goesOn: [{ kind: 'terminal', terminal: 'p1', cwd: '/w' }], known: { stops: true, goesOn: false } }, asOf: expect.any(String) },
    });
    expect(w.called).toEqual([{ of: 'update', chats: ['c1'] }]);
    expect(w.opens).toBe(0);
  });
  it('an active setup list on the machine refuses an update, even if it started during the copy', async () => {
    w = await world();
    w.app();
    const running = { ok: false, error: { code: 'setup-running', message: '' } } as const;
    w.stops = running;
    expect.soft(await w.runs.ask(M)).toEqual({ answered: false, why: 'setup-running' });
    w.stops = null;
    w.fetching = async () => { w.stops = running; };
    await w.update();
    expect(await w.ended()).toMatchObject({ is: 'refused', why: 'setup-running' });
    expect(w.installs()).toEqual([]);
  });
  it('of a machine that can’t say what it stops, or what it is: neither is known', async () => {
    w = await world({ state: { capabilities: ['rl2.streams'], build: '0.24.0+1234567890ab', said: undefined } });
    w.app();
    expect(await w.runs.ask(M)).toMatchObject({ answered: true, facts: { from: { version: '0.24.0', commit: null }, ends: null } });
    expect(w.called).toEqual([]);
  });
  it.each<[string, Parameters<typeof world>[0], string]>([
    ['one who may not manage it', { state: { said: { heard: { at: '', live: true, may: { ...MANAGES, manage: false } } }, capabilities: [] } }, 'no-right'],
    ['a machine that takes nothing', { state: { said: { heard: { at: '', live: true, may: { ...MANAGES, manage: false, closed: 'read-only' } } }, capabilities: [] } }, 'read-only'],
    ['one who doesn’t own an older machine', { owners: false, state: { said: undefined, capabilities: [], owner: false } }, 'no-right'],
    ['one whom an older list still calls an owner', { owners: false, state: { said: undefined, capabilities: [], owner: true } }, 'no-right'],
    ['one whose channel has no such right any more, though the machine hasn’t said so', { state: { rights: ['spawn'] } }, 'no-right'],
    ['the same of an older one that calls them its owner', { state: { rights: [], said: undefined, capabilities: [], owner: true } }, 'no-right'],
    ['one whom the machine itself removed, though the org’s state here still has them as its owner', { state: { ...GONE, said: undefined, capabilities: [] } }, 'no-right'],
    ['a machine of this build', { state: NOW }, 'not-older'],
    ['a silent machine', { state: SILENT }, 'not-older'],
  ])('isn’t asked by %s', async (_who, make, why) => {
    w = await world(make);
    w.app();
    expect(await w.runs.ask(M)).toEqual({ answered: false, why });
  });
});

describe('a question that is open', () => {
  const linkless = () => void w.links.read(() => false); // the org lists it no more, and the link goes
  const asks = async () => {
    const asked = await w.runs.ask(M);
    if (!asked.answered) throw new Error(asked.why);
    return asked.question!;
  };
  it.each<[string, (w: World) => unknown, string]>([
    ['nobody is signed in any more', (w) => w.signOut(), 'rebound'],
    ['the machine was enrolled anew', (w) => w.org(async (s) => void (s.machines[0]!.pub = (await generateSigningKey()).pub)), 'rebound'],
    ['the right to manage went, and the shell’s didn’t', (w) => w.says({ said: { heard: { at: '', live: true, may: { ...MANAGES, manage: false } } } }), 'no-right'],
    ['the machine removed this device', (w) => w.says({ ...GONE, state: 'down', said: undefined, capabilities: undefined, rights: undefined }), 'no-right'],
  ])('is taken back where %s, over SSH and in a terminal there', async (_name, change) => {
    w = await world();
    w.app();
    const ssh = await asks();
    linkless();
    const line = await asks();
    expect(w.withdrawn).toEqual([]);
    await change(w);
    expect(w.withdrawn).toEqual([ssh, line]);
    for (const question of [ssh, line]) expect(await w.runs.begin(M, question)).toEqual({ is: 'refused', why: 'changed' });
    expect(w.prompts).toEqual([]);
  });
  it('in a terminal there is asked about again before each line is typed, and begins nothing here', async () => {
    w = await world();
    linkless();
    w.app();
    const question = await asks();
    expect([await w.runs.begin(M, question), await w.runs.begin(M, question)]).toEqual([{ is: 'begun', run: null }, { is: 'begun', run: null }]);
    w.stops = { ok: false, error: { code: 'setup-running' } };
    await expect(w.runs.begin(M, question)).resolves.toEqual({ is: 'refused', why: 'setup-running' });
    w.says(SILENT);
    expect(w.withdrawn, 'its silence is its restart').toEqual([]);
    expect([w.prompts, w.opens, existsSync(w.file)]).toEqual([[], 0, false]);
  });
  it('of one window is left by another’s, asked while that one’s is confirmed or before', async () => {
    w = await world();
    w.app();
    const [first, second] = await Promise.all([asks(), asks()]);
    expect(first).not.toBe(second);
    w.confirming = async () => (expect(await w.runs.ask(M)).toEqual({ answered: false, why: 'busy' }), true);
    expect(await w.runs.begin(M, first)).toMatchObject({ is: 'begun' });
    expect(w.withdrawn, 'the other window is told').toEqual([second]);
    await w.ended();
    expect(await w.runs.begin(M, second), 'what it asked about is over').toEqual({ is: 'refused', why: 'changed' });
  });
  it('isn’t held where the right went while the machine said what stops', async () => {
    w = await world();
    w.app();
    w.stopping = () => w.says({ said: { heard: { at: '', live: true, may: { ...MANAGES, manage: false } } } });
    expect(await w.runs.ask(M)).toEqual({ answered: false, why: 'no-right' });
  });
  it('that was taken back while the person thought about the confirmation says so, whatever they answered', async () => {
    w = await world();
    w.app();
    w.confirming = async () => (w.signOut(), false);
    expect(await w.runs.begin(M, await asks())).toEqual({ is: 'refused', why: 'rebound' });
  });
});

describe('an update', () => {
  it('goes once, with what was confirmed, after the step-up over the machine, its key and the build; the machine’s own word ends it', async () => {
    w = await world();
    w.app();
    expect(await w.update()).toEqual({ is: 'begun', run: 1 });
    expect(upkeep()).toMatchObject({ act: 'update', stands: 'going', to: TO });
    expect(await w.ended()).toEqual({ is: 'in' });
    expect(w.prompts).toHaveLength(1);
    expect(w.prompts[0]).toMatch(/^Update MAWS on mini\n/);
    for (const named of [M, APP.sha!]) expect(w.prompts[0]).toContain(named);
    const confirmed = told(0);
    expect(confirmed).toEqual({ ref: M, key: expect.any(String), ran: OLD, asked: APP.sha });
    expect(w.prompts[0]).toContain(confirmed.key as string);
    expect(w.installs()).toHaveLength(1);
    expect(upkeep()).toMatchObject({ stands: 'in' });
    w.says(NOW);
    expect(upkeep()).toMatchObject({ stands: 'done', build: { version: '0.26.0', commit: APP.sha!.slice(0, 12) } });
    for (const status of w.statuses) UpkeepStatusSchema.parse(status);
    expect([...new Set(w.statuses.map(({ runs }) => runs[0]?.step))]).toEqual([undefined, 'connecting', 'checking', 'fetching', 'copying', 'acting'].slice(1));
    expect(w.runs.status().offers).toEqual([]);
  });
  it('is written down before SSH opens, and isn’t begun where it can’t be', async () => {
    w = await world();
    let seen: unknown;
    w.opening = async () => (seen = w.asked());
    w.app();
    await w.update();
    await w.ended();
    expect(seen).toEqual([expect.objectContaining({ ref: M, act: 'update', step: 'asked', from: { version: '0.25.0', commit: OLD_SHA.slice(0, 12) }, to: TO })]);
    expect(JSON.stringify(seen)).not.toContain('mini');
    rmSync(w.file);
    mkdirSync(w.file);
    expect(await w.update()).toEqual({ is: 'refused', why: 'unwritten' });
    expect(w.opens).toBe(1);
  });
  it('isn’t begun without the confirmation, and the question stands', async () => {
    w = await world();
    w.confirming = async () => false;
    w.app();
    expect(await w.update()).toEqual({ is: 'refused', why: 'not-confirmed' });
    expect([w.opens, existsSync(w.file)]).toEqual([0, false]);
    w.confirming = async () => true;
    expect(await w.runs.begin(M, '1')).toMatchObject({ is: 'begun' });
    await w.ended();
  });
  it('takes no signature that isn’t this device’s own', async () => {
    w = await world();
    w.signIn(w.me, { ...w.theirs, device: { ...w.theirs.device, id: 'mac1' } });
    w.app();
    expect(await w.update()).toEqual({ is: 'refused', why: 'not-confirmed' });
  });
  it.each<[string, (w: World) => unknown, string]>([
    ['the machine was enrolled anew', (w) => w.org(async (s) => void (s.machines[0]!.pub = (await generateSigningKey()).pub)), 'rebound'],
    ['nobody is signed in', (w) => w.signOut(), 'rebound'],
    ['the right went', (w) => w.says({ said: { heard: { at: '', live: true, may: { ...MANAGES, manage: false } } } }), 'no-right'],
  ])('isn’t begun where %s while the person confirmed', async (_name, meanwhile, why) => {
    w = await world();
    w.confirming = async () => (await meanwhile(w), true);
    w.app();
    expect(await w.update()).toEqual({ is: 'refused', why });
    expect(w.opens).toBe(0);
  });
  it.each<[string, (w: World) => unknown, string]>([
    ['the machine was enrolled anew', (w) => w.org(async (s) => void (s.machines[0]!.pub = (await generateSigningKey()).pub)), 'rebound'],
    ['the right went', (w) => w.says({ said: { heard: { at: '', live: true, may: { ...MANAGES, manage: false } } } }), 'no-right'],
    ['the channel’s right went, before the machine said so', (w) => w.says({ rights: ['spawn', 'shell'] }), 'no-right'],
    ['this Mac’s disk is full', (w) => (rmSync(w.file), mkdirSync(w.file)), 'unwritten'],
    ['the person stopped it', (w) => expect(w.runs.cancel(1)).toBe(true), 'stopped'],
  ])('lets the last piece never go where %s while it was copied', async (_name, meanwhile, why) => {
    w = await world();
    w.fetching = async () => void (await meanwhile(w));
    w.app();
    await w.update();
    await vi.waitFor(() => expect(w.logs.join()).toContain(`ended refused ${why} at`), 20_000);
    if (why === 'rebound') expect(w.runs.status().runs).toEqual([]); // it was somebody else's machine
    else expect(w.run()?.end).toMatchObject({ is: 'refused', why });
    expect([w.installs(), w.host.did()]).toEqual([[], []]);
    expect(upkeep()).toBeUndefined();
  });
  it('isn’t let go once the machine removed this device, whatever the org’s state here still says', async () => {
    w = await world({ state: { said: undefined, capabilities: [] } });
    w.fetching = async () => w.says({ ...GONE, state: 'down' });
    w.app();
    await w.update();
    expect(await w.ended()).toMatchObject({ is: 'refused', why: 'no-right' });
    expect(w.installs()).toEqual([]);
  });
  it('of a silent or older machine goes by the owners as the org has them at the last piece', async () => {
    w = await world({ state: { said: undefined, capabilities: [] } });
    w.fetching = () => w.org((s) => void (s.machines[0]!.owners = [w.other]));
    w.app();
    await w.update();
    expect(await w.ended()).toMatchObject({ is: 'refused', why: 'no-right' });
    expect(w.installs()).toEqual([]);
  });

  it.each<[string, (w: World) => unknown, object]>([
    ['another machine is at the address', (w) => writeFileSync(join(w.host.profile, 'machine.json'), JSON.stringify({ ref: 'AnotherMachine00000000' })), { why: 'another-ref' }],
    ['the machine has another key', (w) => w.host.key('key-of-later'), { why: 'another-key' }],
    ['the same while MAWS is stopped there', (w) => (w.host.stops(), w.host.key('key-of-later')), { why: 'another-key' }],
    ['another build runs than the one confirmed', (w) => (w.host.release('0.25.5-cccccccccccc-content', 'c'.repeat(40), 150), w.host.runs(42, '0.25.5-cccccccccccc-content')), { why: 'changed', values: { version: '0.25.5', commit: 'cccccccccccc' } }],
    ['something else runs', (w) => rmSync(join(w.host.root, 'state/proc/41/exe')), { why: 'changed', values: {} }],
    ['the unit is another profile’s', (w) => w.host.set('environment', 'MAWS_USER_DATA=/srv/other'), { why: 'other-profile', values: { profile: '/srv/other' } }],
  ])('changes nothing where %s', async (_name, make, end) => {
    w = await world();
    make(w);
    w.app();
    await w.update();
    expect(await w.ended()).toMatchObject({ is: 'refused', step: 'checking', ...end });
    expect([w.installs(), w.host.did()]).toEqual([[], []]);
    expect(upkeep()).toBeUndefined();
  });
  it('finds a newer one there, says so, and doesn’t offer it again', async () => {
    w = await world();
    w.host.release('0.27.0-dddddddddddd-content', 'd'.repeat(40), 300);
    w.host.runs(42, '0.27.0-dddddddddddd-content');
    w.says({ build: `0.27.0+${'d'.repeat(12)}` });
    w.app();
    expect(w.runs.status().offers).toHaveLength(1);
    await w.update();
    expect(await w.ended()).toMatchObject({ is: 'refused', why: 'newer' });
    expect(w.runs.status().offers).toEqual([]);
  });
  it('is up to date where the build asked for runs by then: nothing is copied or restarted', async () => {
    w = await world();
    w.host.release(NEW, APP.sha!, APP.order);
    w.host.makeCurrent(NEW);
    w.host.runs(42, NEW);
    w.app();
    await w.update();
    expect(await w.ended()).toEqual({ is: 'current' });
    expect([w.installs(), w.host.did(), upkeep()]).toEqual([[], [], undefined]);
  });
  it('that lies there is asked for nothing until the last word goes', async () => {
    w = await world();
    w.app();
    await w.update();
    await w.ended();
    w.host.runs(50, OLD);
    w.over = through(async (command, run) => {
      if (command.includes('--if-newer')) w.says({ rights: ['spawn'] }); // the installer's command is on its way
      return run();
    });
    await w.update();
    expect(await w.ended()).toMatchObject({ is: 'refused', why: 'no-right' });
    expect(w.installs()).toHaveLength(1);
  });
  it('that lies there and doesn’t run is completed from there, with nothing copied', async () => {
    w = await world();
    w.app();
    await w.update();
    await w.ended(); // the release lies there now
    w.host.runs(50, OLD);
    let fetched = 0;
    w.fetching = async () => void (fetched += 1);
    await w.update();
    expect(await w.ended()).toEqual({ is: 'in' });
    expect(fetched).toBe(0);
    expect(w.installs()).toHaveLength(2);
    expect(told(1)).toMatchObject({ ran: OLD, asked: APP.sha });
  });

  it.each<[object, object]>([
    [{ reason: 'changed', what: 'build', there: '0.25.5-cccccccccccc-content' }, { why: 'changed', values: { version: '0.25.5', commit: 'cccccccccccc' } }],
    [{ reason: 'changed', what: 'ref' }, { why: 'another-ref' }],
    [{ reason: 'changed', what: 'key' }, { why: 'another-key' }],
    [{ reason: 'late' }, { why: 'late' }],
    [{ reason: 'busy' }, { why: 'busy' }],
    [{ reason: 'no-room' }, { why: 'no-room' }],
    [{ reason: 'newer' }, { why: 'newer' }],
    [{ reason: 'linger', user: 'dev' }, { why: 'linger', values: { user: 'dev' } }],
    [{ reason: 'not-running' }, { why: 'not-running' }],
    [{ reason: 'something-of-later' }, { why: 'install' }],
  ])('tells the installer’s %o', async (answer, end) => {
    w = await world();
    w.host.set('answer', JSON.stringify({ ok: false, detail: 'd', ...answer }));
    w.app();
    await w.update();
    expect(await w.ended()).toMatchObject({ is: 'refused', step: 'acting', ...end });
    expect(upkeep()).toBeUndefined();
  });
  it('whose program is killed there is broken off, and the next one completes it', async () => {
    w = await world();
    w.dies(true);
    w.app();
    await w.update();
    expect(await w.ended()).toMatchObject({ is: 'refused', why: 'broken-off' });
    expect(upkeep()).toMatchObject({ stands: 'unknown', until: expect.any(String) }); // the flip may be made, or the restart
    expect(w.asked()).toMatchObject([{ step: 'let-go' }]);
    w.runs.dismiss(M);
    expect([w.run(), upkeep()?.stands, w.asked().length], 'only what was seen here is put away').toEqual([undefined, 'unknown', 1]);
    w.dies(false);
    await w.update();
    expect(await w.ended()).toEqual({ is: 'in' });
    w.says(NOW);
    expect(upkeep()?.stands).toBe('done');
  });
  it('whose restart is still under way there is not known, and no failure', async () => {
    w = await world();
    w.host.set('answer', JSON.stringify({ ok: false, reason: 'under-way', detail: 'd' }));
    w.app();
    await w.update();
    expect(await w.ended()).toEqual({ is: 'unknown' });
    expect(upkeep()).toMatchObject({ stands: 'unknown' });
  });
  it('whose connection is lost once it went is not known, and is never sent again', async () => {
    w = await world();
    w.over = through(async (command, run) => {
      const ran = await run();
      if (command.includes('--if-newer')) throw { reason: 'connection-lost', technical: 'broken pipe' };
      return ran;
    });
    w.app();
    await w.update();
    expect(await w.ended()).toEqual({ is: 'unknown' });
    expect(upkeep()).toMatchObject({ stands: 'unknown', until: expect.any(String) });
    expect(w.installs()).toHaveLength(1);
    w.says(NOW);
    expect(upkeep()?.stands).toBe('done');
    expect(w.opens).toBe(1);
  });
  it('that finds the disk full while it unpacks says so', async () => {
    w = await world();
    w.over = through(async (command, run) => {
      await run();
      return command.includes('--if-newer') ? { code: 91, stdout: '', stderr: 'tar: x: Cannot write\nmaws-upload-full\n' } : run();
    });
    w.app();
    await w.update();
    expect(await w.ended()).toMatchObject({ is: 'refused', why: 'no-room' });
  });
  it('can’t be stopped once it went', async () => {
    w = await world();
    let stopped: boolean | null = null;
    w.over = through(async (command, run) => {
      const ran = await run();
      if (command.includes('--if-newer')) stopped = w.runs.cancel(1);
      return ran;
    });
    w.app();
    await w.update();
    expect(await w.ended()).toEqual({ is: 'in' });
    expect(stopped).toBe(false);
  });
  it('asks ssh’s questions of the person, and keeps the answer out of all that is told', async () => {
    w = await world();
    w.opening = async (ask) => {
      const answer = await ask({ kind: 'password', user: 'dev', host: 'mini' } as never, new AbortController().signal);
      throw { reason: 'auth', technical: `denied for ${answer}` };
    };
    w.app();
    await w.update();
    await w.until((run) => run.prompt !== null);
    w.runs.answer({ run: 1, prompt: w.run()!.prompt!.id, answer: 'correct-horse' });
    expect(await w.ended()).toMatchObject({ is: 'refused', why: 'auth', step: 'connecting', technical: 'denied for [an answer]' });
    expect(JSON.stringify([w.statuses, w.logs])).not.toContain('correct-horse');
  });
  it('two at once from here are one', async () => {
    w = await world();
    w.app();
    const asked = await w.runs.ask(M);
    const question = asked.answered ? asked.question! : '';
    const both = await Promise.all([w.runs.begin(M, question), w.runs.begin(M, question)]);
    expect(both).toEqual([{ is: 'begun', run: 1 }, { is: 'refused', why: 'busy' }]);
    expect(await w.runs.ask(M)).toEqual({ answered: false, why: 'busy' });
    expect(await w.runs.look(M)).toEqual({ is: 'refused', why: 'busy' });
    await w.ended();
    expect(w.installs()).toHaveLength(1);
    expect(await w.runs.begin(M, question)).toEqual({ is: 'refused', why: 'changed' });
  });
});

describe('a run is of whom it was begun by', () => {
  it('and stopped where another person or key is there while it still can be, and nobody else sees it, answers it or stops it', async () => {
    w = await world();
    let here!: () => void;
    const reached = new Promise<void>((resolve) => (here = resolve));
    w.fetching = async () => (here(), new Promise((resolve) => setTimeout(resolve, 300)));
    w.app();
    await w.update();
    await reached;
    w.signOut();
    expect(w.runs.status().runs).toEqual([]);
    expect(w.runs.cancel(1)).toBe(false);
    await vi.waitFor(() => expect(w.logs.at(-1) ?? '').toContain('ended'), 20_000);
    expect(w.logs.at(-1)).toContain('refused rebound');
    expect([w.installs(), w.asked()]).toEqual([[], []]);
    w.signIn();
    expect(w.runs.status().runs).toEqual([]);
    expect(upkeep()).toBeUndefined();
  });
  it('one that asks ssh’s question asks nobody else', async () => {
    w = await world();
    const answers: (string | null)[] = [];
    w.opening = async (ask, signal) => {
      const answer = await ask({ kind: 'password', user: 'dev', host: 'mini' } as never, signal);
      answers.push(answer);
      throw { reason: answer === null ? 'cancelled' : 'auth', technical: '' };
    };
    w.app();
    await w.update();
    await w.until((run) => run.prompt !== null);
    const prompt = w.run()!.prompt!.id;
    w.signOut();
    w.runs.answer({ run: 1, prompt, answer: 'correct-horse' });
    await vi.waitFor(() => expect(w.logs.at(-1) ?? '').toContain('ended'), 20_000);
    expect(answers).not.toContain('correct-horse');
  });
  it('and goes on unseen once its last piece went: its own person is told what became of it, and nobody else', async () => {
    w = await world();
    w.over = through(async (command, run) => {
      const ran = await run();
      if (command.includes('--if-newer')) w.signIn(w.other, w.theirs);
      return ran;
    });
    w.app();
    await w.update();
    await vi.waitFor(() => expect(w.logs.at(-1) ?? '').toContain('ended in'), 20_000);
    w.says(NOW);
    expect([w.runs.status().runs, upkeep()]).toEqual([[], undefined]);
    w.runs.dismiss(M);
    w.signIn();
    expect(upkeep()).toMatchObject({ stands: 'done' });
  });
});

describe('a quit', () => {
  it('before the last piece went: nothing began there, and the next start says that MAWS closed', async () => {
    w = await world();
    w.fetching = async () => void w.runs.close();
    w.app();
    await w.update();
    await vi.waitFor(() => expect(w.logs.at(-1) ?? '').toContain('stopped'), 20_000);
    expect(w.asked()).toMatchObject([{ step: 'checked' }]);
    w.app();
    expect(upkeep()).toMatchObject({ stands: 'closed' });
    expect([w.installs(), w.opens]).toEqual([[], 1]); // never begun again by itself
    w.runs.dismiss(M);
    expect(upkeep()).toBeUndefined();
  });
  it('of a second press before its last piece went tells of the first, which nobody told the end of', async () => {
    w = await world();
    w.dies(true);
    w.app();
    await w.update();
    await w.ended();
    const first = upkeep()!.at;
    w.fetching = async () => void w.runs.close();
    await w.update();
    await vi.waitFor(() => expect(w.logs.at(-1) ?? '').toContain('stopped'), 20_000);
    w.app();
    expect(upkeep()).toMatchObject({ stands: 'unknown', at: first });
  });
  it('after it: not known, until the machine says', async () => {
    w = await world();
    w.over = through(async (command, run) => {
      if (!command.includes('--if-newer')) return run();
      await run();
      void w.runs.close();
      throw { reason: 'connection-lost', technical: '' };
    });
    w.app();
    await w.update();
    await vi.waitFor(() => expect(w.logs.at(-1) ?? '').toContain('unknown'), 20_000);
    w.app();
    expect(upkeep()).toMatchObject({ stands: 'unknown' });
    w.says(NOW);
    expect(upkeep()?.stands).toBe('done');
    expect(w.opens).toBe(1);
  });
});

describe('a look', () => {
  it('is offered for a silent machine with a link, finds it stopped, and offers the start, which starts it once', async () => {
    w = await world({ state: SILENT });
    w.host.release(NEW, APP.sha!, APP.order);
    w.host.makeCurrent(NEW);
    w.host.stops();
    w.start = { start: 'start-1', live: false };
    w.app();
    expect(w.runs.status().offers).toEqual([{ machine: M, update: null, look: { host: 'mini' } }]);
    const found = await finding();
    expect(found).toMatchObject({ found: { is: 'stopped' }, build: { version: '0.26.0' }, press: { act: 'start' }, barred: null });
    expect(w.host.did()).toEqual([]);
    expect(await w.runs.begin(M, found.press!.question)).toMatchObject({ is: 'begun' });
    expect(w.prompts[0]).toMatch(/^Start MAWS on mini\n/);
    expect(await w.ended()).toEqual({ is: 'in' });
    expect(w.host.did()).toEqual(['--user start mawsd.service']);
    w.start = { start: 'start-2', live: true };
    w.says({ state: 'up', capabilities: [MACHINE_SAYS_CAPABILITY] });
    expect(upkeep()).toMatchObject({ act: 'start', stands: 'done' });
  });
  it('put away in another window while its press is confirmed leaves the press alone', async () => {
    w = await world({ state: SILENT });
    w.host.release(NEW, APP.sha!, APP.order);
    w.host.makeCurrent(NEW);
    w.host.stops();
    w.app();
    const { press } = await finding();
    w.confirming = async () => (w.runs.dismiss(M), true);
    expect(await w.runs.begin(M, press!.question)).toMatchObject({ is: 'begun' });
    expect(await w.ended()).toEqual({ is: 'in' });
  });
  it('a start of one that runs by then does nothing', async () => {
    w = await world({ state: SILENT });
    w.host.release(NEW, APP.sha!, APP.order);
    w.host.makeCurrent(NEW);
    w.host.stops();
    w.app();
    const { press } = await finding();
    w.host.runs(60, NEW);
    await w.runs.begin(M, press!.question);
    expect(await w.ended()).toEqual({ is: 'current' });
    expect([w.host.did(), upkeep()]).toEqual([[], undefined]);
  });
  it('a restart names the process that didn’t answer, and leaves another alone', async () => {
    w = await world({ state: SILENT });
    w.host.release(NEW, APP.sha!, APP.order);
    w.host.runs(41, NEW, 3);
    let at = Date.now();
    w.now = () => at;
    w.app({ sleep: async (ms) => void (at += ms) });
    const { found, press } = await finding();
    expect([found, press?.act]).toEqual([{ is: 'no-answer' }, 'restart']);
    w.host.runs(60, NEW);
    await w.runs.begin(M, press!.question);
    expect(w.prompts[0]).toContain(w.host.process(41));
    expect(await w.ended()).toMatchObject({ is: 'refused', why: 'changed' });
    expect(w.host.did()).toEqual([]);
  });
  it('of an older one offers the update, which names the release it read', async () => {
    w = await world({ state: SILENT });
    w.host.stops();
    w.app();
    const { press } = await finding();
    expect(press).toMatchObject({ act: 'update', facts: { from: { version: '0.25.0', commit: OLD_SHA.slice(0, 12) }, to: TO, ends: null, way: { by: 'ssh' } } });
    await w.runs.begin(M, press!.question);
    expect(await w.ended()).toEqual({ is: 'in' });
    expect(told(0)).toMatchObject({ ran: OLD });
  });
  it('offers no press to one who doesn’t own it, and says why', async () => {
    w = await world({ state: { ...SILENT, owner: false }, owners: false });
    w.host.stops();
    w.app();
    expect(await finding()).toMatchObject({ found: { is: 'stopped' }, press: null, barred: 'no-right' });
  });
  it.each([['unreachable', { is: 'ssh-silent', why: 'unreachable' }], ['auth', { is: 'untold', why: 'auth', values: {} }]])('of a machine whose ssh says %s', async (reason, found) => {
    w = await world({ state: SILENT });
    w.opening = async () => {
      throw { reason, technical: 't' };
    };
    w.app();
    expect(await finding()).toMatchObject({ found, press: null });
  });
  it('stopped by the person is no finding', async () => {
    w = await world({ state: SILENT });
    w.opening = (_ask, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject({ reason: 'cancelled', technical: '' })));
    w.app();
    await w.runs.look(M);
    expect(w.runs.cancel(1)).toBe(true);
    expect(await w.ended()).toMatchObject({ is: 'refused', why: 'stopped' });
  });
  it('what was found for one person isn’t shown to the next', async () => {
    w = await world({ state: SILENT });
    w.host.stops();
    w.app();
    const { press } = await finding();
    w.signOut();
    expect(w.runs.status().runs).toEqual([]);
    w.signIn();
    expect(await w.runs.begin(M, press!.question)).toEqual({ is: 'refused', why: 'changed' });
  });
  it('a start whose answer didn’t come is not known, and not begun again', async () => {
    w = await world({ state: SILENT });
    w.host.release(NEW, APP.sha!, APP.order);
    w.host.makeCurrent(NEW);
    w.host.stops();
    w.app();
    const { press } = await finding();
    w.over = through(async (command, run) => {
      await run();
      if (command.includes('act=start')) throw new SshTimeout(1);
      return run();
    });
    await w.runs.begin(M, press!.question);
    expect(await w.ended()).toEqual({ is: 'unknown' });
    expect(upkeep()).toMatchObject({ act: 'start', stands: 'unknown' });
    expect(w.host.did()).toEqual(['--user start mawsd.service']);
  });
  it('a start whose script was killed is broken off, and may have been made', async () => {
    w = await world({ state: SILENT });
    w.host.release(NEW, APP.sha!, APP.order);
    w.host.makeCurrent(NEW);
    w.host.stops();
    w.app();
    const { press } = await finding();
    w.over = through(async (command, run) => (command.includes('act=start') ? { code: 137, stdout: '', stderr: 'Killed' } : run()));
    await w.runs.begin(M, press!.question);
    expect(await w.ended()).toMatchObject({ is: 'refused', why: 'broken-off' });
    expect(upkeep()).toMatchObject({ act: 'start', stands: 'unknown' });
  });
  it('an update of one whose service couldn’t be told changes nothing', async () => {
    w = await world();
    w.host.set('invocation', '');
    w.app();
    await w.update();
    expect(await w.ended()).toMatchObject({ is: 'refused', why: 'unreadable', step: 'checking' });
    expect(w.installs()).toEqual([]);
  });
  it('of a Mac restarts it by launchd, and never offers an update', async () => {
    w = await world({ os: 'Darwin', state: SILENT });
    w.app();
    const { press } = await finding();
    expect(press?.act).toBe('start');
    await w.runs.begin(M, press!.question);
    expect(await w.ended()).toEqual({ is: 'in' });
    expect(w.host.did()).toHaveLength(1);
  });
});

it('writes nothing of a person, a name or a folder', async () => {
  w = await world();
  w.app();
  await w.update();
  await w.ended();
  const text = readFileSync(w.file, 'utf8');
  for (const word of ['mini', w.me, 'owner@example.com', w.host.home]) expect(text).not.toContain(word);
});
