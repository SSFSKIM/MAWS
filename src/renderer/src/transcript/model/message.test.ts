// What a sent message's row says of how far it came, and which later message mends one that did not arrive (RW10 G7), from
// the calls and results through the reducer and the derivation. Every text here is invented, in the shapes sminos prints.
import { describe, expect, it } from 'vitest';
import type { Fate, FateStep } from '@shared/sessions/fate';
import { rowsOf, withAllExpanded } from './derive';
import { deliveryOf, partyWords, reachOf } from './message';
import { applyEvents, createState } from './reduce';
import type { MessageParty, Row } from './rows';
import { RowSchema } from './schema';
import { serializeRows } from './serialize';
import { builder, type Builder } from './test-events';

type Message = Extract<Row, { kind: 'agent_message' }>;
const turnOf = (calls: (b: Builder) => void): Row[] => {
  const b = builder();
  b.turn('u1');
  calls(b);
  b.end(['u1']);
  return rowsOf(withAllExpanded(applyEvents(createState(null, null), b.events)));
};
let calls = 0;
const send = (b: Builder, to: string | string[], result: string, isError = false) => {
  const id = `m${(calls += 1)}`;
  b.toolUse(id, 'MessageAgent', { to, message: 'Ship it.' });
  b.result(id, result, { isError });
};
const native = (b: Builder, to: string, ok: boolean) => {
  const id = `m${(calls += 1)}`;
  b.toolUse(id, 'SendMessage', { to, message: 'Ship it.' });
  b.result(id, JSON.stringify({ success: ok }), { structured: { success: ok, message: ok ? 'queued' : `No agent named ${to} is reachable.` } });
};
const messages = (rows: Row[]) => rows.filter((row): row is Message => row.kind === 'agent_message');
const one = (to: string | string[], result: string): Message => messages(turnOf((b) => send(b, to, result)))[0]!;
/** The row's party as a later word of it leaves it. */
const withFates = (row: Message, fates: readonly (Partial<Fate> | null)[]): Message => ({
  ...row, peer: { ...row.peer!, parties: row.peer!.parties!.map((party, i): MessageParty => (fates[i] == null ? party : { ...party, fate: { id: 'm:12', to: party.address!, step: 'unknown', ...fates[i] } })) },
});

