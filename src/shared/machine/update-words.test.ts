// The words of an update of another machine's MAWS, of a look at a silent one over SSH and of the start or restart it offers
// (docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md): what each question says and leaves open, a run as it
// goes, every end of one by its reason, and what each fact that is taken away leaves.
import { describe, expect, it } from 'vitest';
import type { MachineState } from '../ipc/schema/machines';
import type { MachineRef } from './ref';
import { ASK_REFUSALS, BARRED, BEGIN_REFUSALS, UNTOLD, UPKEEP_REFUSALS, UPKEEP_STANDS, type Build, type Finding, type Found, type RunEnd, type UpdateFacts, type Upkeep, type UpkeepRun } from './update';
import { askRefusal, beginRefusal, buildNames, endWords, foundWords, ranWords, restartQuestion, standsWords, stepsOf, updateQuestion, wayWords } from './update-words';

const NOW = new Date(2026, 11, 30, 10, 45).getTime();
const at = (min: number) => new Date(NOW - min * 60_000).toISOString();
const OLD = { version: '1.21.3', commit: '0f1e2d3c4b5a' };
const NEW = { version: '1.24.0', commit: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678' };
const ALL = { stops: true, goesOn: true };
const page = { kind: 'page', session: 's1' } as const;
const session = { kind: 'session', session: 's1' } as const;
const facts = (more: Partial<UpdateFacts> = {}): UpdateFacts => ({ from: OLD, to: NEW, way: { by: 'ssh', host: 'dev@build-box' }, ends: { stops: [page], goesOn: [session], known: ALL }, asOf: at(2), ...more });
const ask = (more: Partial<UpdateFacts> = {}, found?: Found['is']) => updateQuestion('studio', facts(more), NOW, found);
const LATER = 'Chats take the new version by themselves at a quiet moment. Terminals stay in the older one until they end.';
const DROPS = 'Connections to studio and its forwarded ports drop for a moment.';
const SETUP = 'Any list of setup changes still running there stops.';
const OTHERS = 'Other people’s work there may be interrupted.';

describe('the question before an update', () => {
  it('says when it was read once that is over a minute ago', () => {
    expect(ask({ asOf: at(0.9) }).asOf).toBeNull();
    expect(ask({ asOf: at(1) }).asOf).toBe('As of 10:44 AM.');
  });

  it('says from what to what, which way, what stops and what goes on, and when that was read', () => {
    expect(ask()).toEqual({
      title: 'Update MAWS on studio?',
      lead: 'From 1.21.3 to 1.24.0, the same as on this Mac. It goes over SSH, to dev@build-box.',
      stops: [DROPS, SETUP, OTHERS],
      goesOn: [LATER],
      asOf: 'As of 10:43 AM.',
      act: 'Update MAWS',
    });
  });

  it('says of each fact that wasn’t told that it isn’t known, and claims nothing in its place', () => {
    expect(ask({ from: null }).lead).toBe('To 1.24.0, the same as on this Mac. Which version runs there now isn’t known. It goes over SSH, to dev@build-box.');
    expect(ask({ ends: null })).toMatchObject({ stops: ['What this stops isn’t known.', DROPS, SETUP, OTHERS], goesOn: ['Chats and terminals.', LATER] });
    expect(ask({ ends: { stops: [], goesOn: [], known: { stops: false, goesOn: false } } })).toMatchObject({ stops: ['What this stops isn’t known.', DROPS, SETUP, OTHERS], goesOn: ['Chats and terminals.', LATER] });
    expect(ask({ ends: { stops: [page], goesOn: [session], known: { stops: false, goesOn: false } } })).toMatchObject({ stops: ['What else stops isn’t known.', DROPS, SETUP, OTHERS], goesOn: ['There may be more that isn’t known here.', LATER] });
  });

  it('with nothing listed, all of it known: the moment’s cut, and that chats and terminals go on', () => {
    expect(ask({ ends: { stops: [], goesOn: [], known: ALL } })).toMatchObject({ stops: [DROPS, SETUP, OTHERS], goesOn: ['Chats and terminals.', LATER] });
  });

  it('of a machine where MAWS isn’t running: no connection there is left to drop', () => {
    expect(ask({ ends: null }, 'stopped').stops).toEqual(['What this stops isn’t known.', OTHERS]);
  });

  it('done there, where no press here does it', () => {
    expect(ask({ way: { by: 'line' } })).toMatchObject({ title: 'Update MAWS on studio', lead: 'From 1.21.3 to 1.24.0, the same as on this Mac.', act: null });
  });

  it('in a terminal there that this Mac may open: a question with a press, and who runs the line', () => {
    const asked = updateQuestion('studio', facts({ way: { by: 'line' } }), NOW, undefined, true);
    expect(asked).toMatchObject({ title: 'Update MAWS on studio?', act: 'Open a terminal there' });
    expect(asked.lead).toBe('From 1.21.3 to 1.24.0, the same as on this Mac. It is done in a terminal on studio: MAWS types the line, and you press Return to run it.');
  });

  it('tells two builds of one number apart', () => {
    expect(buildNames({ version: '1.24.0', commit: '0f1e2d3c4b5a' }, NEW)).toEqual({ from: '1.24.0 (build 0f1e2d3)', to: '1.24.0 (build a1b2c3d)' });
    expect(buildNames({ version: null, commit: '0f1e2d3c4b5a' }, NEW)).toEqual({ from: 'build 0f1e2d3', to: '1.24.0' });
    expect(buildNames({ version: null, commit: null }, NEW).from).toBeNull();
  });

  it('of a restart: what drops, and that chats and terminals go on', () => {
    expect(restartQuestion('studio')).toEqual({ title: 'Restart MAWS on studio?', lead: null, stops: [DROPS, 'Pages agents have open there close.', SETUP, OTHERS], goesOn: ['Chats and terminals.'], asOf: null, act: 'Restart MAWS' });
  });
});

describe('the ways without a link', () => {
  it('Linux: its own line; a Mac: at the Mac; one that hasn’t said what it is: both', () => {
    expect(wayWords({ by: 'ssh', host: 'h' }, 'studio', 'own')).toBeNull();
    expect(wayWords({ by: 'line' }, 'studio', 'curl x | sh')).toEqual({ words: 'To update it, run this in a terminal on studio:', line: 'curl x | sh' });
    expect(wayWords({ by: 'line' }, 'studio', null)).toEqual({ words: 'MAWS on studio is updated at studio. This build of MAWS has no line for it to run.', line: null });
    expect(wayWords({ by: 'there' }, 'studio', 'own')).toEqual({ words: 'MAWS on studio is updated at studio: install the newer MAWS there and open it.', line: null });
    expect(wayWords({ by: 'unsaid' }, 'studio', 'own')).toEqual({ words: 'MAWS on studio is updated at studio. If it is a Mac, install the newer MAWS there and open it. If it runs Linux, run this there:', line: 'own' });
    expect(wayWords({ by: 'unsaid' }, 'studio', null)).toEqual({ words: 'MAWS on studio is updated at studio. If it is a Mac, install the newer MAWS there and open it.', line: null });
  });
});

describe('what came of the line that was run there', () => {
  const ran = (now: Build | null, to: Build = NEW) => ranWords('studio', { from: OLD, to }, now);
  it('is the machine’s own build: the one asked for, the one from before, another, or none it says', () => {
    expect(ran({ version: '1.24.0', commit: 'a1b2c3d4e' })).toEqual({ is: 'done', words: 'studio runs MAWS 1.24.0 now.' });
    expect(ran(OLD)).toEqual({ is: 'not', words: 'It ended, and studio still runs MAWS 1.21.3.' });
    expect(ran({ version: '1.21.3', commit: null })).toEqual({ is: 'not', words: 'It ended, and studio still runs MAWS 1.21.3.' });
    expect(ran({ version: '1.22.0', commit: 'ffffffffffff' })).toEqual({ is: 'not', words: 'It ended, and studio runs MAWS 1.22.0.' });
    expect(ran({ version: '1.24.0', commit: 'ffffffffffff' })).toEqual({ is: 'not', words: 'It ended, and studio runs MAWS 1.24.0 (build fffffff).' });
    expect(ran(null)).toEqual({ is: 'not', words: 'It ended, and studio doesn’t say which MAWS it runs.' });
  });
});

const MB = 1_000_000;
const run = (more: Partial<UpkeepRun> = {}): UpkeepRun => ({ run: 1, machine: 'StudioMachineRef000000' as MachineRef, host: 'dev@build-box', act: 'update', step: 'connecting', progress: null, prompt: null, stoppable: true, end: null, ...more });
const steps = (more: Partial<UpkeepRun>, to: typeof NEW | null = NEW) => stepsOf(run(more), 'studio', to).map(({ state, words }) => `${state}: ${words}`);

describe('a run as it goes', () => {
  it('an update: what is done, what is under way with its bytes, and what is still to come', () => {
    expect(steps({})).toEqual(['running: Connecting to dev@build-box', 'waiting: Check what runs there', 'waiting: Get MAWS 1.24.0 there', 'waiting: Restart MAWS there']);
    expect(steps({ step: 'checking' })).toEqual(['done: Connected to dev@build-box', 'running: Checking what runs there', 'waiting: Get MAWS 1.24.0 there', 'waiting: Restart MAWS there']);
    expect(steps({ step: 'fetching', progress: { done: 12 * MB, total: 48 * MB } })[2]).toBe('running: Downloading MAWS 1.24.0 to this Mac, 12 of 48 MB');
    expect(steps({ step: 'copying', progress: { done: 3 * MB, total: null } })[2]).toBe('running: Copying MAWS 1.24.0 to studio, 3 MB');
    expect(steps({ step: 'copying' })[2]).toBe('running: Copying MAWS 1.24.0 to studio');
    expect(steps({ step: 'acting' })).toEqual(['done: Connected to dev@build-box', 'done: Checked what runs there', 'done: MAWS 1.24.0 copied to studio', 'running: Installing it and restarting MAWS there']);
    expect(steps({ step: 'fetching' }, null)[2], 'the build asked for isn’t told').toBe('running: Downloading the new MAWS to this Mac');
  });
  it('the others: only their own steps', () => {
    expect(steps({ act: 'look', step: 'checking' })).toEqual(['done: Connected to dev@build-box', 'running: Looking whether MAWS runs there']);
    expect(steps({ act: 'start', step: 'acting' })).toEqual(['done: Connected to dev@build-box', 'running: Starting MAWS there']);
    expect(steps({ act: 'restart' })).toEqual(['running: Connecting to dev@build-box', 'waiting: Restart MAWS there']);
  });
});

const JARGON = /mawsd|systemd|glibc|musl|profile|launchd|linger|known_hosts|\bref\b|undefined|null|NaN|\{/;
const refused = (why: Extract<RunEnd, { is: 'refused' }>['why'], values: Record<string, string> = {}): RunEnd & { is: 'refused' } => ({ is: 'refused', why, step: 'checking', values, technical: '' });
const end = (one: RunEnd, act: UpkeepRun['act'] = 'update') => endWords(run({ act, end: one }), 'studio', NEW)!;

describe('how a run ended', () => {
  it('says of every reason, for every act, what kept it from being done, in plain words and with nothing missing', () => {
    for (const act of ['update', 'start', 'restart', 'look'] as const)
      for (const why of UPKEEP_REFUSALS) {
        const told = end(refused(why), act);
        const all = `${told.title} ${told.words} ${told.there?.words ?? ''}`;
        expect(all, `${act} ${why}`).not.toMatch(JARGON);
        expect(told.words, `${act} ${why}`).toMatch(/[.:]$/);
      }
  });
  it('that nothing was changed, but where that isn’t so', () => {
    const title = (why: Parameters<typeof refused>[0], act: UpkeepRun['act'] = 'update') => end(refused(why), act).title;
    expect(title('no-room')).toBe('MAWS on studio wasn’t updated, and nothing was changed there.');
    expect(title('no-room', 'start')).toBe('MAWS on studio wasn’t started, and nothing was changed there.');
    expect(title('auth', 'restart')).toBe('MAWS on studio wasn’t restarted, and nothing was changed there.');
    expect(title('stopped', 'look')).toBe('studio wasn’t looked at.');
    expect(title('install')).toBe('MAWS on studio wasn’t updated.');
    expect(title('not-running')).toBe('MAWS on studio wasn’t updated.');
    expect(title('broken-off')).toBe('The update of studio was broken off.');
    expect(title('broken-off', 'restart')).toBe('The restart of MAWS on studio was broken off.');
  });
  it.each<[string, RunEnd, string, string | undefined]>([
    ['no room', refused('no-room', { n: '212' }), 'studio is too full for it: it needs 212 MB free in your home folder there. Free some, then try again.', undefined],
    ['no room, how much isn’t told', refused('no-room'), 'studio is too full for it. Free some space in your home folder there, then try again.', undefined],
    ['another key', refused('another-key'), 'The machine at dev@build-box says it is studio, but its key isn’t the one your org has.', undefined],
    ['changed, and to what', refused('changed', { version: '1.23.0' }), 'It runs MAWS 1.23.0 now, which isn’t what you were asked about. Ask again to see what is there now.', undefined],
    ['changed', refused('changed'), 'What runs there has changed since you were asked. Ask again to see what is there now.', undefined],
    ['a host key that changed', refused('host-key-changed', { hostname: '[build-box]:2222', file: '/Users/j/my hosts' }), 'SSH finds another key at dev@build-box than this Mac knows. Only if you expected that, remove the old one with this line on this Mac, then try again:', 'ssh-keygen -f \'/Users/j/my hosts\' -R \'[build-box]:2222\''],
    ['a host key that changed, which isn’t told', refused('host-key-changed'), 'SSH finds another key at dev@build-box than this Mac knows. Only if you expected that, remove the old one from this Mac, then try again.', undefined],
    ['the user’s services end with their sign-in', refused('linger', { user: 'dev' }), 'MAWS would stop there as soon as you sign out. Allow it to go on with this line on studio, then try again:', 'sudo loginctl enable-linger dev'],
    ['the same, for a name no shell should get', refused('linger', { user: 'dev; rm -r ~' }), 'MAWS would stop there as soon as you sign out. Whoever runs studio can allow it to go on.', undefined],
    ['a Mac behind the link', refused('unsupported', { os: 'Darwin', arch: 'arm64' }), 'studio is a Mac, and a Mac isn’t updated over SSH. Install the newer MAWS there and open it.', undefined],
    ['no MAWS for it', refused('unsupported', { os: 'FreeBSD', arch: 'amd64' }), 'There is no MAWS for FreeBSD (amd64), which it runs.', undefined],
    ['broken off', refused('broken-off'), 'Either version may run there now. Update it again, and it is completed.', undefined],
    ['it runs already', { is: 'current' }, 'studio runs MAWS 1.24.0 already, so nothing was done there.', undefined],
  ])('%s', (_, one, words, line) => {
    const told = end(one);
    expect(told.there === null ? told.words : told.there.words).toBe(words);
    expect(told.there?.line ?? undefined).toBe(line);
  });
  it('a start found it running', () => expect(end({ is: 'current' }, 'start')).toMatchObject({ title: null, words: 'MAWS ran on studio by then, so nothing was done there.' }));
  it('leaves what the machine has to say to the machine', () => {
    expect(endWords(run({ end: { is: 'in' } }), 'studio', NEW)).toBeNull();
    expect(endWords(run({ end: { is: 'unknown' } }), 'studio', NEW)).toBeNull();
    expect(endWords(run(), 'studio', NEW)).toBeNull();
  });
});

const found = (one: Found, more: Partial<Finding> = {}, platform?: 'darwin' | 'linux') => foundWords({ found: one, at: at(2), build: null, press: null, barred: null, ...more }, 'studio', 'dev@build-box', NOW, platform);
const START = { act: 'start', question: '1' } as const;
const UPDATE = { act: 'update', question: '1', facts: facts({ ends: null }) } as const;

describe('what a look found', () => {
  it.each<[string, Found, string]>([
    ['SSH is silent too', { is: 'ssh-silent', why: 'unreachable' }, 'studio doesn’t answer over SSH either. Nothing can be done from here.'],
    ['the connection ended', { is: 'ssh-silent', why: 'connection-lost' }, 'studio doesn’t answer over SSH either. Nothing can be done from here.'],
    ['no such host', { is: 'ssh-silent', why: 'no-such-host' }, 'This Mac can’t find dev@build-box, which is studio over SSH. If that is a name of your own network, connect to it, then look again.'],
    ['its port is shut', { is: 'ssh-silent', why: 'refused-port' }, 'studio is on, but takes no SSH connections. Nothing can be done from here.'],
    ['another machine', { is: 'another', what: 'ref' }, 'The machine at dev@build-box isn’t studio. Nothing can be done from here.'],
    ['another key', { is: 'another', what: 'key' }, 'The machine at dev@build-box says it is studio, but its key isn’t the one your org has. Nothing can be done from here.'],
    ['it runs and answers', { is: 'runs' }, 'MAWS runs on studio. What is in the way is between this Mac and studio.'],
  ])('%s', (_, one, words) => expect(found(one)).toEqual({ words, there: null, asOf: 'Looked at 10:43 AM.' }));

  it('that it isn’t running, and what is offered for it stands beside', () => {
    expect(found({ is: 'stopped', failing: false }, { press: START }).words).toBe('MAWS isn’t running on studio.');
    expect(found({ is: 'stopped', failing: true }, { press: START }).words).toBe('MAWS isn’t running on studio. It ended again each time it was started.');
    expect(found({ is: 'no-answer' }, { press: { act: 'restart', question: '1' } }).words).toBe('MAWS runs on studio, but doesn’t answer.');
  });

  it('that it is older too, by its number, whichever way it was found; and of one that runs and answers never that an update mends the way there', () => {
    const older = { press: UPDATE, build: OLD };
    expect(found({ is: 'stopped', failing: false }, older).words).toBe('MAWS isn’t running on studio. The version there, 1.21.3, is older than this Mac’s.');
    expect(found({ is: 'no-answer' }, older).words).toBe('MAWS runs on studio, but doesn’t answer. The version there, 1.21.3, is older than this Mac’s.');
    expect(found({ is: 'runs' }, older).words).toBe('MAWS runs on studio. What is in the way is between this Mac and studio, and an update doesn’t change that. The version there, 1.21.3, is older than this Mac’s.');
    expect(found({ is: 'stopped', failing: false }, { press: UPDATE }).words, 'its number wasn’t read').toBe('MAWS isn’t running on studio. The version there is older than this Mac’s.');
  });

  it('why a press isn’t theirs', () => {
    expect(found({ is: 'stopped', failing: false }, { barred: 'no-right' }).words).toBe('MAWS isn’t running on studio. You may not manage studio, so it can’t be started from here.');
    expect(found({ is: 'no-answer' }, { barred: 'no-right' }).words).toContain('so it can’t be restarted from here.');
    expect(found({ is: 'stopped', failing: false }, { barred: 'read-only' }).words).toContain('studio is set read-only');
    for (const barred of BARRED) expect(found({ is: 'runs' }, { barred }).words).not.toMatch(JARGON);
  });

  it('what couldn’t be told, each with what to do there', () => {
    for (const why of UNTOLD) {
      const told = found({ is: 'untold', why, values: {} });
      expect(`${told.words} ${told.there?.words ?? ''}`, why).not.toMatch(JARGON);
      expect(told.words.length, why).toBeGreaterThan(20);
    }
    expect(found({ is: 'untold', why: 'not-loaded', values: {} }).words).toBe('Whether MAWS runs couldn’t be told: nobody is signed in at studio, or MAWS wasn’t opened there since. Sign in at studio and open MAWS.');
    expect(found({ is: 'untold', why: 'no-service', values: {} }, {}, 'darwin').words).toBe('MAWS is on studio, but nothing starts it there. Open MAWS at studio.');
    expect(found({ is: 'untold', why: 'no-service', values: {} }, {}, 'linux').words).toBe('MAWS is on studio, but nothing starts it there. Install it there again.');
    expect(found({ is: 'untold', why: 'host-key-changed', values: { hostname: 'build-box', file: '/k' } }).there).toEqual({ words: 'SSH finds another key at dev@build-box than this Mac knows. Only if you expected that, remove the old one with this line on this Mac, then look again:', line: 'ssh-keygen -f \'/k\' -R \'build-box\'' });
  });
});

const entry = (more: Partial<Upkeep>, up = false): MachineState => ({
  ref: 'StudioMachineRef000000' as MachineRef, name: 'studio', local: false, state: up ? 'up' : 'down', since: at(20), generation: 1,
  upkeep: { act: 'update', at: at(2), to: NEW, stands: 'in', build: null, quiet: null, until: null, ...more },
});
const stands = (more: Partial<Upkeep>, up = false) => standsWords(entry(more, up), NOW);

describe('what became of it, by the machine’s own word', () => {
  it.each<[string, Partial<Upkeep>, boolean, string | null]>([
    ['a run is at it', { stands: 'going' }, false, null],
    ['done there, and silent since', { stands: 'in' }, false, 'The update you asked for at 10:43 AM is installed, and studio hasn’t answered since.'],
    ['done there, and what answers is still the older one', { stands: 'in' }, true, 'The update you asked for at 10:43 AM is installed, and studio hasn’t said yet that it runs it.'],
    ['nobody said, and it may go on', { stands: 'unknown', until: at(-10) }, false, 'Whether the update you asked for at 10:43 AM happened isn’t known yet: studio hasn’t said. It may still be going on there until 10:55 AM.'],
    ['nobody said, and it is over', { stands: 'unknown', until: at(1) }, false, 'Whether the update you asked for at 10:43 AM happened isn’t known yet: studio hasn’t said. This page says it once studio answers.'],
    ['closed before it began', { stands: 'closed' }, true, 'MAWS closed on this Mac before the update you asked for at 10:43 AM began, so nothing was changed on studio.'],
    ['done', { stands: 'done', build: NEW }, true, 'studio runs MAWS 1.24.0 now, as you asked at 10:43 AM.'],
    ['done, its number not told', { stands: 'done', build: { version: null, commit: NEW.commit } }, true, 'studio runs MAWS 1.24.0 now, as you asked at 10:43 AM.'],
    ['it runs what it ran', { stands: 'undone', build: OLD }, true, 'The update you asked for at 10:43 AM didn’t happen: studio still runs MAWS 1.21.3.'],
    ['it runs what it ran, unnamed', { stands: 'undone', build: { version: null, commit: null } }, true, 'The update you asked for at 10:43 AM didn’t happen: studio still runs the MAWS from before.'],
    ['neither', { stands: 'other', build: { version: '1.23.0', commit: 'cccccccccccc' } }, true, 'studio runs MAWS 1.23.0 now. That is neither the one from before nor 1.24.0, which you asked for at 10:43 AM.'],
    ['a start, done', { act: 'start', to: null, stands: 'done' }, true, 'MAWS on studio was started, as you asked at 10:43 AM.'],
    ['a restart, done', { act: 'restart', to: null, stands: 'done' }, true, 'MAWS on studio was restarted, as you asked at 10:43 AM.'],
    ['a restart that didn’t happen', { act: 'restart', to: null, stands: 'undone' }, true, 'The restart you asked for at 10:43 AM didn’t happen: MAWS on studio runs on as before.'],
    ['a restart nobody can tell of', { act: 'restart', to: null, stands: 'lost' }, true, 'studio answers, and can’t say whether the restart you asked for at 10:43 AM happened.'],
    ['a start that is in', { act: 'start', to: null, stands: 'in' }, false, 'MAWS on studio was started, as you asked at 10:43 AM, and studio hasn’t answered since.'],
  ])('%s', (_, more, up, words) => expect(stands(more, up)).toBe(words));

  it('has words for every state of every act', () => {
    for (const act of ['update', 'start', 'restart'] as const) for (const each of UPKEEP_STANDS) for (const up of [true, false]) if (each !== 'going') expect(stands({ act, stands: each, to: act === 'update' ? NEW : null }, up), `${act} ${each}`).not.toMatch(JARGON);
  });
});

describe('why nothing was begun', () => {
  it('has plain words for every reason', () => {
    for (const why of ASK_REFUSALS) expect(askRefusal(why, 'studio')).toMatch(/^[^{]+\.$/);
    for (const act of ['update', 'start', 'restart', 'look'] as const) for (const why of BEGIN_REFUSALS) expect(beginRefusal(why, 'studio', act), why).not.toMatch(JARGON);
    expect(beginRefusal('not-confirmed', 'studio', 'update')).toBe('It wasn’t confirmed, so nothing was done.');
  });
});
