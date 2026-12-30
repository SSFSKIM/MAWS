// UC-7.5's two tables (UX wave U9, M1; docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md, Interfaces §3):
// the sentence a control issuing an act on a session on another machine is disabled with, and the sentence of an act
// that ended without its effect. One function each, so every child words them alike. The machine is invented.
import { describe, expect, it } from 'vitest';
import { disabledWords, refusalWords, REMOTE_NEEDS, servedByTerminalRecord, SESSION_ACTS_CAPABILITY, type RemoteStanding } from './remote-unavailable';
import { OUTSIDE_FILES_CAPABILITY } from '@shared/files/outside';

const M = 'Loft';
const UP: RemoteStanding = { machine: M, phase: 'up', capabilities: [SESSION_ACTS_CAPABILITY], owner: true };
const at = (fields: Partial<RemoteStanding>): RemoteStanding => ({ ...UP, ...fields });
describe('the record of a session a terminal holds on another machine', () => {
  it('is asked behind a capability of its own, and its id serves only the reads and acts the record answers', () => {
    expect(REMOTE_NEEDS['session.terminalRecord']).toBe('rl2.terminal-records');
    for (const name of ['files.read', 'git.status', 'scm.commit', 'fs.tasks', 'artifacts.get', 'pty.open']) expect([name, servedByTerminalRecord(name)]).toEqual([name, true]);
    for (const name of ['session.send', 'session.acquire', 'session.archive', 'session.status', 'files.upload']) expect([name, servedByTerminalRecord(name)]).toEqual([name, false]);
  });
});


describe('disabledWords: before the act', () => {
  it('closes the menu acts while the link connects or reconnects, and holds Send, Stop and Dismiss', () => {
    expect(disabledWords('session.rename', at({ phase: 'connecting', capabilities: null }))).toBe('Connecting to Loft…');
    expect(disabledWords('session.update', at({ phase: 'reconnecting', capabilities: null }))).toBe('Reconnecting to Loft…');
    for (const command of ['session.send', 'session.interrupt', 'attention.acknowledge'] as const) expect(disabledWords(command, at({ phase: 'reconnecting', capabilities: null })), command).toBeNull();
  });

  it('closes the answers of a session drawn from what was kept of it, whatever its machine’s link does (RW5)', () => {
    const kept = 'Catching up with Loft…';
    for (const phase of ['up', 'reconnecting', 'offline'] as const) expect(disabledWords('maws.ask.answer', at({ phase, capabilities: null, kept })), phase).toBe(kept);
    expect(disabledWords('maws.ask.answer', UP)).toBeNull();
    expect(disabledWords('session.rename', at({ kept }))).toBeNull();
  });

  it('closes Fork for a member known not to own the machine, after the build and the phase', () => {
    expect(disabledWords('session.fork', at({ owner: false }))).toBe('Only Loft’s owners can fork a session there.');
    expect(disabledWords('session.fork', at({ owner: null }))).toBeNull(); // not known: the machine decides
    expect(disabledWords('session.fork', UP)).toBeNull();
    expect(disabledWords('session.fork', at({ owner: false, capabilities: ['rl2.feeds'] }))).toBe('Can’t fork on Loft yet. Update MAWS on Loft and try again.');
    expect(disabledWords('session.fork', at({ owner: false, phase: 'reconnecting', capabilities: null }))).toBe('Reconnecting to Loft…');
  });
});

// UX wave U6f (M2; docs/doperpowers/plans/2026-11-15-ux-wave-U6f-outside-file-another-machine.md, §C): a file outside a
// session's folders opened, listed, chosen and saved there goes only to a machine whose endpoint lists
// `rl2.outside-files`; the save leaves the declared set U6e put it in. M3 gives the four their words.
describe('the outside acts over the link', () => {
  // M3 (decision 12, §D): the four's words, and the sentences of decision 12's table as the two functions answer them
  const OUT: RemoteStanding = { machine: 'studio', phase: 'up', capabilities: [OUTSIDE_FILES_CAPABILITY], owner: true };
  const out = (fields: Partial<RemoteStanding>): RemoteStanding => ({ ...OUT, ...fields });

  it('close Open File… with the first sentence of decision 12’s table that applies, and offer it to an owner alone', () => {
    const open = (standing: RemoteStanding) => disabledWords('files.chooseOutside', standing);
    expect(open(out({ capabilities: ['rl2.session-acts'] }))).toBe('Can’t open a file on studio yet. Update MAWS on studio and try again.');
    expect(open(out({ capabilities: ['rl2.session-acts'], owner: false }))).toBe('Can’t open a file on studio yet. Update MAWS on studio and try again.');
    expect(open(out({ phase: 'offline', capabilities: null }))).toBe('Open File is unavailable while studio doesn’t answer.');
    expect(open(out({ phase: 'offline', capabilities: null, away: 'this Mac is offline' }))).toBe('Open File is unavailable while this Mac is offline.');
    expect(open(out({ phase: 'connecting', capabilities: null }))).toBe('Connecting to studio…');
    expect(open(out({ phase: 'reconnecting', capabilities: null }))).toBe('Reconnecting to studio…');
    expect(open(out({ owner: false }))).toBe('Only studio’s owners can open a file there.');
    expect(open(out({ owner: null }))).toBe('Only studio’s owners can open a file there.'); // R10: an owner unknown is not offered
    expect(open(OUT)).toBeNull();
    expect(open(out({ capabilities: null }))).toBeNull(); // an unknown capability list closes nothing
  });
});

describe('refusalWords: an act that ended without its effect', () => {
  const words = (refusal: string, command: Parameters<typeof refusalWords>[0] = 'session.rename') => refusalWords(command, M, refusal);

  it('answers each row of UC-7.5’s second table', () => {
    expect(words('offline')).toBe('Not renamed: Loft doesn’t answer');
    expect(words('not-sent', 'session.archive')).toBe('Not archived: Loft never got it');
    expect(words('not-offered', 'session.update')).toBe('Not unarchived: update MAWS on Loft and try again');
    expect(words('owners-only', 'session.fork')).toBe('Not forked: only Loft’s owners can');
    expect(words('step-up', 'session.fork')).toBe('Not forked: the confirmation was cancelled');
    expect(words('read-only', 'attention.acknowledge')).toBe('Not dismissed: Loft is set read-only');
    for (const busy of ['unavailable', 'restart', 'busy']) expect(words(busy, 'session.interrupt'), busy).toBe('Not stopped: Loft is busy; try again in a moment');
    expect(words('state-too-old')).toBe('Not renamed: Loft hasn’t had the org’s state for a month');
    expect(words('no-target', 'session.send')).toBe('Not sent: Loft refused it (no-target)');
  });

  it('words a `grade` refusal by the rank the act needed', () => {
    expect(words('grade', 'session.fork')).toBe('Not forked: you can’t start sessions on Loft');
    expect(words('grade', 'session.archive')).toBe('Not archived: only the session’s owners can');
    expect(words('grade', 'session.update')).toBe('Not unarchived: only the session’s owners can');
    expect(words('grade', 'attention.acknowledge')).toBe('Not dismissed: you can read this session but not act on it');
    expect(words('grade', 'session.send')).toBe('Not sent: you can read this session but not act on it');
  });
});
