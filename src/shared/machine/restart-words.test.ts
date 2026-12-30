// The words of a restart asked of another machine: what its question says and leaves open, why nothing was done, and what
// the page tells of one that was asked for.
import { describe, expect, it } from 'vitest';
import type { MachineState } from '../ipc/schema/machines';
import { conditionOf } from './condition';
import { headOf } from './page-words';
import { PRESS_STANDS, RESTART_PRESSES, type Pressed, type RestartPress, type StopsAsked } from './press';
import type { MachineRef } from './ref';
import { MACHINE_RESTART_CAPABILITY, RESTART_REFUSALS } from './restart';
import { askedWords, olderWords, questionOf, refusalThere, refusalWords } from './restart-words';
import { MACHINE_SAYS_CAPABILITY, NEEDS, type PartSays } from './says';

const NOW = new Date(2026, 11, 30, 10, 45).getTime();
const at = (min: number) => new Date(NOW - min * 60_000).toISOString();
const STOPPED: PartSays = { is: 'down', why: 'stopped' };
const RECORD: PartSays = { is: 'down', why: 'record' };
const machine = (chats: PartSays, pressed?: Pressed[], more: Partial<MachineState> = {}): MachineState => ({
  ref: 'StudioMachineRef000000' as MachineRef, name: 'studio', local: false, state: 'up', since: at(600), generation: 1, owner: true, rights: ['spawn', 'shell', 'machine-admin'],
  capabilities: [MACHINE_SAYS_CAPABILITY, MACHINE_RESTART_CAPABILITY, 'rl2.executor.pty-host', 'rl2.streams', 'rl2.folders', 'rl2.read-open'],
  said: { heard: { at: at(0), live: true, may: { chat: true, terminal: true, folder: true, manage: true }, facts: { needs: NEEDS, parts: { maws: { is: 'ok' }, chats, terminals: { is: 'ok' }, claude: { is: 'ok' }, sminos: { is: 'ok' } } } } },
  ...(pressed && { pressed }), ...more,
});
const DOWN: Partial<MachineState> = { state: 'down', since: at(2) };
const press = (stands: Pressed['stands'], min = 2, which: RestartPress = 'restart-chats'): Pressed[] => [{ press: which, at: at(min), stands }];
const head = (entry: MachineState) => headOf(entry, conditionOf(entry, NOW), NOW, { heard: NOW, hub: 'connected' });

