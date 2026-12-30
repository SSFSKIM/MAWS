// What a machine's page says at its head and of what works there: it answers whether one can work there, claims nothing
// that nobody said, and gives what isn't of now its time.
import { describe, expect, it } from 'vitest';
import type { MachineSaid, MachineState } from '../ipc/schema/machines';
import { conditionOf, type LinkWhy } from './condition';
import { checkedAt, checkedWords, headOf, versionsOf, worksOf } from './page-words';
import type { MachineRef } from './ref';
import type { Upkeep } from './update';
import { MACHINE_SAYS_CAPABILITY, NEEDS, type MachineFacts, type MachineMay, type Part, type PartSays } from './says';

const NOW = new Date(2026, 11, 30, 10, 41).getTime();
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const HOUR = 3_600_000;
const PEERS = [MACHINE_SAYS_CAPABILITY, 'rl2.executor.pty-host', 'rl2.streams', 'rl2.folders', 'rl2.read-open'];
const MAY: MachineMay = { chat: true, terminal: true, folder: true, manage: true };
const PARTS: MachineFacts['parts'] = {
  maws: { is: 'ok', version: '1.24.0', built: ago(28 * 24 * HOUR) }, chats: { is: 'ok' }, terminals: { is: 'ok' },
  claude: { is: 'ok', version: '2.9.4', looked: ago(5_000) }, sminos: { is: 'ok', version: '2.151.0', can: [] },
};
const facts = (given: Partial<Record<Part, PartSays | undefined>> = {}): MachineFacts => ({ platform: 'darwin', needs: NEEDS, parts: { ...PARTS, ...given } });
type Heard = NonNullable<MachineSaid['heard']>;
const machine = (more: Partial<MachineState> = {}, heard: Partial<Heard> | null = {}, said: Partial<MachineSaid> = {}): MachineState => ({
  ref: 'StudioMachineRef000000' as MachineRef, name: 'studio', local: false, state: 'up', since: ago(24 * HOUR), generation: 1, capabilities: PEERS, rights: ['spawn', 'shell', 'machine-admin'], owner: true, build: '1.24.0+aaaa',
  said: { ...(heard !== null && { heard: { at: ago(0), live: true, may: MAY, facts: facts(), ...heard } as Heard }), ...said },
  ...more,
});
const HERE = '1.24.0+aaaa';
const DOWN = { state: 'down', since: ago(HOUR), capabilities: undefined, rights: undefined, build: undefined } as const;
const silent = (heard: Partial<Heard> | null = {}) => machine(DOWN, heard === null ? null : { at: ago(HOUR), live: false, may: undefined, ...heard });
const page = (entry: MachineState, hub: LinkWhy['hub'] = 'connected', heard: number | null = NOW - HOUR, here = false) => {
  const condition = conditionOf(entry, NOW, { here, hub });
  return { head: headOf(entry, condition, NOW, { heard, hub }), works: worksOf(entry, condition, NOW).map(({ words }) => words), versions: versionsOf(entry, condition, HERE, NOW) };
};
const heads = (entry: MachineState) => page(entry).head;

