// Fleet View's readings (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md, G5 to G10): the
// fleet by channel from several parts, where an act and a reply stand in G10's and G9's order, the inbox's
// conversations with what is unread and what asks, how far a mark may move (G6), and the lines the page signs.
import { describe, expect, it } from 'vitest';
import { marksForAll, marksToWrite, readInbox } from './inbox';
import { actLine, replyLine, replyTextRefusal, takesThreadActs } from './lines';
import { actStanding, replyStanding } from './standing';
import { answered, channelId, channelRecord, iso, localPart, messageRecord, NOW, press, replyRecord, sessionRecord, storePart, stubRecord, uuid } from './test-support/fixtures';
import { readFleet } from './view';

const C = channelId(1);
const D = channelId(2);
const T = (n: number) => uuid(100 + n); // a thread
const S = (n: number) => uuid(200 + n); // a session

describe('the fleet by channel (G10, parent acceptance 1 and 2)', () => {
  const studio = storePart('studioRef000000000', 'studio', {
    sessions: [
      sessionRecord({ session: S(1), alias: 'ux-wave', thread: T(1), channels: [C], project: 'MAWS', charge: 'the tab strip' }),
      sessionRecord({ session: S(2), alias: 'channel-dev', thread: T(2), channels: [C, D], project: 'MAWS' }),
      sessionRecord({ session: S(3), alias: 'loose', thread: T(3), channels: [], project: 'dotfiles', state: 'stopped' }),
      sessionRecord({ session: S(4), alias: 'gone-one', thread: T(4), channels: [C], state: 'retired' }),
      sessionRecord({ session: S(5), alias: 'Remote notes', thread: null, project: 'MAWS' }, { lane: 'B', appSessionId: 'app-1' }),
    ],
    channels: [channelRecord({ id: C, name: 'MAWS', pins: [{ machine: 'mini', op: 'add', id: null, person: null, ts: '2026-12-06T10:00:00Z', seq: 1 }] }), channelRecord({ id: D, name: 'sminos' })],
  });
  // mini last called two hours ago: its part is behind
  const mini = storePart('miniRef00000000000', 'mini', { sessions: [sessionRecord({ session: S(6), alias: 'visuals', thread: T(6), channels: [C], machine: 'mini', project: 'manim' })] }, { heard: iso(NOW - 2 * 3_600_000) });

  it('shows each channel with its threads from every Mac, a thread in two channels in both, an ended one nowhere', () => {
    const fleet = readFleet([studio, mini], NOW);
    expect(fleet.channels.map((c) => [c.name, c.threads.map((t) => t.alias)])).toEqual([
      ['MAWS', ['channel-dev', 'ux-wave', 'visuals']],
      ['sminos', ['channel-dev']],
    ]);
    expect(fleet.sessions.some((s) => s.alias === 'gone-one')).toBe(false);
  });

  it('lists the sessions in no channel by project, a session MAWS runs among them', () => {
    const fleet = readFleet([studio, mini], NOW);
    expect(fleet.unchanneled.map((g) => [g.project, g.sessions.map((s) => s.alias)])).toEqual([
      ['dotfiles', ['loose']],
      ['MAWS', ['Remote notes']],
    ]);
  });

  it('names a channel’s machines: its threads’, a machine pinned by hand, and the time of a copy behind', () => {
    const maws = readFleet([studio, mini], NOW).channels[0]!;
    expect(maws.machines.map((m) => [m.name, m.member, m.pinned, m.behind !== null])).toEqual([
      ['mini', true, true, true],
      ['studio', true, false, false],
    ]);
  });

  it('reads a local part beside a store part, never behind', () => {
    const here = localPart('hereRef00000000000', 'here', { sessions: [sessionRecord({ session: S(7), alias: 'local-one', thread: T(7), channels: [C], machine: 'here' })] });
    const maws = readFleet([studio, here], NOW).channels.find((c) => c.id === C)!;
    expect(maws.threads.map((t) => t.alias)).toContain('local-one');
    expect(maws.machines.find((m) => m.name === 'here')!.behind).toBeNull();
  });
});