describe('what the page says of a restart that was asked for', () => {
  it('under way: that it is, and since when', () => {
    for (const stands of ['sent', 'taken'] as const) {
      expect(head(machine(STOPPED, press(stands)))).toEqual({
        words: 'The part of MAWS that runs chats on studio is being restarted',
        more: ['No chat there can be started, read or answered until it runs again.', 'You asked to restart chats at 10:43 AM.'],
      });
    }
  });

  it('of a machine that doesn’t answer: that it doesn’t, and only that a restart was asked for', () => {
    for (const [says, min] of [[STOPPED, 3], [STOPPED, 15], [RECORD, 3]] as const) {
      const [before, after] = [head(machine(says, undefined, DOWN)), head(machine(says, press('taken', min), DOWN))];
      expect(after).toEqual({ words: before.words, more: [...before.more, `You asked to restart chats at ${min === 3 ? '10:42' : '10:30'} AM.`] });
      expect(after.words).toBe('studio doesn’t answer');
    }
  });

  it('waiting for a quiet moment, however long: when it happens, and that chats go on', () => {
    for (const min of [2, 45]) expect(head(machine(RECORD, press('taken', min)))).toEqual({
      words: 'The part of MAWS that runs chats on studio takes nothing from here until it is restarted',
      more: ['No chat there can be started or answered until then.', `You asked to restart chats at ${min === 2 ? '10:43' : '10:00'} AM. It happens at the next moment when none of MAWS’s tools is at work there. Chats that run there go on.`],
    });
  });

  it('that nobody answered for: under way for five minutes, and not as one that waits; then that the machine can’t say yet, beside what it says of itself', () => {
    expect(head(machine(RECORD, press('sent')))).toEqual({
      words: 'The part of MAWS that runs chats on studio is being restarted',
      more: ['No chat there can be started or answered until it runs again.', 'You asked to restart chats at 10:43 AM.'],
    });
    expect(head(machine(RECORD, press('sent', 15)))).toEqual({
      words: head(machine(RECORD)).words,
      more: ['No chat there can be started or answered until then.', 'studio can’t say yet whether the restart of chats you asked for at 10:30 AM happened.'],
    });
  });

  it('at it after a long wait: no more than when it was asked', () => {
    expect(head(machine({ is: 'restarting' }, press('taken', 45)))).toMatchObject({ words: 'The part of MAWS that runs chats on studio is restarting', more: [expect.any(String), 'You asked to restart chats at 10:00 AM.'] });
  });

  it.each<[Pressed['stands'], number, PartSays, string]>([
    ['forgotten', 2, RECORD, 'The restart of chats you asked for at 10:43 AM didn’t happen: MAWS on studio itself was restarted first.'],
    ['lost', 2, STOPPED, 'studio can’t say whether the restart of chats you asked for at 10:43 AM happened.'],
    ['undone', 2, STOPPED, 'The restart of chats you asked for at 10:43 AM didn’t happen.'],
    ['again', 2, STOPPED, 'Chats were restarted at 10:43 AM, as you asked, and that didn’t last.'],
    ['taken', 15, STOPPED, 'You asked to restart chats at 10:30 AM, and that hasn’t helped.'],
    ['sent', 15, RECORD, 'studio can’t say yet whether the restart of chats you asked for at 10:30 AM happened.'],
    ['sent', 15, STOPPED, 'studio can’t say yet whether the restart of chats you asked for at 10:30 AM happened.'],
  ])('%s, beside what it says of itself now, and the press again', (stands, min, says, words) => {
    const entry = machine(says, press(stands, min));
    expect(head(entry).more.at(-1)).toBe(words);
    expect(head(entry).words).toBe(head(machine(says)).words);
    expect(conditionOf(entry, NOW).first!.presses[0]).toBe('restart-chats');
  });

  it('given up while it waited: that it didn’t happen, why where the machine says it, that chats run on, and the press only where it can be pressed', () => {
    const of = (why?: Pressed['why']) => {
      const entry = machine(RECORD, [{ ...press('undone', 45)[0]!, ...(why && { why }) }]);
      const { first } = conditionOf(entry, NOW);
      return [head(entry).more.at(-1), first!.presses[0], first!.there];
    };
    const it = 'The restart of chats you asked for at 10:00 AM didn’t happen';
    expect(of()).toEqual([`${it}. Chats that run there go on.`, 'restart-chats', expect.anything()]);
    expect(of('no-room')).toEqual([`${it}: the disk of studio is too full for it. Chats that run there go on. Free some space on studio, then it can be asked for again.`, 'check', null]);
    expect(head(machine(RECORD, press('undone', 45), DOWN)).more.at(-1), 'of one that is silent nobody knows what goes on').toBe(`${it}.`);
    expect(of('no-write')).toEqual([`${it}: MAWS can’t write on studio now, and its disk may be full. Chats that run there go on. Free some space on studio, then it can be asked for again.`, 'check', null]);
  });

  it('that nobody can tell of, also where the part is well or says nothing of itself', () => {
    const words = 'studio can’t say whether the restart of chats you asked for at 10:43 AM happened.';
    expect(head(machine({ is: 'ok' }, press('lost')))).toEqual({ words: 'You can work on studio', more: [words] });
    expect(head(machine({ is: 'unknown' }, press('lost'))).more.at(-1)).toBe(words);
    expect(head(machine({ is: 'ok' }, press('lost'), DOWN)).more.at(-1)).toBe(words);
  });

  it('with the reason of a fault that is gone no more', () => {
    expect(head(machine(STOPPED, [{ ...press('undone')[0]!, why: 'no-room' }])).more.at(-1)).toBe('The restart of chats you asked for at 10:43 AM didn’t happen.');
  });

  it('nothing else of a part that works, or of one it says nothing of, and nothing of what might be forgotten beforehand', () => {
    for (const stands of PRESS_STANDS.filter((stands) => stands !== 'lost')) expect(askedWords(machine({ is: 'ok' }, press(stands)), conditionOf(machine({ is: 'ok' }, press(stands)), NOW), NOW)).toEqual([]);
    expect(askedWords(machine(STOPPED), conditionOf(machine(STOPPED), NOW), NOW)).toEqual([]);
    expect(askedWords(machine(STOPPED, press('taken'), { said: undefined }), conditionOf(machine(STOPPED, press('taken'), { said: undefined }), NOW), NOW)).toEqual([]);
    expect(head(machine(RECORD, press('taken'))).more.join()).not.toMatch(/forg|anew/);
  });

  it('of the older terminals only where they are told', () => {
    const of = (stands: Pressed['stands'] | null, min = 2) => olderWords(machine({ is: 'ok' }, stands === null ? undefined : press(stands, min, 'end-older-terminals')), NOW);
    expect(of(null)).toEqual({ words: 'Some terminals on studio still run in the older version of MAWS they were opened with. They go on there until they end.', offered: true });
    expect(of('taken')).toEqual({ words: 'The older terminals on studio are being ended. You asked for it at 10:43 AM.', offered: false });
    expect([of('taken', 15), of('sent', 15), of('lost'), of('undone')].map(({ words, offered }) => [words.split('until they end. ')[1], offered])).toEqual([
      ['You asked to end them at 10:30 AM, and some still run.', true],
      ['studio can’t say yet whether it ended them, as you asked at 10:30 AM.', true],
      ['studio can’t say whether it ended them, as you asked at 10:43 AM.', true],
      ['They weren’t ended when you asked at 10:43 AM.', true],
    ]);
    expect(head(machine({ is: 'ok' }, press('taken', 2, 'end-older-terminals')))).toEqual({ words: 'You can work on studio', more: [] });
  });
});