describe('the head of a machine’s page', () => {
  it('says one can work there, and nothing more, where all of it does', () => {
    expect(heads(machine())).toEqual({ words: 'You can work on studio', more: [] });
  });

  it('says that it doesn’t answer, since when, and that nobody knows why', () => {
    expect(heads(silent())).toEqual({
      words: 'studio doesn’t answer',
      more: ['Last heard from at 9:41 AM, 1 hour ago.', 'This Mac is online and keeps trying, and the hub answers.', 'Nobody can tell from here whether studio is off, asleep or off its network.'],
    });
    expect(page(silent(), null, null).head.more.slice(0, 2)).toEqual(['When it was last heard from isn’t known here.', 'This Mac is online and keeps trying.']);
    expect(page(silent(), null, NOW - 20_000).head.more[0], 'its time alone, not “now”').toMatch(/^Last heard from at 10:4\d AM\.$/);
    expect(page(silent(), null, NOW - 50 * HOUR).head.more[0]).toBe('Last heard from at Dec 28, 8:41 AM, 2 days ago.');
  });

  it.each<[string, MachineState, string, string | undefined]>([
    ['chats stopped', machine({}, { facts: facts({ chats: { is: 'down', why: 'stopped' } }) }), 'The part of MAWS that runs chats on studio has stopped', 'No chat there can be started, read or answered until it runs again.'],
    ['signed out', machine({}, { facts: facts({ claude: { is: 'signed-out', looked: ago(1_000) } }) }), 'Claude Code on studio isn’t signed in', 'Chats there get no answer until somebody signs in.'],
    ['no right to anything', machine({ rights: [], owner: false }, { may: { chat: false, terminal: false, folder: false, manage: false }, facts: undefined }), 'You can’t start work on studio', undefined],
    ['read-only', machine({}, { may: { chat: false, terminal: false, folder: true, manage: true, closed: 'read-only' } }), 'studio is set read-only, so nothing can be started or changed there from here', undefined],
    ['this Mac offline', silent(), 'This Mac is offline', undefined],
  ])('leads with what keeps chats from it: %s', (_, entry, words, more) => {
    const { head } = page(entry, 'connected', NOW - HOUR, words === 'This Mac is offline');
    expect(head.words).toBe(words);
    expect(head.more[0]).toBe(more);
  });

  it('says what else is in the way beside what works', () => {
    expect(heads(machine({}, { facts: facts({ sminos: { is: 'down', why: 'not-running', looked: ago(1_000) } }) }))).toEqual({
      words: 'You can work on studio, except in terminal sessions',
      more: ['sminos isn’t running on studio.', 'Sessions started in a terminal can’t be answered or stopped from here until it does. They don’t end because of it.'],
    });
    const older = machine({ capabilities: PEERS.filter((name) => name !== 'rl2.folders') });
    expect(heads(older)).toEqual({ words: 'You can work on studio, but not open a folder', more: ['Opening folders needs a newer MAWS than the one on studio.'] });
    expect(heads(machine({}, { may: { ...MAY, terminal: false, folder: false } })).words).toBe('You can work on studio, but not open a terminal or open a folder');
  });

  it('claims no more than that it answers where nobody said what works', () => {
    const old = machine({ capabilities: ['rl2.executor.pty-host', 'rl2.streams', 'rl2.folders', 'rl2.read-open'] }, null);
    expect(heads(old)).toEqual({ words: 'studio answers', more: ['What works there isn’t known: the MAWS on studio is too old to say.'] });
    expect(heads(machine({}, null, { check: 'asking' }))).toEqual({ words: 'studio answers', more: [] });
    expect(heads(machine({}, { facts: facts({ claude: undefined }) })).words).toBe('studio answers');
  });

  it('says that a check wasn’t answered, over what was known', () => {
    expect(heads(machine({}, { at: ago(5 * 60_000) }, { check: 'failed' })).more).toEqual(['What is below is from 5 minutes ago; studio answers, but not the last check.']);
  });

  it('stands on an older look while the next is out, and not once that failed', () => {
    const old = facts({ claude: { is: 'ok', version: '2.9.4', looked: ago(24 * HOUR) } });
    expect(heads(machine({}, { facts: old }, { check: 'asking' })).words).toBe('You can work on studio');
    const failed = page(machine({}, { facts: old }, { check: 'failed' }));
    expect(failed.versions.rest[0]!.words).toBe('Claude Code 2.9.4, signed in, as of 1 day ago');
    expect(heads(machine({}, {}, { check: 'failed' })).words, 'a look of a moment ago is a look all the same').toBe('studio answers');
    expect(failed.head.words).toBe('studio answers');
    expect(failed.works).toEqual(['Sessions in a terminal, terminals, files and pages.', 'Not known: chats']);
  });

  it('says it is on its way there', () => {
    expect(heads(machine({ ...DOWN, state: 'connecting' })).words).toBe('Connecting to studio…');
    expect(heads(machine({ ...DOWN, since: ago(1_000) })).words).toBe('Reconnecting to studio…');
  });
});