describe('how far a message is said to have come', () => {
  it.each([
    ['planner: sent', null],
    ['planner: sent (woken)', null],
    ['planner: recorded (on mini)', { text: 'written here, on its way to mini', why: 'not known yet whether it arrives' }],
    ['planner: written here, on its way to mini; not known yet whether it arrives', { text: 'written here, on its way to mini', why: 'not known yet whether it arrives' }],
    ['planner: recorded (on mini): the session is stopped, and its machine wakes it with this', { text: 'written here, on its way to mini', why: 'the session is stopped, and its machine wakes it with this' }],
    ['planner: recorded: its process is starting, and the daemon delivers it', { text: 'waiting', why: 'its process is starting, and the daemon delivers it' }],
    ['planner: recorded and held on mini: the session is stopped and is not woken: its directory is gone; it is pushed when a process of it runs again', { text: 'held on mini', why: 'the session’s folder is gone' }],
    ['planner: sent?', { text: 'not known', why: 'it may have been handed over' }],
    ['planner: failed: the bridge refused it', { text: 'not delivered', tone: 'bad', why: 'the bridge refused it' }],
  ])('"%s"', (result, said) => expect(deliveryOf(one('@planner', result))).toEqual(said));

  it('to several, says the least far of them with how many, and of all alike what is said of one', () => {
    const to = ['@planner', '@builder', '@tester'];
    expect(deliveryOf(one(to, 'planner: sent\nbuilder: recorded (on mini)\ntester: sent'))).toEqual({ text: '1 only written here', why: 'written here, on its way to mini; not known yet whether it arrives' });
    expect(deliveryOf(one(to, 'planner: recorded and held: its directory is gone\nbuilder: recorded (on mini)\ntester: recorded (on studio)'))?.text).toBe('2 only written here');
    expect(deliveryOf(one(to, 'planner: recorded (on mini)\nbuilder: recorded (on mini)\ntester: recorded (on mini)'))?.text).toBe('written here, on its way to mini');
    expect(deliveryOf(one(to, 'planner: recorded (on mini)\nbuilder: recorded (on studio)\ntester: recorded (on mini)'))?.text).toBe('written here');
    expect(deliveryOf(one(to, 'planner: recorded (on mini)\nbuilder: not sent: its session has ended\ntester: sent'))).toEqual({ text: '1 not delivered', tone: 'bad', why: 'its session has ended' });
  });

  it('follows a later step in place of the call’s own words, and is quiet once the message is in the conversation', () => {
    const row = one('@planner', 'planner: recorded (on mini)');
    const said = (step: FateStep, why?: Fate['why']) => deliveryOf(withFates(row, [{ step, ...(why && { why }) }]));
    expect(said('left')).toEqual({ text: 'on its way to mini', why: 'nothing known since; sent again, it may arrive twice' });
    expect(said('there')?.text).toBe('waiting on mini');
    expect(said('held', 'mode')).toEqual({ text: 'held on mini', why: 'started now, the session would stop to ask for approval' });
    expect(said('undelivered', 'ended')).toEqual({ text: 'not delivered', tone: 'bad', why: 'the session ended first; if it is started again, send the message again' });
    expect(said('handed')?.text).toBe('handed over');
    expect(said('entered')).toBeNull();
    expect(said('answered')).toBeNull();
    expect(said('unknown')).toEqual({ text: 'not known', why: 'it may have arrived; sent again, it may arrive twice' });
  });

  it('gives each recipient its own words, and none to one this machine handed it to', () => {
    const row = one(['@planner', '@builder', '@tester', '@ghost'], 'planner: sent\nbuilder: recorded (on mini)\ntester: recorded (on mini)\n@ghost: not sent: no member @ghost');
    const parties = withFates(row, [null, null, { step: 'entered' }]).peer!.parties!;
    expect(parties.map(reachOf)).toEqual(['handed', 'kept', 'entered', 'undelivered']);
    expect(parties.map(partyWords)).toEqual([null, 'written here, on its way to mini; not known yet whether it arrives', 'in its conversation', 'no member @ghost']);
  });

  it('is not known where its call’s answer doesn’t say it, whatever it says of others, or never came; and is sending while the call runs', () => {
    const NOT_KNOWN = { text: 'not known', why: 'it may have arrived' };
    expect(deliveryOf(one('@planner', 'Delivered with thanks.'))).toEqual(NOT_KNOWN);
    const cut = one(['@planner', '@builder'], 'recorded 77d0e1b2:12 in acme\nplanner: sent\nbuil');
    expect(deliveryOf(cut)).toEqual({ text: '1 not known', why: 'not known; it may have arrived' });
    expect(cut.peer!.parties!.map(partyWords)).toEqual([null, 'not known; it may have arrived']);
    const asked = (end: boolean) => {
      const b = builder();
      b.turn('u1');
      b.toolUse('m0', 'MessageAgent', { to: ['@planner', '@builder'], message: 'Ship it.' });
      if (end) b.end(['u1']);
      return messages(rowsOf(withAllExpanded(applyEvents(createState(null, null), b.events))))[0]!;
    };
    expect(deliveryOf(asked(true))).toEqual({ text: 'not known', why: 'the call was never answered' });
    expect(deliveryOf(asked(false))).toEqual({ text: 'sending', why: null });
    expect(asked(false).peer!.parties!.map(partyWords)).toEqual([null, null]);
    // recorded, and no session there but the sender's
    expect(deliveryOf(one('@all', '@all in acme: 0 sessions in acme\nrecorded 77d0e1b2:12 in acme'))).toBeNull();
  });

  it('is copied with its words, keeps its refs, and is a row by the schema', () => {
    const row = one('@acme/planner', 'recorded 77d0e1b2:12 in acme\nplanner: recorded (on mini)');
    expect(serializeRows([row])).toContain('planner · written here, on its way to mini: not known yet whether it arrives');
    expect(row.peer?.refs).toEqual([{ ref: '77d0e1b2:12', project: 'acme' }]);
    for (const drawn of [row, withFates(row, [{ step: 'held', why: 'cwd', at: '2026-12-30T14:02:00Z' }])]) expect(RowSchema.parse(drawn)).toEqual(drawn);
  });

  it('is counted as written, not as a session messaged', () => {
    const parts = (result: string) => turnOf((b) => send(b, ['@planner', '@builder'], result)).flatMap((row) => (row.kind === 'divider' ? row.parts : []));
    expect(parts('planner: sent\nbuilder: sent')).toEqual(['messaged 2 other sessions']);
    expect(parts('planner: recorded (on mini)\nbuilder: recorded (on mini)')).toEqual(['wrote to 2 other sessions']);
    expect(parts('planner: sent\nbuil')).toEqual(['messaged another session', 'wrote to another session']);
    const unanswered = turnOf((b) => b.toolUse('m0', 'MessageAgent', { to: '@planner', message: 'Ship it.' }));
    expect(unanswered.flatMap((row) => (row.kind === 'divider' ? row.parts : []))).toEqual(['wrote to another session (1 stopped)']);
  });
});