describe('where an act stands (G10’s order: the press, the door, the request)', () => {
  const key = uuid(900);
  const line = { v: 1, key, act: 'add', channel: C, thread: T(1), session: S(1) };
  const at = (standing: Parameters<typeof press>[3], requests: Array<{ id: string; state: 'pending' | 'applied' | 'refused' | 'duplicate' | 'withheld'; reason: string | null }> = []) =>
    actStanding(press('studioRef000000000', 'channel', line, standing), (id) => (id === C ? requests.map((r) => ({ ...r, op: 'add' as const, thread: T(1), ts: null })) : null));
  const pending = { v: 1, key, act: 'add', verdict: 'pending', channel: C, request: 'f'.repeat(32), words: 'written' };

  it('reads the press first: waiting, handed, of unknown arrival, refused before the door, ended by the hub', () => {
    expect(at({ state: 'waiting' })).toEqual({ is: 'waiting', handed: false });
    expect(at({ state: 'handed' })).toEqual({ is: 'waiting', handed: true });
    expect(at({ state: 'unknown' })).toEqual({ is: 'unknown' });
    expect(at({ key, state: 'answered', at: iso(NOW), refusal: 'old-door', detail: 'set-1' })).toEqual({ is: 'machine-refused', refusal: 'old-door', detail: 'set-1' });
    expect(at({ key, state: 'answered', at: iso(NOW), end: 'expired' })).toEqual({ is: 'ended', end: 'expired' });
    expect(at({ key, state: 'answered', at: iso(NOW), end: 'cancelled' })).toEqual({ is: 'cancelled' });
  });

  it('then the door’s verdict: applied, or refused in sminos’s words', () => {
    expect(at(answered(key, { v: 1, key, act: 'add', verdict: 'applied', channel: C, request: 'e'.repeat(32), words: 'added' }))).toEqual({ is: 'applied' });
    expect(at(answered(key, { v: 1, key, act: 'add', verdict: 'refused', words: 'that thread has ended' }))).toEqual({ is: 'refused', words: 'that thread has ended' });
    expect(at(answered(key, { what: 'not a verdict' }))).toEqual({ is: 'unreadable' });
  });

  it('then, for `pending`, the request in the channel’s record; one the copy no longer lists is unknown (V4)', () => {
    const id = 'f'.repeat(32);
    expect(at(answered(key, pending), [{ id, state: 'pending', reason: null }])).toEqual({ is: 'pending' });
    expect(at(answered(key, pending), [{ id, state: 'applied', reason: null }])).toEqual({ is: 'applied' });
    expect(at(answered(key, pending), [{ id, state: 'refused', reason: 'superseded' }])).toEqual({ is: 'superseded' });
    expect(at(answered(key, pending), [{ id, state: 'refused', reason: 'bound' }])).toEqual({ is: 'request-refused', reason: 'bound' });
    // sminos's `duplicate` and `withheld` are settled, and neither was carried out
    expect(at(answered(key, pending), [{ id, state: 'duplicate', reason: null }])).toEqual({ is: 'request-refused', reason: 'duplicate' });
    expect(at(answered(key, pending), [{ id, state: 'withheld', reason: 'audience' }])).toEqual({ is: 'request-refused', reason: 'audience' });
    expect(at(answered(key, pending), [])).toEqual({ is: 'aged-out' });
  });
});

describe('where a reply stands (G9)', () => {
  const key = uuid(901);
  const line = { v: 1, key, act: 'reply', session: S(1), text: 'Go on.' };
  const of = (standing: Parameters<typeof press>[3]) => replyStanding(press('studioRef000000000', 'message', line, standing));
  it('reads the words door’s verdict, and the hub’s and the machine’s ends apart from it', () => {
    expect(of(answered(key, { v: 1, key, act: 'reply', verdict: 'applied', delivery: 'waking', words: 'w' }))).toMatchObject({ is: 'answered', verdict: { delivery: 'waking' } });
    expect(of(answered(key, { v: 1, key, act: 'reply', verdict: 'applied', delivery: 'held', hold: 'lane', words: 'held: lane' }))).toMatchObject({ is: 'answered', verdict: { delivery: 'held', words: 'held: lane' } });
    expect(of(answered(key, { v: 1, key, act: 'reply', verdict: 'refused', words: 'gone on' }))).toMatchObject({ is: 'answered', verdict: { verdict: 'refused' } });
    expect(of({ key, state: 'answered', at: iso(NOW), end: 'expired' })).toEqual({ is: 'ended', end: 'expired' });
    expect(of({ key, state: 'answered', at: iso(NOW), refusal: 'not-theirs' })).toEqual({ is: 'machine-refused', refusal: 'not-theirs', detail: null });
  });
});