describe('the head while an update, a start or a restart over SSH is under way', () => {
  const upkeep = (more: Partial<Upkeep>): Pick<MachineState, 'upkeep'> => ({ upkeep: { act: 'update', at: ago(120_000), to: null, stands: 'going', build: null, quiet: null, until: null, ...more } });
  const STOPS_FOR_A_MOMENT = 'studio stops answering for a moment while MAWS restarts there, and this page says when it is back.';

  it('says that it is, when it was asked for, and that the machine serves on until then', () => {
    expect(heads(machine(upkeep({})))).toEqual({ words: 'studio is being updated', more: ['You asked for it at 10:39 AM.', 'Until MAWS restarts there, it goes on as before.'] });
  });
  it('says of the silence it makes that it is the update’s, and nothing of why else a machine is silent', () => {
    for (const since of [30_000, 90_000]) expect(heads(machine({ ...DOWN, since: ago(since), ...upkeep({ quiet: ago(100_000) }) }))).toEqual({ words: 'studio is being updated', more: ['You asked for it at 10:39 AM.', STOPS_FOR_A_MOMENT] });
    expect(heads(machine({ ...DOWN, since: ago(90_000), ...upkeep({ quiet: ago(100_000), stands: 'in' }) })).more, 'when it was asked for is said with what became of it').toEqual([STOPS_FOR_A_MOMENT]);
  });
  it('of a silent machine that is started: what is done, and when the page says more', () => {
    expect(heads(machine({ ...DOWN, ...upkeep({ act: 'start' }) }))).toEqual({ words: 'MAWS on studio is starting', more: ['You asked for it at 10:39 AM.', 'This page says when studio answers.'] });
  });
  it('of one that was silent before an update: nothing of a moment’s silence', () => {
    for (const quiet of [null, ago(100_000)]) expect(heads(machine({ ...DOWN, ...upkeep({ quiet }) })).more).toEqual(['You asked for it at 10:39 AM.', 'This page says when studio answers.']);
  });
  it('keeps what else is in the way', () => {
    expect(heads(machine(upkeep({}), { facts: facts({ chats: { is: 'down', why: 'stopped' } }) })).more.at(-1)).toBe('The part of MAWS that runs chats on studio has stopped.');
  });
  it('and once five minutes have passed the machine is told as it is', () => {
    expect(heads(machine({ ...DOWN, ...upkeep({ quiet: ago(300_000), stands: 'in' }) })).words).toBe('studio doesn’t answer');
  });
});

describe('what works there', () => {
  it('names each once, by whether it works, isn’t there yet, isn’t theirs or isn’t known', () => {
    expect(page(machine()).works).toEqual(['Chats, sessions in a terminal, terminals, files and pages.']);
    expect(page(machine({}, { facts: facts({ claude: { is: 'signed-out', looked: ago(1_000) } }) })).works).toEqual(['Sessions in a terminal, terminals, files and pages.', 'Not now: chats']);
    expect(page(machine({ capabilities: PEERS.filter((name) => name !== 'rl2.folders') }, { may: { ...MAY, terminal: false }, facts: facts({ sminos: { is: 'unknown' } }) })).works).toEqual([
      'Chats and pages.', 'Not yet: a folder before a chat', 'Not yours to use: terminals', 'Not known: sessions in a terminal',
    ]);
  });
  it('says what else is in the way beside what it takes, the head having the first', () => {
    expect(page(machine({}, { facts: facts({ claude: { is: 'missing', looked: ago(1_000) }, terminals: { is: 'down', why: 'stopped' } }) })).works).toEqual([
      'Sessions in a terminal, files and pages.', 'Not now: chats and terminals', 'The part of MAWS that runs terminals on studio has stopped.',
    ]);
  });

  it('is not known of a silent machine, but what worked when it last said', () => {
    expect(page(silent({ may: MAY, facts: facts({ chats: { is: 'down', why: 'stopped' } }) })).works).toEqual(['Not known now. At 9:41 AM sessions in a terminal, terminals, files and pages did.']);
    expect(page(silent(null)).works).toEqual(['Not known now.']);
    expect(page(silent({ may: MAY })).works).toEqual(['Not known now. At 9:41 AM everything did.']);
    const granted = (given: Partial<Record<Part, PartSays | undefined>> = {}) => silent({ facts: facts(given) });
    expect(page(granted({ claude: undefined })).works).toEqual(['Not known now.']);
    expect(page(granted()).works, 'what they could do there went with the restart').toEqual(['Not known now. At 9:41 AM all its parts worked.']);
    expect(page(granted({ chats: { is: 'down', why: 'stopped' } })).works).toEqual(['Not known now.']);
  });
});

