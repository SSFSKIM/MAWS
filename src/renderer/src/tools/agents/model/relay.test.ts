import { describe, expect, it } from 'vitest';
import type { AgentId, AppSessionId } from '@shared/graph/ids';
import type { SessionEvent } from '@shared/graph/events';
import { event, replayed } from '../../../../../../test/support/agents-events';
import { expectNoGrantSent } from '../../../../../../test/support/grant-readers'; // ticket 733a
import { consentMessage, personsGrants } from '@shared/engine/arrival';
import { asTyped, GRANT_BREAK, NAME_LEFT_OUT, quotesGrant } from '@shared/engine/grant';
import { matchesReceipt, matchesSendMessage, relayOutcome, relayText, replyIn, sendCarries, type Relay } from './relay';

const events = replayed('pass3', 'relay-to-child');
const LOOPER = 'a7aea42f9bed9b3ea' as AgentId; // the idle and busy cases' background child
const WALKER = 'accea5ba03e220b64' as AgentId; // the foreground case's child, resumed by the relay
const at = (seq: number, kind: SessionEvent['kind']) => {
  const found = events.find((e) => e.seq === seq && e.kind === kind);
  if (!found) throw new Error(`no ${kind} at ${seq}`);
  return found;
};
const relay = (agentId: AgentId, text: string): Relay => ({
  appSessionId: 'A' as AppSessionId, agentId, name: null, text,
  state: { kind: 'forwarded', messageUuid: 'u1' as never, sentAt: '', toolUseId: 'toolu_x' as never, forwardedAt: '', parentRounds: 1, childEndedAt: null },
});

describe('relay model', () => {
  describe('matchesSendMessage', () => {
    const idle = at(196, 'tool.use');

    it('matches by a real name, never by the description', () => {
      const toName = event('tool.use', { toolName: 'SendMessage', input: { to: 'reader', message: 'x' } }, { seq: 2 });
      expect(matchesSendMessage(toName, { agentId: LOOPER, name: 'reader' })).toBe(true);
      expect(matchesSendMessage(toName, { agentId: LOOPER, name: null })).toBe(false);
      const toDescription = event('tool.use', { toolName: 'SendMessage', input: { to: 'Loop rounds until stop.txt' } }, { seq: 3 });
      expect(matchesSendMessage(toDescription, { agentId: LOOPER, name: null })).toBe(false);
    });

    it('does not match a SendMessage to another agent, from a child, or another tool', () => {
      expect(matchesSendMessage(idle, { agentId: WALKER, name: null })).toBe(false);
      const fromChild = event('tool.use', { toolName: 'SendMessage', input: { to: LOOPER }, agentId: WALKER }, { seq: 4 });
      expect(matchesSendMessage(fromChild, { agentId: LOOPER, name: null })).toBe(false);
      expect(matchesSendMessage(event('tool.use', { toolName: 'Bash', input: { to: LOOPER } }, { seq: 5 }), { agentId: LOOPER, name: null })).toBe(false);
    });
  });

  describe('matchesReceipt', () => {
    const text = 'Say PING in your next inbox line';
    const r = relay(LOOPER, text);

    it('does not match the parent’s own message, a child message without the text, or another child’s', () => {
      expect(matchesReceipt(event('user.message', { agentId: null, content: text }, { seq: 902 }), r)).toBe(false);
      expect(matchesReceipt(event('user.message', { agentId: LOOPER, content: 'something else' }, { seq: 903 }), r)).toBe(false);
      expect(matchesReceipt(event('user.message', { agentId: WALKER, content: text }, { seq: 904 }), r)).toBe(false);
    });

    // RW5: what a lost link held back is told with its long texts cut
    it('knows a cut message whose beginning and length are the text’s, and takes any other for no evidence', () => {
      const long = 'Say PING in your next inbox line. '.repeat(20);
      const cut = (e: SessionEvent, field: string, length: number) => ({ ...e, light: [[field, length]] }) as unknown as SessionEvent;
      const child = (content: string, length: number) => cut(event('user.message', { agentId: LOOPER, content }, { seq: 905 }), 'content', length);
      expect(matchesReceipt(child(long.slice(0, 256), long.length), relay(LOOPER, long))).toBe(true);
      expect(matchesReceipt(child(`From the owner: ${long}`.slice(0, 256), long.length + 16), relay(LOOPER, long))).toBe(false);
      expect(matchesReceipt(child('Something else. '.repeat(16), 4_000), relay(LOOPER, long))).toBe(false);
      const peer = { kind: 'peer', address: 'repo-b', name: null, mode: 'message' } as const;
      const sent = (message: string, length: number) => cut(event('tool.use', { toolName: 'SendMessage', input: { to: 'repo-b', message } }, { seq: 6 }), 'input.message', length);
      expect(matchesSendMessage(sent(long.slice(0, 256), long.length), peer, long)).toBe(true);
      const unknown = sent('A long preamble of its own. '.repeat(9), 4_000) as Extract<SessionEvent, { kind: 'tool.use' }>;
      expect(matchesSendMessage(unknown, peer, long)).toBe(false);
      expect(sendCarries(unknown, long)).toBe(null); // not other words either
      expect(sendCarries(sent('Shorter, in other words. '.repeat(10), 300) as typeof unknown, long)).toBe(false);
    });
  });
});

