// MessageAgent's call and result read back. The texts are invented, in the shapes the sminos plugin prints.
import { describe, expect, it } from 'vitest';
import { parseAddress, parseMessageAgent } from './index';

const UUID = '4f2a91c0-1111-4222-8333-444455556666';
const AGENT = 'b51c09aa17d2e4f60';
const [PLANNER, BUILDER, TESTER] = ['4f2a91c0', '77d0e1b2', '9c01d2e3'].map((id) => `#${id}`); // written apart: after a `#`, an id reads as a colour to the tokens guard
const read = (to: unknown, text: string, isError = false) => parseMessageAgent({ to, message: 'Ship it.' }, { text, isError })!.to;
const brief = (to: unknown, text: string, isError = false) => read(to, text, isError).map(({ delivery, why }) => [delivery, why]);

describe('parseAddress', () => {
  it.each([
    ['@acme/"release notes"', { kind: 'session', project: 'acme', name: 'release notes' }],
    [`@planner#${'4f2a'}`, { kind: 'session', name: 'planner', id: '4f2a' }],
    ['@4f2a91c0', { kind: 'session', id: '4f2a91c0' }],
    [`@acme/${UUID}.${AGENT}`, { kind: 'agent', project: 'acme', id: UUID, agent: AGENT }],
    ['@platform/all', { kind: 'broadcast', project: 'platform', name: 'all' }],
    ['@here', { kind: 'broadcast', name: 'here' }],
    ['@acme/here', { kind: 'session', project: 'acme', name: 'here' }],
    [AGENT, { kind: 'agent', agent: AGENT }],
  ])('takes %s apart', (written, parts) => {
    expect(parseAddress(written)).toEqual({ written, project: null, name: null, id: null, agent: null, ...parts });
  });
});