describe('the versions', () => {
  const rest = (entry: MachineState) => page(entry).versions.rest.map(({ words }) => words);
  it('puts its MAWS beside this Mac’s', () => {
    expect(page(machine()).versions.maws).toBe('MAWS 1.24.0, the same as on this Mac');
    expect(page(machine({ build: '1.21.3+bbbb' }, { facts: facts({ maws: { is: 'ok', version: '1.21.3', built: ago(28 * 24 * HOUR) } }) })).versions.maws).toBe('MAWS 1.21.3, built Dec 2, 2026. This Mac has 1.24.0');
    expect(page(machine({ build: '1.24.0+bbbb' })).versions.maws).toBe('MAWS 1.24.0, built Dec 2, 2026. This Mac has another build of it');
  });
  it('says of the rest what each said of itself, with its fault', () => {
    expect(rest(machine())).toEqual(['Claude Code 2.9.4, signed in', 'sminos 2.151.0']);
    expect(rest(machine({}, { facts: facts({ claude: { is: 'missing' }, sminos: { is: 'down', why: 'not-running' } }) }))).toEqual(['Claude Code is not installed', 'sminos is not running']);
    expect(rest(machine({}, { facts: facts({ claude: { is: 'unknown' }, sminos: undefined }) }))).toEqual(['Claude Code: not known', 'sminos: not known']);
  });
  it('says of a sign-in what a chat met since the look, as the head does, and dates an older fault', () => {
    expect(rest(machine({}, {}, { signIn: { is: 'refused', at: ago(1_000) } }))[0]).toBe('Claude Code 2.9.4, not signed in');
    const out = facts({ claude: { is: 'signed-out', version: '2.9.4', looked: ago(2 * HOUR) } });
    expect(rest(machine({}, { facts: out }, { signIn: { is: 'answered', at: ago(1_000) } }))[0]).toBe('Claude Code 2.9.4, signed in');
    expect(page(machine({}, { facts: out })).versions.rest[0]).toEqual({ words: 'Claude Code 2.9.4, not signed in, as of 2 hours ago', tone: 'quiet' });
  });
  it('gives what is held of a silent machine its time and claims no state of it', () => {
    expect(page(silent()).versions).toMatchObject({ maws: 'MAWS 1.24.0, at 9:41 AM', rest: [{ words: 'Claude Code 2.9.4' }, { words: 'sminos 2.151.0' }] });
  });
  it('says of one too old to tell that the rest needs a newer MAWS', () => {
    const old = machine({ capabilities: ['rl2.folders'], build: '1.21.3+bbbb' }, null);
    expect(page(old).versions).toMatchObject({ maws: 'MAWS 1.21.3. This Mac has 1.24.0', rest: [{ words: 'The rest needs a newer MAWS there' }] });
    expect(page({ ...old, build: 'b8ce22df04d892bc' }).versions.maws, 'one that names only an id of its files').toBe('An older MAWS than this Mac’s');
  });
});

it('says how old what is told is, from the last look and never from a clock of its own', () => {
  expect(checkedAt(machine())).toBe(NOW - 5_000);
  expect(checkedAt(silent())).toBeNull();
  expect(checkedWords(machine(), NOW, NOW - 5_000)).toBe('A Mac. Checked just now');
  expect(checkedWords(machine({}, {}, { check: 'asking' }), NOW, null)).toBe('A Mac. Checking…');
  expect(checkedWords(machine({}, {}, { check: 'asking' }), NOW, NOW - HOUR)).toBe('A Mac. Checked 1 hour ago. Checking…');
  expect(checkedWords(machine({}, {}, { check: 'failed' }), NOW, NOW - HOUR)).toBe('A Mac. Checked 1 hour ago. The last check wasn’t answered');
  expect(checkedWords(machine({}, {}, { check: 'failed' }), NOW, NOW - HOUR, true)).toBe('A Mac. Checked 1 hour ago');
  expect(checkedWords(machine(), NOW, NOW - 5 * 60_000)).toBe('A Mac. Checked 5 minutes ago');
});