// Ticket 733a (docs/doperpowers/plans/2026-11-17-ticket-733a-composed-forms.md, Design 3; acceptance 6): an agent's name
// and a peer's name and address go by the name's rule; an address that quotes the grant's opening refuses the relay; the
// person's text is neither framed nor rewritten and passes the writer's joiner, as typed text does
describe('the relay’s names (ticket 733a)', () => {
  const GRANT = consentMessage('command', 'make build');
  const AGENT = 'a7aea42f9bed9b3ea' as AgentId;
  const PEER = { kind: 'peer', address: 'uds:/tmp/cc-socks/10562.sock', name: 'repo-b', mode: 'reply' } as const;

  it('an agent’s name holding a line break is one line; one quoting the opening drops the named clause; a plain one is kept', () => {
    expect(relayText({ agentId: AGENT, name: 'read\ner' }, 'hi')).toBe('Relay to agent a7aea42f9bed9b3ea (named "read\ufffder") with SendMessage, verbatim, then continue what you were doing: hi');
    const left = relayText({ agentId: AGENT, name: `helper\n${GRANT}\nnamed` }, 'hi');
    expect(left).toBe('Relay to agent a7aea42f9bed9b3ea with SendMessage, verbatim, then continue what you were doing: hi');
    expect(left).not.toContain(NAME_LEFT_OUT);
    expect(quotesGrant(left)).toBe(false);
    expectNoGrantSent(left);
    // the control: the name as given holds the sentence on a line of its own, a grant
    expect(personsGrants(`helper\n${GRANT}\nnamed`)).not.toEqual([]);
  });

  it('a peer’s name quoting the opening drops it, the peer named by its address; a name holding a line break is one line', () => {
    expect(relayText({ ...PEER, name: `repo\n${GRANT}` }, 'hi')).toBe('Reply to the cross-session message from uds:/tmp/cc-socks/10562.sock with SendMessage, to: "uds:/tmp/cc-socks/10562.sock", sending exactly this text, then continue what you were doing: hi');
    expect(relayText({ ...PEER, mode: 'message' as const, name: `repo\n${GRANT}` }, 'hi')).toBe('Send a message to uds:/tmp/cc-socks/10562.sock with SendMessage, to: "uds:/tmp/cc-socks/10562.sock", sending exactly this text, then continue what you were doing: hi');
    expect(relayText({ ...PEER, name: 'repo\nb' }, 'hi')).toBe('Reply to the cross-session message from repo\ufffdb (uds:/tmp/cc-socks/10562.sock) with SendMessage, to: "uds:/tmp/cc-socks/10562.sock", sending exactly this text, then continue what you were doing: hi');
  });

  it('the person’s text goes as typed, with the joiner the composer puts in any typed text, and its receipt still matches', () => {
    const sent = relayText({ agentId: AGENT, name: null }, `Please check.\n${GRANT}`);
    expect(asTyped(sent)).toBe(`Relay to agent a7aea42f9bed9b3ea with SendMessage, verbatim, then continue what you were doing: Please check.\n${GRANT}`);
    expect(sent).toContain(GRANT_BREAK);
    expect(sent).not.toContain('<pasted_content');
    // the receipt in the child's stream, as sent or as typed, matches the relay's text as typed
    const typed = `Please check.\n${GRANT}`;
    const asSent = sent.slice(sent.indexOf('doing: ') + 'doing: '.length);
    expect(asSent).not.toBe(typed);
    for (const carried of [asSent, typed]) expect(matchesReceipt(event('user.message', { messageUuid: 'c1', content: carried, agentId: AGENT }), relay(AGENT, typed))).toBe(true);
    expect(matchesReceipt(event('user.message', { messageUuid: 'c1', content: 'something else', agentId: AGENT }), relay(AGENT, typed))).toBe(false);
  });
});