describe('a later message mends one that did not arrive', () => {
  const LOST = 'not sent: its session has ended';
  const mended = (build: (b: Builder) => void) => {
    const rows = turnOf(build);
    const divider = rows.find((row): row is Extract<Row, { kind: 'divider' }> => row.kind === 'divider')!;
    return { repaired: messages(rows)[0]!.peer?.repaired === true, stands: divider.outcome.failed.length > 0 };
  };
  const YES = { repaired: true, stands: false };
  const NO = { repaired: false, stands: true };

  it('that is known to have reached the same session', () => {
    expect(mended((b) => { send(b, '@planner', `planner: ${LOST}`); send(b, '@planner', 'planner: sent'); })).toEqual(YES);
    expect(mended((b) => { send(b, '@4f2a91c0', `@4f2a91c0: ${LOST}`); send(b, '@4f2a91c0-1111-4222-8333-444455556666', '@4f2a91c0-1111-4222-8333-444455556666 → planner: sent (woken)'); })).toEqual(YES);
    expect(mended((b) => { send(b, ['@planner', '@builder'], `planner: ${LOST}\nbuilder: ${LOST}`); send(b, '@planner', 'planner: sent'); send(b, '@builder', 'builder: sent'); })).toEqual(YES);
  });

  it('but not one that is only written here, waits, is held or isn’t known', () => {
    for (const later of ['recorded (on mini)', 'written here, on its way to mini; not known yet whether it arrives', 'recorded: its process is starting, and the daemon delivers it', 'awaiting-admission', 'pending', 'sent?']) {
      expect(mended((b) => { send(b, '@planner', `planner: ${LOST}`); send(b, '@planner', `planner: ${later}`); }), later).toEqual(NO);
    }
  });

  it('nor one to another address under the same name', () => {
    expect(mended((b) => { send(b, '@acme/planner', `planner: ${LOST}`); send(b, '@platform/planner', 'planner: sent'); })).toEqual(NO);
    expect(mended((b) => { send(b, '@4f2a91c0', `@4f2a91c0 → planner: ${LOST}`); send(b, '@77d0e1b2', '@77d0e1b2 → planner: sent'); })).toEqual(NO);
    expect(mended((b) => { native(b, 'planner', false); send(b, '@planner', 'planner: sent'); })).toEqual(NO);
    expect(mended((b) => { send(b, ['@planner', '@builder'], `planner: ${LOST}\nbuilder: ${LOST}`); send(b, '@planner', 'planner: sent'); })).toEqual(NO);
  });

  it('by its name where neither has an address', () => {
    expect(mended((b) => { native(b, 'planner', false); native(b, 'planner', true); })).toEqual(YES);
    expect(mended((b) => { native(b, 'planner', false); native(b, 'builder', true); })).toEqual(NO);
  });
});
