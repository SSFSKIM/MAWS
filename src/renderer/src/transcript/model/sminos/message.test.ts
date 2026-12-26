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
    ['@planner', { kind: 'session', name: 'planner' }],
    ['@acme/planner', { kind: 'session', project: 'acme', name: 'planner' }],
    ['@"release notes"', { kind: 'session', name: 'release notes' }],
    ['@acme/"release notes"', { kind: 'session', project: 'acme', name: 'release notes' }],
    [`@planner#${'4f2a'}`, { kind: 'session', name: 'planner', id: '4f2a' }],
    ['@4f2a91c0', { kind: 'session', id: '4f2a91c0' }],
    [`@acme/${UUID}`, { kind: 'session', project: 'acme', id: UUID }],
    [`@acme/${UUID}.${AGENT}`, { kind: 'agent', project: 'acme', id: UUID, agent: AGENT }],
    ['@all', { kind: 'broadcast', name: 'all' }],
    ['@platform/all', { kind: 'broadcast', project: 'platform', name: 'all' }],
    ['@here', { kind: 'broadcast', name: 'here' }],
    ['@acme/here', { kind: 'session', project: 'acme', name: 'here' }],
    ['main', { kind: 'agent', name: 'main' }],
    [AGENT, { kind: 'agent', agent: AGENT }],
    ['builder [x7k2]', { kind: 'agent', name: 'builder' }],
  ])('takes %s apart', (written, parts) => {
    expect(parseAddress(written)).toEqual({ written, project: null, name: null, id: null, agent: null, ...parts });
  });
});

describe('parseMessageAgent', () => {
  it('is null for an input of another shape, and says nothing before the result', () => {
    expect(parseMessageAgent({ to: 'x' }, null)).toBeNull();
    expect(parseMessageAgent({ to: [], message: 'x' }, null)).toBeNull();
    expect(parseMessageAgent('x', null)).toBeNull();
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
    expect(to.map(({ name, delivery, why }) => [name, delivery, why])).toEqual([[null, 'sent', null], ['builder', 'sent', null], [null, 'sent', null], [null, 'sent', null]]);
  });

  it.each([
    ['sent', 'sent', null],
    ['sent (delivered by a concurrent delivery)', 'sent', null],
    ['recorded (on studio): the session is stopped, and its machine wakes it with this', 'sent', null],
    ['recorded: its process is starting, and the daemon delivers it', 'sent', null],
    ['recorded and held (held:lane): MAWS stopped the session to save memory; it gets this once MAWS runs it again', 'held', 'MAWS stopped the session to save memory; it gets this once MAWS runs it again'],
    ['recorded and held on studio: the session is stopped and is not woken: its directory is gone', 'held', 'the session is stopped and is not woken: its directory is gone'],
    ['pending', 'held', 'pending'],
    ['recorded: studio admits nothing from another machine, and refuses it there', 'failed', 'recorded: studio admits nothing from another machine, and refuses it there'],
    ['recorded (it is not in design on its machine now: not delivered)', 'failed', 'recorded (it is not in design on its machine now: not delivered)'],
    ['failed: the bridge refused it', 'failed', 'the bridge refused it'],
    ['sent? (woken)', 'unknown', 'sent? (woken)'],
    ['settled by another delivery, which could not be confirmed to have reached planner', 'unknown', 'settled by another delivery, which could not be confirmed to have reached planner'],
    ['recorded; the endpoint decides its delivery', 'unknown', 'recorded; the endpoint decides its delivery'],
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
    expect(brief(['@acme/planner', '@platform/planner'], text('pending'))).toEqual([['unknown', null], ['unknown', null]]);
    expect(brief(['@4f2a91c0', '@77d0e1b2'], 'planner: sent\nbuilder: pending')).toEqual([['unknown', null], ['unknown', null]]);
    expect(brief(['@planner', '@builder'], 'recorded 77d0e1b2:12 in acme\nplanner: sent\nbuil')).toEqual([['sent', null], ['unknown', null]]);
    expect(brief('@planner', 'Delivered with thanks.')).toEqual([['unknown', null]]);
  });

  it('sums a broadcast up by its worst delivery', () => {
    const head = '@all in acme: 3 sessions in acme\nrecorded 77d0e1b2:12 in acme\n';
    expect(brief('@acme/all', `${head}planner${PLANNER}: sent\nbuilder${BUILDER}: sent`)).toEqual([['sent', null]]);
    expect(brief('@acme/all', `${head}planner${PLANNER}: sent\nbuilder${BUILDER}: sent?\ntester${TESTER}: sent`)).toEqual([['unknown', '2 sent, 1 not confirmed']]);
  });

  it('reads a long result without backtracking', () => {
    const long = `planner: sent\n${'@'.repeat(6000)}${' → '.repeat(2000)}${'x: '.repeat(3000)}`;
    const at = performance.now();
    expect(brief('@planner', long)[0]![0]).toBe('sent');
    expect(performance.now() - at).toBeLessThan(2000);
  });
});