describe('the question', () => {
  const asked = (more: Partial<StopsAsked> = {}): StopsAsked => ({ answered: true, question: '1', can: 'yes', stops: [], goesOn: [], known: { stops: true, goesOn: true }, ...more });
  const TERMINAL = { kind: 'terminal', terminal: 'p', cwd: '/a' } as const;
  const CHAT = { kind: 'session', session: 's' } as const;
  const OTHERS = 'Terminals other people opened there may be among them.';

  it('names the act and the machine, and what of other people’s may end with it', () => {
    expect(RESTART_PRESSES.map((press) => [questionOf(press, 'studio', asked()).title, questionOf(press, 'studio', asked()).act])).toEqual([
      ['Restart chats on studio?', 'Restart chats'], ['Restart terminals on studio?', 'Restart terminals'], ['End the older terminals on studio?', 'End terminals'],
    ]);
    for (const known of [true, false]) expect(RESTART_PRESSES.map((press) => questionOf(press, 'studio', asked({ stops: press === 'restart-chats' ? [] : [TERMINAL], known: { stops: known, goesOn: known } })).stops.includes(OTHERS))).toEqual([false, true, true]);
  });

  it('of chats says that it waits for a quiet moment where the machine says so now, and what may end though no chat does', () => {
    expect(questionOf('restart-chats', 'studio', asked({ quiet: true, goesOn: [CHAT] }))).toMatchObject({
      lead: 'It happens at the next moment when none of MAWS’s tools is at work there. Until then chats go on as they are.',
      stops: ['No chat.', 'A side question that waits for its answer and a connector’s sign-in that is under way may end.'], goesOn: [],
    });
    expect(questionOf('restart-chats', 'studio', asked())).toMatchObject({ lead: null, stops: ['Nothing.'] });
  });

  it('of terminals says that another version runs them where the machine says now that some end or can’t say which', () => {
    const lead = 'Another version of MAWS still runs the terminals there. It is asked to end, and this one takes over.';
    expect([asked({ stops: [TERMINAL] }), asked({ known: { stops: false, goesOn: true } }), asked()].map((each) => questionOf('restart-terminals', 'studio', each).lead)).toEqual([lead, lead, null]);
    expect(questionOf('end-older-terminals', 'studio', asked({ stops: [TERMINAL] })).lead).toBeNull();
  });

  it('says what isn’t known as that, and never as nothing', () => {
    const none = { known: { stops: false, goesOn: false } };
    expect(questionOf('end-older-terminals', 'studio', asked(none))).toMatchObject({ stops: ['Every older terminal there. Which ones run isn’t known.', OTHERS], goesOn: ['Chats, and terminals opened since.'] });
    expect(questionOf('restart-terminals', 'studio', asked(none))).toMatchObject({ stops: ['Every terminal there. Which ones run isn’t known.', OTHERS] });
    expect(questionOf('restart-chats', 'studio', asked(none)).stops[0]).toBe('What stops isn’t known.');
    expect(questionOf('end-older-terminals', 'studio', asked({ ...none, stops: [TERMINAL], goesOn: [CHAT] }))).toMatchObject({
      stops: ['What runs in them ends with them.', 'Others may end too. Which ones isn’t known.', OTHERS], goesOn: ['There may be more that isn’t known here.'],
    });
    expect(questionOf('end-older-terminals', 'studio', asked({ stops: [TERMINAL] }))).toMatchObject({ stops: ['What runs in them ends with them.', OTHERS], goesOn: ['Nothing else of yours runs there.'] });
  });
});

