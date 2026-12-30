// The one place of the words for a machine's condition (docs/doperpowers/specs/2026-12-30-rw11-h1-machine-page-design.md):
// each row of its table, what each fact taken away leaves, and what closes an activity.
import { describe, expect, it } from 'vitest';
import type { MachineSaid, MachineState } from '../ipc/schema/machines';
import { awayReason, closedNow, conditionOf, doingOf, endsOlder, faultWords, linkFault, linkingWords, looksAfter, NOTHING_KNOWN, rowWords, UNDER_WAY_MS, type LinkWhy } from './condition';
import { lastWord } from './link-phase';
import type { Pressed } from './press';
import type { MachineRef } from './ref';
import { MACHINE_RESTART_CAPABILITY } from './restart';
import type { Upkeep } from './update';
import { ACTIVITIES, MACHINE_SAYS_CAPABILITY, NEEDS, PARTS, type MachineFacts, type MachineMay, type Part, type PartSays } from './says';

const NOW = Date.parse('2026-12-30T10:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const DAY = 86_400_000;
const PEERS = [MACHINE_SAYS_CAPABILITY, 'rl2.executor.pty-host', 'rl2.streams', 'rl2.folders', 'rl2.read-open', MACHINE_RESTART_CAPABILITY];
const MAY: MachineMay = { chat: true, terminal: true, folder: true, manage: true };
const WELL: MachineFacts = {
  platform: 'darwin', needs: NEEDS,
  parts: { maws: { is: 'ok', version: '1.2.0' }, chats: { is: 'ok' }, terminals: { is: 'ok' }, claude: { is: 'ok', looked: ago(5_000) }, sminos: { is: 'ok', can: [] } },
};
const parts = (given: Partial<Record<Part, PartSays | undefined>>): MachineFacts => ({ ...WELL, parts: { ...WELL.parts, ...given } });
type Heard = NonNullable<MachineSaid['heard']>;
const machine = (more: Partial<MachineState> = {}, heard: Partial<Heard> | null = {}, said: Partial<MachineSaid> = {}): MachineState => ({
  ref: 'StudioMachineRef000000' as MachineRef, name: 'studio', local: false, state: 'up', since: ago(DAY), generation: 1, capabilities: PEERS, rights: ['spawn', 'shell', 'machine-admin'], owner: true,
  said: { ...(heard !== null && { heard: { at: ago(0), live: true, may: MAY, facts: WELL, ...heard } as Heard }), ...said },
  ...more,
});
const of = (entry: MachineState, why?: Omit<LinkWhy, 'incompatible'>) => conditionOf(entry, NOW, why);
const is = (entry: MachineState) => Object.fromEntries(ACTIVITIES.map((each) => [each, of(entry).does[each].is]));
const DOWN = { state: 'down', capabilities: undefined, rights: undefined } as const;

describe('a machine’s condition', () => {
  it('everything works, and nothing is said of it', () => {
    expect(of(machine())).toMatchObject({ faults: [], first: null, asOf: null, older: false, linking: null });
    expect(is(machine())).toEqual({ chat: 'yes', session: 'yes', terminal: 'yes', folder: 'yes', page: 'yes' });
    expect(rowWords(of(machine()))).toBeNull();
  });

  // each row of the table: what is the case, its kind, its words, a row's words, the press offered first
  const hub = (access: LinkWhy['hub']) => ({ here: false, hub: access });
  const facts = (given: Partial<Record<Part, PartSays>>) => machine({}, { facts: parts(given) });
  const TABLE: Array<[string, MachineState, Omit<LinkWhy, 'incompatible'> | undefined, string, string, string | null, string | undefined]> = [
    ['silent', machine(DOWN), undefined, 'route', 'studio doesn’t answer', 'doesn’t answer', 'try'],
    ['silent, the hub’s sign-in ended', machine(DOWN), hub('expired'), 'route', 'studio doesn’t answer directly, and this Mac’s hub sign-in has expired', 'doesn’t answer', 'hub-sign-in'],
    ['silent, the hub admits nobody', machine(DOWN), hub('denied'), 'route', 'studio doesn’t answer directly, and the hub no longer admits this account', 'doesn’t answer', 'try'],
    ['silent, and the hub too', machine(DOWN), hub('unreachable'), 'route', 'Neither studio nor the hub answers', 'doesn’t answer', 'try'],
    ['this Mac offline', machine(DOWN), { here: true, hub: 'unreachable' }, 'route', 'This Mac is offline', null, undefined],
    ['removed there', machine({ ...DOWN, refusal: 'removed' }), undefined, 'permission', 'This Mac is no longer allowed on studio', 'not allowed', 'org-settings'],
    ['no right to anything', machine({ rights: [], owner: false }, { may: { chat: false, terminal: false, folder: false, manage: false }, facts: undefined }), undefined, 'permission', 'You can’t start work on studio', null, undefined],
    ['read-only', machine({}, { may: { chat: false, terminal: false, folder: true, manage: false, closed: 'read-only' } }), undefined, 'permission', 'studio is set read-only, so nothing can be started or changed there from here', 'read-only', undefined],
    ['its org state too old', machine({}, { may: { chat: false, terminal: false, folder: true, manage: false, closed: 'org-old' } }), undefined, 'permission', 'studio hasn’t had the org’s state for a month, so it takes nothing from here', 'org state too old', 'org-settings'],
    ['unreadable', machine({ ...DOWN, incompatible: true }), undefined, 'service', 'Connecting to studio got an answer this MAWS can’t read. MAWS may need an update on one of the two Macs', 'can’t be read', 'try'],
    ['chats stopped', facts({ chats: { is: 'down', why: 'stopped' } }), undefined, 'service', 'The part of MAWS that runs chats on studio has stopped', 'chats have stopped', 'restart-chats'],
    ['chats held by another build', facts({ chats: { is: 'down', why: 'other-build' } }), undefined, 'service', 'Another version of MAWS on studio still runs chats, and this one waits for it', 'waits for another MAWS', 'check'],
    ['terminals held by another build', facts({ terminals: { is: 'down', why: 'other-build' } }), undefined, 'service', 'Another version of MAWS on studio still runs terminals, and this one waits for it', 'waits for another MAWS', 'restart-terminals'],
    ['terminals out of reach', facts({ terminals: { is: 'down', why: 'no-answer' } }), undefined, 'service', 'The part of MAWS that runs terminals on studio doesn’t answer it', 'terminals don’t answer', 'check'],
    ['chats out of reach', facts({ chats: { is: 'down', why: 'no-answer' } }), undefined, 'service', 'The part of MAWS that runs chats on studio doesn’t answer it', 'chats don’t answer', 'check'],
    ['chats can’t write', facts({ chats: { is: 'down', why: 'record' } }), undefined, 'service', 'Chats on studio need a restart', 'chats need a restart', 'restart-chats'],
    ['terminals stopped', facts({ terminals: { is: 'down', why: 'stopped' } }), undefined, 'service', 'The part of MAWS that runs terminals on studio has stopped', 'terminals have stopped', 'restart-terminals'],
    ['restarting', facts({ chats: { is: 'restarting' } }), undefined, 'service', 'The part of MAWS that runs chats on studio is restarting', 'restarting', undefined],
    ['no Claude Code', facts({ claude: { is: 'missing', looked: ago(5_000) } }), undefined, 'service', 'Claude Code isn’t installed on studio', 'no Claude Code', 'install-claude'],
    ['Claude Code signed out', facts({ claude: { is: 'signed-out', looked: ago(5_000) } }), undefined, 'service', 'Claude Code on studio isn’t signed in', 'needs a sign-in', 'sign-in-claude'],
    ['no sminos', facts({ sminos: { is: 'missing', looked: ago(5_000) } }), undefined, 'bridge', 'sminos isn’t installed on studio', 'no sminos', 'install-sminos'],
    ['sminos stopped', facts({ sminos: { is: 'down', why: 'not-running', looked: ago(5_000) } }), undefined, 'bridge', 'sminos isn’t running on studio', 'sminos isn’t running', 'start-sminos'],
    ['sminos apart', facts({ sminos: { is: 'down', why: 'not-connected' } }), undefined, 'bridge', 'sminos on studio isn’t connected to MAWS there', 'sminos isn’t connected', 'start-sminos'],
    ['an older MAWS', machine({ capabilities: ['rl2.executor.pty-host', 'rl2.streams'] }, null), undefined, 'service', 'Opening folders and showing its pages need a newer MAWS than the one on studio', 'older MAWS', 'update-maws'],
    ['an unanswered check', machine({}, { live: false, at: ago(3 * DAY) }, { check: 'failed' }), undefined, 'view', 'What is below is from 3 days ago; studio answers, but not the last check', null, 'check'],
  ];
  it.each(TABLE)('%s', (_name, entry, why, kind, words, short, press) => {
    const condition = of(entry, why);
    expect(condition.first).toMatchObject({ kind, words });
    expect(condition.first!.presses[0]).toBe(press);
    expect(rowWords(condition)).toBe(short);
  });

  it('on its way is no fault, and is said as before', () => {
    expect(of(machine({ ...DOWN, state: 'connecting', generation: 0 }, null))).toMatchObject({ linking: 'Connecting to studio…', first: null });
    const reconnecting = of(machine({ ...DOWN, since: ago(5_000) }, { live: false, at: ago(5_000) }));
    expect(reconnecting).toMatchObject({ linking: 'Reconnecting to studio…', first: null });
    expect(rowWords(reconnecting)).toBeNull();
  });
});

describe('what each part missing takes', () => {
  it('sminos stops the control of sessions alone; chats go on; the first is what blocks more', () => {
    const entry = machine({}, { facts: parts({ sminos: { is: 'missing', looked: ago(0) }, terminals: { is: 'down', why: 'stopped' } }) });
    expect(is(entry)).toEqual({ chat: 'yes', session: 'no', terminal: 'no', folder: 'yes', page: 'yes' });
    expect(of(entry).faults.map(({ name }) => name)).toEqual(['sminos-missing', 'terminals']);
    const both = machine({}, { facts: parts({ sminos: { is: 'missing', looked: ago(0) }, claude: { is: 'signed-out', looked: ago(0) } }) });
    expect(of(both).first!.name).toBe('claude-signed-out');
  });

  it('each fact taken away is not known, and claims nothing else', () => {
    for (const part of PARTS) {
      const entry = machine({}, { facts: parts({ [part]: undefined }) });
      expect(of(entry).faults, part).toEqual([]);
      for (const each of ACTIVITIES) expect([part, each, of(entry).does[each]]).toMatchObject([part, each, { is: NEEDS[each].includes(part) ? 'unknown' : 'yes', why: null }]);
    }
    const nothing = of(machine({}, null));
    expect(ACTIVITIES.map((each) => nothing.does[each].is)).toEqual(ACTIVITIES.map(() => 'unknown'));
    expect(nothing.first).toBeNull();
    const word = of(machine({}, { facts: parts({ chats: { is: 'unknown' } }) }));
    expect(word).toMatchObject({ first: null, does: { chat: { is: 'unknown' } } });
  });

  it('a part a later MAWS needs is one this build can’t say is well', () => {
    const entry = machine({}, { facts: { ...WELL, needs: { ...NEEDS, chat: [...NEEDS.chat, 'sandbox'] } } });
    expect(is(entry)).toMatchObject({ chat: 'unknown', terminal: 'yes' });
  });

  it('an activity whose needs the machine didn’t say is not known', () => {
    expect(is(machine({}, { facts: { ...WELL, needs: { ...NEEDS, chat: undefined } } }))).toMatchObject({ chat: 'unknown', terminal: 'yes' });
  });

  it('a machine closed to changes lets its owner read a folder, and nobody else', () => {
    for (const closed of ['read-only', 'org-old'] as const) {
      const may = { chat: false, terminal: false, manage: false, closed };
      expect(is(machine({}, { may: { ...may, folder: true } }))).toMatchObject({ chat: 'no', folder: 'yes' });
      const other = of(machine({}, { may: { ...may, folder: false } }));
      expect([closedNow(other, 'folder')!.words, other.first!.name]).toEqual(['Only the owners of studio can open its folders', closed]);
    }
  });

  it('a right this person doesn’t have closes that activity, and is no fault of the machine', () => {
    const entry = machine({}, { may: { ...MAY, chat: false, folder: false } });
    expect(of(entry).faults).toEqual([]);
    expect(closedNow(of(entry), 'chat')!.words).toBe('You can’t start chats on studio');
    expect(closedNow(of(entry), 'folder')!.words).toBe('Only the owners of studio can open its folders');
    expect(closedNow(of(entry), 'terminal')).toBeNull();
    const older = machine({ rights: ['shell'], owner: false, capabilities: PEERS.slice(1) }, null);
    expect([closedNow(of(older), 'chat')?.words, closedNow(of(older), 'terminal')]).toEqual(['You can’t start chats on studio', null]);
    expect(of(older).older).toBe(true);
  });
});

describe('what is not of now', () => {
  it('is told with its time and closes nothing, whether it was looked at a while ago or heard before the link stood', () => {
    const looked = of(machine({}, { facts: parts({ claude: { is: 'missing', looked: ago(3 * 3_600_000) } }) }));
    expect(faultWords(looked.first!, NOW)).toBe('Claude Code isn’t installed on studio, as of 3 hours ago');
    expect(looked.does.chat.is).toBe('unknown');
    const heard = of(machine({}, { live: false, at: ago(2 * DAY), may: undefined, facts: parts({ chats: { is: 'down', why: 'stopped' } }) }));
    expect(heard).toMatchObject({ asOf: ago(2 * DAY), does: { chat: { is: 'unknown' }, terminal: { is: 'unknown' } } });
    for (const each of ACTIVITIES) expect([closedNow(looked, each), closedNow(heard, each)]).toEqual([null, null]);
  });

  it('what was found well a while ago is told with its time too', () => {
    const entry = machine({}, { facts: parts({ claude: { is: 'ok', looked: ago(DAY) } }) });
    expect(of(entry).does).toMatchObject({ chat: { is: 'yes', asOf: ago(DAY) }, terminal: { is: 'yes', asOf: null } });
  });

  it('what is so now comes before what was', () => {
    const entry = machine({}, { facts: parts({ claude: { is: 'missing', looked: ago(DAY) }, terminals: { is: 'down', why: 'stopped' } }) });
    expect(of(entry).first!.name).toBe('terminals');
  });

  it('a silent machine’s last answer adds no second fault, and rights of a statement that isn’t live are not used', () => {
    const silent = of(machine(DOWN, { live: false, at: ago(DAY), facts: parts({ chats: { is: 'down', why: 'stopped' } }) }));
    expect(silent.faults.map(({ name }) => name)).toEqual(['silent']);
    const was = of(machine({}, { live: false, may: { chat: false, terminal: false, folder: false, manage: false } }));
    expect(was.first).toBeNull();
  });

  it('what a look found is told of a chat, and the chat can be begun all the same; what is live closes it', () => {
    const claude = of(machine({}, { facts: parts({ claude: { is: 'signed-out', looked: ago(0) } }) }));
    expect([claude.does.chat.is, closedNow(claude, 'chat')]).toEqual(['no', null]);
    const chats = of(machine({}, { facts: parts({ chats: { is: 'down', why: 'stopped' } }) }));
    expect(closedNow(chats, 'chat')!.name).toBe('chats');
  });
});

describe('what to do there', () => {
  it('gives a line only where it mends what is wrong', () => {
    const line = (chats: PartSays) => of(machine({}, { facts: parts({ chats }) })).first!.there?.line;
    expect(line({ is: 'down', why: 'record' })).toBe('mawsd restart --engine-host');
    expect(line({ is: 'down', why: 'stopped' })).toBe('mawsd restart');
    expect(line({ is: 'down', why: 'no-answer' })).toBeNull();
    expect(line({ is: 'down', why: 'other-build' })).toBeNull();
  });
});

describe('a sign-in met in a chat', () => {
  it('refused, it is told over an older look; answered, it takes an older fault back; through the gateway it is nothing', () => {
    const signIn = (is: 'refused' | 'answered') => ({ signIn: { is, at: ago(30_000) } });
    expect(of(machine({}, {}, signIn('refused'))).first).toMatchObject({ name: 'claude-signed-out', asOf: null });
    expect(of(machine({}, null, signIn('refused'))).first).toMatchObject({ name: 'claude-signed-out' });
    expect(of(machine({}, { facts: parts({ claude: { is: 'signed-out', looked: ago(DAY) } }) }, signIn('answered')))).toMatchObject({ first: null, does: { chat: { is: 'yes' } } });
    expect(of(machine({}, { facts: parts({ claude: { is: 'ok', why: 'gateway' } }) }, signIn('refused'))).first).toBeNull();
  });
});

describe('when a machine was last heard from', () => {
  it('is when its word stopped, else when its link went, else when the org last had something of it, else not known', () => {
    const down = machine(DOWN);
    expect(lastWord(down, 5, ago(DAY))).toBe(5);
    expect(lastWord(down, null, ago(9 * DAY))).toBe(NOW - DAY);
    expect(lastWord(down, null, ago(1_000)), 'no row is younger than the last word').toBe(NOW - 1_000);
    expect(lastWord({ ...down, generation: 0 }, null, ago(9 * DAY))).toBe(NOW - 9 * DAY);
    expect(lastWord({ ...down, generation: 0 }, null, undefined)).toBeNull();
    expect(lastWord(machine(), null, ago(DAY))).toBeNull();
  });
});

describe('why it is away, within another sentence', () => {
  it.each([
    ['silent', 'offline', {}, 'studio doesn’t answer'],
    ['the hub’s sign-in ended', 'offline', { hub: 'expired' }, 'studio doesn’t answer'],
    ['this Mac’s own network', 'offline', { here: true }, 'this Mac is offline'],
    ['an answer it can’t read', 'offline', { incompatible: true }, 'this MAWS can’t read what studio answers'],
    ['removed there', 'removed', {}, 'this Mac isn’t allowed on studio'],
  ] as const)('%s', (_what, phase, why, words) => expect(awayReason(phase, 'studio', { ...NOTHING_KNOWN, ...why })).toBe(words));
});

describe('a restart that was asked for', () => {
  const STOPPED: PartSays = { is: 'down', why: 'stopped' };
  const asked = (stands: Pressed['stands'], { press = 'restart-chats' as Pressed['press'], min = 1 } = {}): Pressed[] => [{ press, at: ago(min * 60_000), stands }];
  const chats = (says: PartSays | undefined, pressed: Pressed[] | undefined, more: Partial<MachineState> = {}, heard: Partial<Heard> = {}) => machine({ ...(pressed && { pressed }), ...more }, { facts: parts({ chats: says }), ...heard });

  it('is offered to who may manage the machine as it says now, where it takes one; without either the line to run stays', () => {
    const offered = of(chats(STOPPED, undefined)).first!;
    expect([offered.presses, offered.there!.line]).toEqual([['restart-chats', 'check'], 'mawsd restart']);
    for (const entry of [
      chats(STOPPED, undefined, { capabilities: PEERS.slice(0, -1) }),
      chats(STOPPED, undefined, {}, { may: { ...MAY, manage: false } }),
      chats(STOPPED, undefined, {}, { may: undefined }),
      chats(STOPPED, undefined, {}, { live: false, at: ago(5_000) }),
    ]) expect(of(entry).first).toMatchObject({ presses: ['check'], there: { line: 'mawsd restart' } });
  });

  it.each(['sent', 'taken'] as const)('and is %s is told as under way on every surface, whatever the part says of itself meanwhile, for five minutes and no longer', (stands) => {
    for (const why of ['stopped', 'no-answer', 'other-build'] as const) {
      const condition = of(chats({ is: 'down', why }, asked(stands)));
      expect(condition.first).toMatchObject({ kind: 'service', words: 'The part of MAWS that runs chats on studio is being restarted', presses: [], there: null });
      expect([rowWords(condition), closedNow(condition, 'chat')!.words]).toEqual(['restarting', condition.first!.words]);
    }
    const last = (ms: number) => of(chats(STOPPED, [{ ...asked(stands)[0]!, at: ago(ms) }]));
    expect(rowWords(last(UNDER_WAY_MS - 1))).toBe('restarting');
    expect(last(UNDER_WAY_MS), 'then it is told as if nobody had asked').toEqual(of(chats(STOPPED, undefined)));
  });

  it('is told of its own part alone, and never of one that works', () => {
    expect(rowWords(of(chats(STOPPED, asked('taken', { press: 'restart-terminals' }))))).toBe('chats have stopped');
    expect(of(chats({ is: 'ok' }, asked('taken'))).faults).toEqual([]);
    expect(of(chats(undefined, asked('taken')))).toMatchObject({ faults: [], does: { chat: { is: 'unknown' } } });
    expect(of(machine({ pressed: asked('taken', { press: 'end-older-terminals' }) })).faults).toEqual([]);
  });

  it('and waits for a quiet moment closes nothing more and is said by no surface as under way; it isn’t offered twice', () => {
    const record: PartSays = { is: 'down', why: 'record' };
    const [before, waits] = [of(chats(record, undefined)), of(chats(record, asked('taken', { min: 600 })))];
    expect(waits.does.chat.is).toBe(before.does.chat.is);
    expect([rowWords(waits), waits.first!.words]).toEqual([rowWords(before), before.first!.words]);
    expect([before.first!.presses, waits.first!.presses, waits.first!.there]).toEqual([['restart-chats', 'check'], ['check'], null]);
    expect(rowWords(of(chats(record, asked('taken'), DOWN)))).toBe('doesn’t answer');
  });

  it('that nobody answered for waits for no quiet moment: under way for five minutes, and then the machine is told as it is, with the press', () => {
    const record: PartSays = { is: 'down', why: 'record' };
    expect(of(chats(record, asked('sent', { min: 4 }))).first).toMatchObject({ words: 'The part of MAWS that runs chats on studio is being restarted', short: 'restarting', presses: [], there: null });
    expect(of(chats(record, asked('sent', { min: 5 })))).toEqual(of(chats(record, undefined)));
    expect(looksAfter(chats(record, asked('taken')))).toBe(true);
    expect(looksAfter(chats(record, asked('sent')))).toBe(false);
  });

  it.each(['forgotten', 'lost', 'undone', 'again'] as const)('and is %s leaves the machine told as it is, with the press again', (stands) => {
    expect(of(chats(STOPPED, asked(stands)))).toEqual(of(chats(STOPPED, undefined)));
  });

  it('is no reason for a silence: a restart of a part leaves the machine’s link as it is', () => {
    for (const stands of ['sent', 'taken'] as const) expect(of(chats(STOPPED, asked(stands), DOWN))).toEqual(of(chats(STOPPED, undefined, DOWN)));
    expect(of(chats(STOPPED, asked('taken'), DOWN)).first).toMatchObject({ name: 'silent', presses: ['try', 'look-over-ssh'] });
  });

  it('that a full disk stopped is offered again only once there is room; and no line that restarts it without room is given', () => {
    const record: PartSays = { is: 'down', why: 'record' };
    const undone = (why?: Pressed['why']) => of(chats(record, [{ ...asked('undone')[0]!, ...(why && { why }) }])).first!;
    expect(undone().presses).toEqual(['restart-chats', 'check']);
    for (const why of ['no-room', 'no-write', 'older'] as const) expect(undone(why)).toMatchObject({ presses: ['check'], there: null });
    const other = chats(STOPPED, [{ ...asked('undone')[0]!, why: 'no-room' }]);
    expect(of(other), 'why that one couldn’t be mended says nothing of another fault').toEqual(of(chats(STOPPED, undefined)));
    expect([looksAfter(chats(record, other.pressed)), looksAfter(other)]).toEqual([true, false]);
    const older = { capabilities: PEERS.slice(0, -1) };
    expect(of(chats(record, undefined, older)).first!.there).toEqual({ words: 'To restart them, see that the disk of studio has room, and run this there:', line: 'mawsd restart --engine-host' });
    expect(of(chats(STOPPED, undefined, older)).first!.there).toEqual({ words: 'To start it again, see that the disk of studio has room, and run this there. What runs there goes on:', line: 'mawsd restart' });
  });
});

describe('terminals that run on in an older service', () => {
  const STOPPED: PartSays = { is: 'down', why: 'stopped' };
  const older = (more: Partial<MachineState> = {}, heard: Partial<Heard> = {}) => machine(more, { older: true, ...heard });
  it('are no fault: nothing is blocked, coloured, counted or offered first for them', () => {
    expect(of(older())).toEqual(of(machine()));
  });
  it('can be ended by who may manage the machine and use its terminals, where it takes that, while it answers and says that its terminals’ part is well; each fact taken away takes the press', () => {
    const ends = (entry: MachineState) => endsOlder(entry, of(entry));
    expect(ends(older())).toBe(true);
    for (const entry of [machine(), machine({}, null), older({ capabilities: PEERS.slice(0, -1) }), older({ capabilities: undefined }), older({}, { may: { ...MAY, manage: false } }), older({}, { may: { ...MAY, terminal: false } }), older({}, { may: undefined }), older({}, { facts: parts({ terminals: STOPPED }) }), older({}, { facts: parts({ terminals: undefined }) }), older({}, { live: false }), older(DOWN)]) expect(ends(entry)).toBe(false);
  });
});

describe('an update, a start or a restart over SSH that is under way', () => {
  const at = ago(120_000);
  const upkeep = (more: Partial<Upkeep> = {}): Pick<MachineState, 'upkeep'> => ({ upkeep: { act: 'update', at, to: { version: '1.4.2', commit: 'b'.repeat(12) }, stands: 'going', build: null, quiet: null, until: null, ...more } });
  const silent = (min: number, more: Partial<Upkeep>) => machine({ ...DOWN, since: ago(min * 60_000), ...upkeep(more) });

  it('is told of a machine that answers, and takes nothing of what works there', () => {
    const condition = of(machine(upkeep()));
    expect(condition).toMatchObject({ faults: [], first: null, underWay: { act: 'update', words: 'studio is being updated', short: 'being updated' } });
    expect(is(machine(upkeep()))).toEqual({ chat: 'yes', session: 'yes', terminal: 'yes', folder: 'yes', page: 'yes' });
    expect(rowWords(condition)).toBe('being updated');
  });

  it.each([
    ['update', 'studio is being updated', 'being updated'],
    ['restart', 'MAWS on studio is restarting', 'restarting'],
    ['start', 'MAWS on studio is starting', 'starting'],
  ] as const)('%s: its silence is no fault of the machine: no surface says that it doesn’t answer, and nothing is offered for it', (act, words, short) => {
    for (const stands of ['going', 'in', 'unknown'] as const) {
      const condition = of(silent(2, { act, stands, quiet: at }));
      expect(condition.first).toMatchObject({ name: 'under-way', words, short, presses: [], blocks: ACTIVITIES });
      expect(rowWords(condition)).toBe(short);
      expect(closedNow(condition, 'chat')?.words).toBe(words);
      expect(JSON.stringify(condition)).not.toContain('doesn’t answer');
    }
  });

  it('is not said of a machine that answers once the run was broken off or left: only what became of it is not known', () => {
    expect(of(machine(upkeep({ stands: 'unknown', quiet: at }))).underWay).toBeNull();
    for (const stands of ['going', 'in'] as const) expect(of(machine(upkeep({ stands, quiet: at }))).underWay).toMatchObject({ act: 'update' });
  });

  it('is said of a link that is on its way too', () => {
    const condition = of(silent(0.5, { quiet: at }));
    expect([condition.phase, condition.linking, condition.first]).toEqual(['reconnecting', 'studio is being updated', null]);
    expect(rowWords(condition)).toBe('being updated');
  });

  it('for five minutes at most; then the machine is told as it is', () => {
    for (const stands of ['going', 'in', 'unknown'] as const) {
      const condition = of(silent(5, { stands, quiet: ago(UNDER_WAY_MS) }));
      expect([condition.first!.words, condition.underWay]).toEqual(['studio doesn’t answer', null]);
    }
  });

  it('what it came to is no reason for a silence', () => {
    for (const stands of ['closed', 'done', 'undone', 'other', 'lost'] as const) expect(of(silent(2, { stands })).first!.words).toBe('studio doesn’t answer');
  });

  it('this Mac’s own network, and a machine that removed it, come first', () => {
    expect(of(silent(2, { quiet: at }), { here: true, hub: null }).first!.words).toBe('This Mac is offline');
    expect(of({ ...silent(2, { quiet: at }), refusal: 'removed' }).first!.name).toBe('removed');
  });

  it('is the reason another sentence gives', () => {
    const doing = doingOf(silent(2, { quiet: at }), NOW);
    expect(awayReason('offline', 'studio', { ...NOTHING_KNOWN, doing })).toBe('studio is being updated');
    expect(linkFault('offline', 'studio', { ...NOTHING_KNOWN, doing })!.words).toBe('studio is being updated');
    expect(linkingWords('reconnecting', 'studio', doing)).toBe('studio is being updated');
  });

  it('a silent machine can be looked at over SSH, beside what else is offered for its silence', () => {
    expect(of(machine(DOWN)).first!.presses).toEqual(['try', 'look-over-ssh']);
    expect(of(machine(DOWN), hub2('expired')).first!.presses).toEqual(['hub-sign-in', 'look-over-ssh']);
  });
  const hub2 = (access: LinkWhy['hub']) => ({ here: false, hub: access });
});

// RW11 H2: the line that is shown with a copy of it is the one its press types into a terminal there, so there is one of it.
describe('the line that mends a part there', () => {
  const line = (given: Partial<Record<Part, PartSays | undefined>>, platform: 'darwin' | 'linux' = 'linux') => of(machine({}, { facts: { ...parts(given), platform } })).first?.there?.line;
  const looked = ago(5_000);
  it('finds a Claude Code that was installed a moment ago, which a Mac’s shell has not on its PATH', () => {
    expect(line({ claude: { is: 'signed-out', looked } })).toBe('PATH="$HOME/.local/bin:$PATH" claude auth login');
  });
  it('sets up sminos: the marketplace as it is now, the plugin, and its own setup, in the settings folder a session there uses', () => {
    const of = (home: string) => `export PATH="$HOME/.local/bin:$PATH"; claude plugin marketplace add SSFSKIM/doperpowers && claude plugin marketplace update doperpowers && claude plugin install sminos@doperpowers && ${home}/plugins/marketplaces/doperpowers/sminos/bin/sminos setup`;
    expect(line({ sminos: { is: 'missing', looked } })).toBe(of('~/.claude'));
    expect(line({ claude: { is: 'ok', looked, settings: 'other' }, sminos: { is: 'missing', looked } })).toBe(of('~/.claude').replace(/~\/\.claude(.*) setup$/, '"${CLAUDE_CONFIG_DIR:-$HOME/.claude}$1" setup'));
  });
  it('starts sminos whether its service is loaded or not, and has its setup make one that isn’t there', () => {
    const setup = '{ PATH="$HOME/.local/bin:$PATH" claude plugin marketplace update doperpowers; ~/.claude/plugins/marketplaces/doperpowers/sminos/bin/sminos setup; }';
    expect(line({ sminos: { is: 'down', why: 'not-running', looked } }, 'darwin')).toBe('launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.doperpowers.sminos-daemon.plist 2>/dev/null || launchctl kickstart -k gui/$(id -u)/com.doperpowers.sminos-daemon || ' + setup);
    expect(line({ sminos: { is: 'down', why: 'not-connected', looked } })).toBe('systemctl --user enable sminos-daemon.service && systemctl --user restart sminos-daemon.service || ' + setup);
  });
  it('holds no line break: nothing typed runs by itself', () => {
    for (const platform of ['darwin', 'linux'] as const) {
      for (const given of [{ claude: { is: 'missing', looked } }, { claude: { is: 'signed-out', looked } }, { sminos: { is: 'missing', looked } }, { sminos: { is: 'down', why: 'not-running', looked } }] as const) expect(line(given, platform)).toMatch(/^[\x20-\x7e]+$/);
    }
  });
});