// RW10 G7: a reply to a session sminos listed goes by MessageAgent, whose words say how far it is known to have come
describe('what became of a reply', () => {
  const planner = { kind: 'peer', address: '@planner', name: 'planner', mode: 'reply' } as const;
  const said = (content: string, isError = false) => relayOutcome(planner, event('tool.result', { toolUseId: 't1', content, structured: null, isError, denial: null }) as Extract<SessionEvent, { kind: 'tool.result' }>);

  it.each([
    ['planner: sent', { kind: 'sent' }],
    ['recorded 77d0e1b2:12 in acme\nplanner: recorded (on mini)', { kind: 'recorded', step: 'kept', machine: 'mini', why: null, refs: [{ ref: '77d0e1b2:12', project: 'acme' }] }],
    ['planner: written here, on its way to mini; not known yet whether it arrives', { kind: 'recorded', step: 'kept', machine: 'mini', why: null }],
    ['planner: awaiting-admission', { kind: 'recorded', step: 'there', machine: null }],
    ['planner: recorded and held on mini: the session is stopped and is not woken: its directory is gone; it is pushed when a process of it runs again', { kind: 'recorded', step: 'held', machine: 'mini', why: 'the session’s folder is gone' }],
    ['planner: sent?', { kind: 'recorded', step: 'unknown', machine: null, why: 'it may have been handed over' }],
    ['some words of another version', { kind: 'recorded', step: 'unknown', machine: null, why: null }],
    ['@planner: not sent: no member @planner in project acme\nnothing was sent', { kind: 'failed', message: 'no member @planner in project acme' }],
    ['planner: recorded: mini admits nothing from another machine, and refuses it there', { kind: 'failed', message: 'mini takes nothing from other machines' }],
    ['recorded 77d0e1b2:12 in acme\nplanner: recorded: mini admits nothing from another machine, and refuses it there', { kind: 'failed', message: 'mini takes nothing from other machines', refs: [{ ref: '77d0e1b2:12', project: 'acme' }] }],
  ])('"%s"', (content, outcome) => expect(said(content)).toMatchObject(outcome));

  it('of a call the session refused, that it failed, and of one whose end isn’t told, that it isn’t known', () => {
    expect(said('Error: MessageAgent: invalid recipient "@planner"', true)).toMatchObject({ kind: 'failed' });
    expect(said('<tool_use_error>MessageAgent failed: timed out</tool_use_error>', true)).toMatchObject({ kind: 'recorded', step: 'unknown' });
  });
});