describe('why nothing was done', () => {
  const OTHERS = ['nothing', 'offline', 'rebound', 'unrecorded', 'step-up-cancelled', 'not-offered', 'grade', 'read-only', 'state-too-old', 'removed'];
  it('has a plain sentence of its own for each reason, and one for a reason nobody here knows', () => {
    const said = [...RESTART_REFUSALS, ...OTHERS].map((why) => refusalWords(why, 'studio', 'restart-chats'));
    expect(new Set(said).size).toBe(said.length);
    for (const words of [...said, refusalWords('a-later-word', 'studio', 'restart-chats')]) expect(words).toMatch(/^[A-Zs].*\.$/);
    expect(refusalWords('a-later-word', 'studio', 'restart-chats')).toBe('studio couldn’t do it now, so nothing was done there. Try again in a moment.');
    expect(said).not.toContain(refusalWords('a-later-word', 'studio', 'restart-chats'));
  });
  it('says that the disk is full only where that was found, and what to do about it; no line to run there, which would end chats', () => {
    expect(refusalWords('no-room', 'studio', 'restart-chats')).toBe('The disk of studio is too full for it. Nothing was done. Free some space on studio, then try again.');
    expect(refusalWords('no-write', 'studio', 'restart-chats')).toBe('MAWS can’t write on studio now. Its disk may be full. Nothing was done. Free some space on studio, then try again.');
    expect(refusalWords('busy', 'studio', 'restart-chats')).toBe('It is being restarted already.');
    for (const why of [...RESTART_REFUSALS, ...OTHERS, 'a-later-word']) expect(refusalThere(why, 'studio')).toBeNull();
  });
  it('gives a line to run there only where MAWS there took the press and couldn’t do anything with it', () => {
    expect(refusalWords('unavailable', 'studio', 'restart-chats')).toBe('studio couldn’t do it now, so nothing was done there. Try again in a moment.');
    expect(refusalThere('unavailable', 'studio')).toEqual({ words: 'If that doesn’t help, see that the disk of studio has room, and run this there:', line: 'mawsd restart' });
  });
});