describe('parseMessageAgent', () => {
  it('reads a list of recipients written as a JSON string, each once, and says nothing before the result', () => {
    const call = parseMessageAgent({ to: '["@planner", "@builder", "@planner"]', message: 'Ship it.' }, null)!;
    expect(call.message).toBe('Ship it.');
    expect(call.to.map((one) => [one.address.written, one.delivery, one.why])).toEqual([['@planner', 'unknown', null], ['@builder', 'unknown', null]]);
  });

  it('matches each recipient to its own line, whatever the order, and names one addressed by id', () => {
    const to = read(['@acme/planner', '@4f2a91c0', AGENT, `@acme/${UUID}.${AGENT}9`], [
      `{"success":true,"message":"Message queued for delivery to ${AGENT} at its next tool round.","pin":{"id":"${AGENT}"}}`,
      'recorded 77d0e1b2:12 in acme', 'copy 77d0e1b2:13 in platform',
      `@acme/${UUID}.${AGENT}9 → builder.${AGENT}9: delivered into subagent ${AGENT}9`,
      '@4f2a91c0 → builder: sent (woken)', 'planner: recorded (on studio)',
      `note: @planner is now @lead${PLANNER}`,
    ].join('\n'));
    expect(to.map(({ name, delivery, machine }) => [name, delivery, machine])).toEqual([[null, 'kept', 'studio'], ['builder', 'sent', null], [null, 'sent', null], [null, 'sent', null]]);
  });

  it('keeps the refs of what it recorded, one for each log, and not those of the copies', () => {
    const refs = (text: string, isError = false) => parseMessageAgent({ to: ['@planner', '@platform/builder'], message: 'Ship it.' }, { text, isError })!.refs;
    expect(refs('recorded 77d0e1b2:12 in acme\nrecorded 77d0e1b2:4 in release notes\ncopy 77d0e1b2:13 in home\nplanner: sent\nbuilder: recorded (on mini)')).toEqual([
      { ref: '77d0e1b2:12', project: 'acme' }, { ref: '77d0e1b2:4', project: 'release notes' },
    ]);
    expect(refs('nothing was sent', true)).toEqual([]);
    expect(parseMessageAgent({ to: '@planner', message: 'Ship it.' }, null)!.refs).toEqual([]);
  });

  // What was only written on this machine is never told as sent
  it.each([
    ['recorded (on mini)', 'kept', null, 'mini'],
    ['written here, on its way to mini; not known yet whether it arrives', 'kept', null, 'mini'],
    ['recorded (on mini): the session is stopped, and its machine wakes it with this', 'kept', 'the session is stopped, and its machine wakes it with this', 'mini'],
    ['recorded; the endpoint decides its delivery', 'kept', 'the endpoint decides its delivery', null],
    ['awaiting-admission', 'waiting', 'given to its session or about to be; not seen in its conversation yet', null],
    ['recorded: its process is starting, and the daemon delivers it', 'waiting', 'its process is starting, and the daemon delivers it', null],
    ['recorded and held on mini: the session is stopped and is not woken: its directory is gone; it is pushed when a process of it runs again before it ends (three days stopped, or a retire), else it stays in the log', 'held', 'the session’s folder is gone', 'mini'],
    ['recorded and held (held:lane) on mini: MAWS stopped the session to save memory; it gets this once MAWS runs it again', 'held', 'MAWS stopped the session to save memory; it gets this once MAWS runs it again', 'mini'],
    ['recorded and held on mini: the session is stopped, and a session its human opened is not woken', 'held', 'the session is stopped, and a session its human opened is not woken', 'mini'],
    ['recorded: mini admits nothing from another machine, and refuses it there', 'failed', 'mini takes nothing from other machines', 'mini'],
    ['written there, or so it seems', 'unknown', 'written there, or so it seems', null],
  ])('reads "%s" as %s', (said, delivery, why, machine) => {
    const [one] = read('@planner', `recorded 77d0e1b2:12 in acme\nplanner: ${said}\nnote: \`sminos fate acme/77d0e1b2:12\` says what became of it; you are told if mini says it did not arrive`);
    expect(one).toMatchObject({ delivery, why, machine });
  });

  it.each([
    ['sent', 'sent', null],
    ['woken', 'sent', null], ['sent (woken)', 'sent', null],
    ['recorded and held (held:lane): MAWS stopped the session to save memory; it gets this once MAWS runs it again', 'held', 'MAWS stopped the session to save memory; it gets this once MAWS runs it again'],
    ['pending', 'held', 'pending'],
    ['recorded: studio admits nothing from another machine, and refuses it there', 'failed', 'studio takes nothing from other machines'],
    ['failed: the bridge refused it', 'failed', 'the bridge refused it'],
    ['sent? (woken)', 'unknown', 'it may have been handed over'],
    ['recorded', 'unknown', 'recorded, not pushed to it'],
    ['folded twice and posted', 'unknown', 'folded twice and posted'],
  ])('reads "%s" as %s', (said, delivery, why) => {
    expect(brief('@planner', `recorded 77d0e1b2:12 in acme\nplanner: ${said}`)).toEqual([[delivery, why]]);
  });

  it('says which failed beside those that did not', () => {
    expect(brief(['@planner', '@ghost', AGENT, 'nobody'], [
      '{"success":true,"message":"Resuming agent b51c09a","resumedAgentId":"b51c09aa17d2e4f60"}',
      'planner: sent', '@ghost: not sent: no member @ghost in project acme',
      'failed: nobody: No agent named nobody is running.',
    ].join('\n'))).toEqual([['sent', null], ['failed', 'no member @ghost in project acme'], ['sent', null], ['failed', 'No agent named nobody is running.']]);
    // sminos's run without an answer, beside a local delivery
    expect(brief(['@planner', AGENT], '{"success":true,"message":"Message queued"}\nfailed or uncertain: sminos: timed out after 60000ms')).toEqual([['unknown', 'timed out after 60000ms'], ['sent', null]]);
    expect(brief(AGENT, `{"success":false,"message":"Agent \\"${AGENT}\\" was not resumed: the session was stopped."}`)).toEqual([['failed', `Agent "${AGENT}" was not resumed: the session was stopped.`]]);
  });

  it('reads a refused call as failed for all, and one whose end is not told as unknown', () => {
    expect(brief(['@planner', '@builder'], 'Error: MessageAgent: invalid recipient "@planner"; expected @alias', true)).toEqual([
      ['failed', 'invalid recipient "@planner"; expected @alias'], ['failed', 'invalid recipient "@planner"; expected @alias'],
    ]);
    expect(brief('@ghost', '@ghost: not sent: no member @ghost\nnothing was sent', true)).toEqual([['failed', 'no member @ghost']]);
    expect(brief('@planner', '<tool_use_error>MessageAgent failed: timed out</tool_use_error>', true)).toEqual([['unknown', 'MessageAgent failed: timed out']]);
    expect(brief('@all', 'Outcome uncertain: timed out. The broadcast may already have been delivered.')[0]![0]).toBe('unknown');
  });

  it('reads older wording: bare aliases for ids, and a missing recipient on a line of its own', () => {
    expect(read('@4f2a91c0', 'recorded 77d0e1b2:12 in acme\nplanner: sent')[0]).toMatchObject({ name: 'planner', delivery: 'sent' });
    expect(brief(['@ghost', '@planner'], 'planner: sent\nsminos: no member @ghost in project acme, nor a session of that id')).toEqual([['failed', 'no member @ghost in project acme, nor a session of that id'], ['sent', null]]);
    expect(brief(['@planner', '@builder'], 'nothing was sent\nsminos: no project is known here')).toEqual([['failed', 'no project is known here'], ['failed', 'no project is known here']]);
  });

  it('claims nothing where a line could be either of two recipients', () => {
    const text = (second: string) => `planner: sent\nplanner: ${second}`;
    expect(brief(['@acme/planner', '@platform/planner'], text('sent'))).toEqual([['sent', null], ['sent', null]]);
    expect(read(['@acme/planner', '@platform/planner'], 'planner: recorded (on mini)\nplanner: recorded (on studio)')).toMatchObject([{ delivery: 'kept', machine: null }, { delivery: 'kept', machine: null }]);
    expect(brief(['@acme/planner', '@platform/planner'], text('pending'))).toEqual([['unknown', null], ['unknown', null]]);
    expect(brief(['@4f2a91c0', '@77d0e1b2'], 'planner: sent\nbuilder: pending')).toEqual([['unknown', null], ['unknown', null]]);
    expect(brief(['@planner', '@builder'], 'recorded 77d0e1b2:12 in acme\nplanner: sent\nbuil')).toEqual([['sent', null], ['unknown', null]]);
    expect(brief('@planner', 'Delivered with thanks.')).toEqual([['unknown', null]]);
  });

  it('sums a broadcast up by its worst delivery', () => {
    const head = '@all in acme: 3 sessions in acme\nrecorded 77d0e1b2:12 in acme\n';
    expect(brief('@acme/all', `${head}planner${PLANNER}: sent\nbuilder${BUILDER}: sent`)).toEqual([['sent', null]]);
    expect(brief('@acme/all', `${head}planner${PLANNER}: sent\nbuilder${BUILDER}: sent?\ntester${TESTER}: sent`)).toEqual([['unknown', '2 handed over, 1 not known']]);
    expect(read('@acme/all', `${head}planner${PLANNER}: sent\nbuilder${BUILDER}: recorded (on mini)\ntester${TESTER}: recorded (on studio)`)[0]).toMatchObject({ delivery: 'kept', why: '1 handed over, 2 only written here', machine: null });
    expect(read('@acme/all', `${head}builder${BUILDER}: recorded (on mini)\ntester${TESTER}: recorded (on studio)`)[0]).toMatchObject({ delivery: 'kept', why: null, machine: null });
  });
});