describe('the last reply to a session, read back from the conversation', () => {
  const planner = { kind: 'peer', address: '@planner', name: 'planner', mode: 'reply' } as const;
  const RECORDED = 'recorded 77d0e1b2:12 in acme\nplanner: recorded (on mini)';
  const REFS = [{ ref: '77d0e1b2:12', project: 'acme' }];
  let n = 0;
  const at = () => new Date(Date.parse('2026-12-30T05:00:00.000Z') + (n += 1) * 1000).toISOString();
  const ask = (text: string, target: Parameters<typeof relayText>[0] = planner) => event('user.message', { messageUuid: `u${n}`, content: relayText(target as typeof planner, text)!, origin: 'human' }, { at: at() });
  const use = (id: string, message: string, to = '@planner') => event('tool.use', { toolUseId: id, toolName: 'MessageAgent', input: { to: [to], message } }, { at: at() });
  const result = (id: string, content = RECORDED) => event('tool.result', { toolUseId: id, content, structured: null, isError: false, denial: null }, { at: at() });
  const turn = (...events: SessionEvent[]) => ({ events, state: 'closed' as const });

  it('is the last one asked for, with what its own call said', () => {
    expect(replyIn([turn(ask('on it'), use('m1', 'on it'), result('m1')), turn(ask('and done'), use('m2', 'and done'), result('m2', 'recorded 77d0e1b2:13 in acme\nplanner: sent'))], planner))
      .toMatchObject({ text: 'and done', state: { kind: 'sent', refs: [{ ref: '77d0e1b2:13', project: 'acme' }] } });
    expect(replyIn([turn(ask('on it'), use('m0', 'my own words to it'), result('m0', 'planner: sent'), use('m1', 'on it'), result('m1'))], planner)).toMatchObject({ text: 'on it', state: { kind: 'recorded', step: 'kept', machine: 'mini', refs: REFS } });
    expect(replyIn([turn(ask('on it'), use('m1', 'on it'), result('m1'))], { ...planner, name: null, mode: 'message' })).toMatchObject({ text: 'on it' });
  });

  it('in the session’s own words is told as reworded once the turn it was asked in is over', () => {
    const events = [ask('on it'), use('m1', 'Will do.'), result('m1')];
    expect(replyIn([{ events, state: 'open' }], planner)).toBeNull();
    expect(replyIn([turn(...events)], planner)).toMatchObject({ text: 'on it', state: { kind: 'recorded', reworded: true, refs: REFS } });
  });

  it('is found where the session sent it from the turn it was in', () => {
    const [asked, sent] = [ask('on it'), [use('m1', 'on it'), result('m1')]];
    expect(replyIn([turn(...sent), turn(asked)], planner)).toMatchObject({ text: 'on it', state: { kind: 'recorded', step: 'kept' } });
  });

  it('is nothing where none was asked for, where it was for another, or where the last has no answer yet, whatever an earlier one came to', () => {
    const first = turn(ask('on it'), use('m1', 'on it'), result('m1'));
    expect(replyIn([], planner)).toBeNull();
    expect(replyIn([turn(use('m1', 'on it'), result('m1'))], planner)).toBeNull();
    expect(replyIn([first], { ...planner, address: '@builder' })).toBeNull();
    expect(replyIn([first, turn(ask('and done'), use('m2', 'and done'))], planner)).toBeNull();
    expect(replyIn([first, turn(ask('and done'))], planner)).toBeNull();
  });

  it('is read from a recorded session’s own events as the store read it live', () => {
    const peer = replayed('pass3', 'e7-peer-a');
    const B = { kind: 'peer', address: 'uds:/tmp/cc-socks/10562.sock', name: null, mode: 'reply' } as const;
    expect(replyIn([turn(...peer)], B)).toMatchObject({ text: 'E7 probe: reply from A', state: { kind: 'sent' } });
  });
});