describe('the inbox (G5, G8)', () => {
  const W = 'studio/' + S(1);
  const R = `${W}~${'d'.repeat(16)}`;
  const part = storePart('studioRef000000000', 'studio', {
    sessions: [sessionRecord({ session: S(1), alias: 'ux-wave', thread: T(1), project: 'MAWS' })],
    messages: [
      messageRecord({ project: 'MAWS', writer: W, seq: 1, session: S(1), text: 'U7’s rows are in', time: NOW - 5 * 86_400_000 }),
      messageRecord({ project: 'MAWS', writer: W, seq: 2, session: S(1), text: 'Say which: ***build groups or drop them***.', time: NOW - 2 * 86_400_000 }),
      stubRecord({ project: 'MAWS', writer: W, seq: 3, session: S(1), title: 'A long report', notice: false, time: NOW - 86_400_000 }),
      replyRecord({ project: 'MAWS', writer: R, seq: NOW - 3 * 86_400_000, session: S(1), key: uuid(902), text: 'Good. Take U13a next.', time: NOW - 3 * 86_400_000 }),
      // a session the copy holds no record of: named from its newest message's sender
      messageRecord({ project: 'manim', writer: 'studio/' + S(9), seq: 4, session: S(9), text: 'Episode 4 rendered', from: 'animationalizers' }),
    ],
    streams: [
      { project: 'MAWS', writer: W, session: S(1), to: 3, mark: 1 },
      { project: 'MAWS', writer: R, session: S(1), to: NOW - 3 * 86_400_000, mark: null },
      { project: 'manim', writer: 'studio/' + S(9), session: S(9), to: 4, mark: 4 },
    ],
  });

  it('makes one conversation a session, named from its record or its newest sender, newest first', () => {
    const inbox = readInbox([part]);
    expect(inbox.map((c) => [c.name, c.unread, c.needsYou])).toEqual([
      ['animationalizers', 0, false],
      ['ux-wave', 2, true],
    ]);
  });

  it('keeps the owner’s replies apart: never unread, matched by their press’s key', () => {
    const ux = readInbox([part]).find((c) => c.name === 'ux-wave')!;
    expect(ux.replies).toEqual([expect.objectContaining({ key: uuid(902), text: 'Good. Take U13a next.' })]);
    expect(ux.streams.map((s) => s.writer)).toEqual([W]);
  });

  it('draws a stub in its place, asking only where its envelope carries the notice', () => {
    const ux = readInbox([part]).find((c) => c.name === 'ux-wave')!;
    expect(ux.messages.map((m) => [m.seq, m.unread, m.asks, m.stub?.title ?? null])).toEqual([
      [1, false, false, null],
      [2, true, true, null],
      [3, true, false, 'A long report'],
    ]);
  });

  it('moves a mark only along the unbroken run of unread messages whose ends were seen, oldest first (G6)', () => {
    const ux = readInbox([part]).find((c) => c.name === 'ux-wave')!;
    const [, second, third] = ux.messages;
    expect(marksToWrite(ux, new Set([third!.id]))).toEqual([]);
    expect(marksToWrite(ux, new Set([second!.id]))).toEqual([{ project: 'MAWS', writer: W, seq: 2 }]);
    expect(marksToWrite(ux, new Set([second!.id, third!.id]))).toEqual([{ project: 'MAWS', writer: W, seq: 3 }]);
  });

  it('marks every unread stream to its last for “Mark all read”', () => {
    expect(marksForAll(readInbox([part]))).toEqual([{ machine: 'studioRef000000000', project: 'MAWS', writer: W, seq: 3 }]);
  });
});

describe('the lines the page signs', () => {
  it('refuses a reply’s text the words door would, before anything is signed', () => {
    expect(replyTextRefusal('')).toBe('empty');
    expect(replyTextRefusal('a'.repeat(20_001))).toBe('too-long');
    expect(replyTextRefusal('😀'.repeat(20_000))).toBeNull();
    expect(replyTextRefusal('half \ud83d')).toBe('surrogate');
    expect(replyLine(uuid(1), S(1), 'Go on.')).toEqual({ v: 1, key: uuid(1), act: 'reply', session: S(1), text: 'Go on.' });
  });

  it('writes an act through FV2’s guards, and takes one on a thread only at set 3 or above', () => {
    expect(actLine({ act: 'remove', channel: C, thread: T(1), session: S(1) }, uuid(2))).toEqual({ v: 1, key: uuid(2), act: 'remove', channel: C, thread: T(1), session: S(1) });
    expect(actLine({ act: 'remove', channel: C, thread: 'not-a-thread', session: S(1) }, uuid(2))).toBeNull();
    expect([null, 2, 3].map(takesThreadActs)).toEqual([false, false, true]);
  });
});
