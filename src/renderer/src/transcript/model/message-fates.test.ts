// A sent message's row by what is known of it since its call answered (RW10 G7): the row, the turn's last line and the
// mending of an earlier failure all follow the listing, a step that goes back included; a row whose step moved is
// another row, and no other row is.
import { describe, expect, it } from 'vitest';
import type { FateMessage, FateRecipient } from '@shared/sessions/fates';
import { rowsOf, turnDerivations, withAllExpanded } from './derive';
import { fateLookupOf } from './fates';
import { deliveryOf, partyWords } from './message';
import { applyEvents, createState, withFates, type TranscriptState } from './reduce';
import type { Row } from './rows';
import { builder, type Builder } from './test-events';

type Message = Extract<Row, { kind: 'agent_message' }>;
const PLANNER = '7a000001-0000-4000-8000-0000000000a7';
const send = (b: Builder, n: number, to: string | string[], result: string) => {
  b.toolUse(`m${n}`, 'MessageAgent', { to, message: `Ship ${n}.` });
  b.result(`m${n}`, `recorded 0c0f3f0e:${n} in atlas\n${result}`);
};
const read = (b: Builder): TranscriptState => ({ ...withAllExpanded(applyEvents(createState(null, null), b.events)), lineage: { latest: null } }); // a line of its own
const stateOf = (calls: (b: Builder) => void): TranscriptState => {
  const b = builder();
  b.turn('u1');
  calls(b);
  b.end(['u1']);
  return read(b);
};
const known = (...of: [n: number, ...to: Partial<FateRecipient>[]][]) =>
  fateLookupOf(of.map(([n, ...to]): FateMessage => ({ id: `m:${n}`, project: 'atlas', ref: `0c0f3f0e:${n}`, at: '2026-12-30T05:01:12.040Z', to: to.map((one, i) => ({ n: i, session: PLANNER, alias: 'planner', step: 'left', ...one })) })));
const messages = (rows: Row[]) => rows.filter((row): row is Message => row.kind === 'agent_message');
const said = (state: TranscriptState) => messages(rowsOf(state)).map((row) => deliveryOf(row)?.text ?? null);
const ON_ITS_WAY = 'planner: recorded (on mini)';

describe('a sent message’s row', () => {
  it('says what the tool said until more is known, then each step, forward and back', () => {
    let state = stateOf((b) => send(b, 11, '@planner', ON_ITS_WAY));
    const seen: (string | null)[] = [...said(state)];
    for (const to of [{ step: 'left' }, { step: 'there', machine: 'mini' }, { step: 'held', why: 'cwd', machine: 'mini' }, { step: 'handed' }, { step: 'entered' }, { step: 'answered' }, { step: 'left' }]) {
      state = withFates(state, known([11, to]));
      seen.push(...said(state));
    }
    seen.push(...said(withFates(state, undefined)));
    expect(seen).toEqual(['written here, on its way to mini', 'on its way to mini', 'waiting on mini', 'held on mini', 'handed over', null, null, 'on its way to mini', 'written here, on its way to mini']);
  });

  it('says why it did not arrive, and what can be done, as its reason and the turn’s last line do', () => {
    const state = withFates(stateOf((b) => send(b, 11, '@planner', ON_ITS_WAY)), known([11, { step: 'undelivered', why: 'read-only', machine: 'mini' }]));
    const [row] = messages(rowsOf(state));
    expect(deliveryOf(row!)).toEqual({ text: 'not delivered', tone: 'bad', why: 'mini takes nothing from other machines' });
    expect(row!.peer).toMatchObject({ result: 'failed', resultText: 'mini takes nothing from other machines' });
    expect(JSON.stringify(rowsOf(state).filter((other) => other !== row))).toContain('message to planner not delivered');
  });

  it('lists each of several by itself', () => {
    const state = withFates(stateOf((b) => send(b, 11, ['@planner', '@drafts'], `${ON_ITS_WAY}\ndrafts: sent`)), known([11, { step: 'held', why: 'mode', machine: 'mini' }]));
    const [row] = messages(rowsOf(state));
    expect(row!.peer!.parties!.map(partyWords)).toEqual(['held on mini; started now, the session would stop to ask for approval', null]);
    expect(deliveryOf(row!)?.text).toBe('1 held');
  });

  it('mends an earlier failure once the later message is known to have been handed over, and not before', () => {
    let state = stateOf((b) => {
      send(b, 11, `@${PLANNER}`, `@${PLANNER} → planner: not sent: its session has ended`);
      send(b, 12, `@${PLANNER}`, `@${PLANNER} → planner: recorded (on mini)`);
    });
    const mended = () => messages(rowsOf(state))[0]!.peer?.repaired === true;
    expect(mended()).toBe(false);
    state = withFates(state, known([12, { step: 'there' }]));
    expect(mended()).toBe(false);
    state = withFates(state, known([12, { step: 'entered' }]));
    expect(mended()).toBe(true);
    state = withFates(state, known([12, { step: 'left' }]));
    expect(mended()).toBe(false);
  });
});

describe('which session a later message reached', () => {
  const OTHER = '7a000009-0000-4000-8000-0000000000a9';
  const ENDED = { step: 'undelivered', why: 'ended' };
  /** Whether the first of two messages, undelivered, counts as mended by the second, which arrived. */
  const mended = (first: string, second: string, ...sessions: [string, string]) => {
    const state = stateOf((b) => {
      send(b, 11, first, `${first.replace('@', '')}: recorded (on mini)`);
      send(b, 12, second, `${second.replace('@', '')}: recorded (on mini)`);
    });
    return messages(rowsOf(withFates(state, known([11, { ...ENDED, session: sessions[0] }], [12, { step: 'entered', session: sessions[1] }]))))[0]!.peer?.repaired === true;
  };

  it('is the one its machine says, whatever address each message was written to', () => {
    expect(mended('@planner', '@planner', PLANNER, PLANNER)).toBe(true);
    expect(mended('@planner', '@planner', PLANNER, OTHER)).toBe(false); // the name went to another session
    expect(mended('@planner', `@${PLANNER}`, PLANNER, PLANNER)).toBe(true);
    expect(mended('@planner', '@atlas/planner', PLANNER, PLANNER)).toBe(true);
  });

  it('is an agent of that session only where both were for that agent', () => {
    const agents = (one: string, other: string) => {
      const state = stateOf((b) => {
        send(b, 11, `@${PLANNER}.${one}`, `@${PLANNER}.${one} → planner: recorded (on mini)`);
        send(b, 12, `@${PLANNER}.${other}`, `@${PLANNER}.${other} → planner: recorded (on mini)`);
      });
      return messages(rowsOf(withFates(state, known([11, { ...ENDED, agent: one }], [12, { step: 'entered', agent: other }]))))[0]!.peer?.repaired === true;
    };
    expect([agents('a1b2c3', 'a1b2c3'), agents('a1b2c3', 'a9b9c9')]).toEqual([true, false]);
  });
});

describe('a change of the listing', () => {
  const two = () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'ls' });
    b.result('t1', 'a');
    send(b, 11, '@planner', ON_ITS_WAY);
    send(b, 12, '@planner', ON_ITS_WAY);
    b.text('m9', 0, 'Told.');
    b.end(['u1']);
    b.turn('u2');
    b.text('m10', 0, 'And more.');
    send(b, 13, '@planner', ON_ITS_WAY);
    b.end(['u2']);
    return read(b);
  };

  it('makes another row of the message that moved and of its turn’s line, and of no other', () => {
    const first = known([11, {}], [12, {}], [13, {}])!;
    let state = withFates(two(), first);
    const before = rowsOf(state);
    turnDerivations.count = 0;
    const next = fateLookupOf([...known([11, {}], [12, { step: 'entered' }], [13, {}])!.values()].flat(), first);
    state = withFates(state, next);
    const after = rowsOf(state);
    expect(turnDerivations.count).toBe(1); // its own turn alone
    const moved = after.filter((row, i) => row !== before[i]);
    expect(moved.map((row) => (row.kind === 'agent_message' ? row.peer?.toolUseId : row.id))).toEqual(['m12', 'divider:turn:u1']); // the turn's own line counts what was sent
  });

  it('that concerns no message drawn here changes nothing', () => {
    let state = withFates(two(), known([11, {}]));
    const before = rowsOf(state);
    turnDerivations.count = 0;
    state = withFates(state, fateLookupOf([...state.fates!.values()].flat().concat(...known([99, { step: 'entered' }])!.values()), state.fates));
    expect(rowsOf(state)).toBe(before);
    expect(turnDerivations.count).toBe(0);
  });
});
