import { describe, expect, it, vi } from 'vitest';
import type { AttentionItem } from '@shared/graph/attention';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, RequestId } from '@shared/graph/ids';
import { item } from '../../../test/support/builders';
import { ev } from '../../../test/support/events';
import { fakeSpineView } from '../../../test/support/fake-spine-view';
import { expectNoGrantSent, TYPED_CONSENT } from '../../../test/support/grant-readers';
import type { MachineRef } from '@shared/machine/ref';
import type { IntentBook } from '../intents/book';
import { notificationActions } from './actions';

const request = item('session', 'permission', '2026-10-23T00:00:00Z');
const SESSION = request.appSessionId as AppSessionId;
const LOCAL = 'LocalMachineRef0000000' as MachineRef;
/** RW6: the book as a reply uses it: the message sent as asked, through `dispatch`, and what it was ended with instead. */
const intentsOver = (dispatch: (owner: never, name: never, input: never) => unknown) => {
  const ended: (string | null)[] = [];
  const begun: { to: string; text: string | null }[] = [];
  const begin: IntentBook['begin'] = ({ id, to, text }) => (begun.push({ to, text }), { id, joined: false, press: 1 });
  return { ended, begun, begin, send: (_id: string, _press: number, name: string, input: unknown) => dispatch('engine-host' as never, name as never, input as never) as never, end: (_id: string, _press: number, { why }: { why?: string }) => void ended.push(why ?? null) };
};
// P5 O3-C (reader R2): the actions acquire and read pending attention through the spine's view
describe('notification actions use the session command paths', () => {
  it('acquires before sending a reply through the normal queue, never steer', async () => {
    const dispatch = vi.fn().mockResolvedValue({ ok: true, value: { disposition: 'queued' } });
    const view = fakeSpineView({ attention: [[SESSION, [request]]] });
    const intents = intentsOver(dispatch);
    const actions = notificationActions({ local: LOCAL, dispatch, view, intents });
    await actions.reply(SESSION, 'Next task');
    expect(intents.begun).toEqual([{ to: `${LOCAL}/${SESSION}`, text: 'Next task' }]); // the address the session's window reads its lines by
    expect(view.acquired).toEqual([[SESSION, 'send']]);
    expect(dispatch).toHaveBeenCalledExactlyOnceWith('engine-host', 'session.send', { appSessionId: SESSION, content: 'Next task' });
  });
  it('the one-writer rule: a reply holding the consent sentence goes out reading no grant', async () => {
    const dispatch = vi.fn().mockResolvedValue({ ok: true, value: { disposition: 'queued' } });
    await notificationActions({ local: LOCAL, dispatch, view: fakeSpineView({ attention: [[SESSION, [request]]] }), intents: intentsOver(dispatch) }).reply(SESSION, `Go on.\n${TYPED_CONSENT}`);
    expectNoGrantSent(dispatch.mock.calls[0]![2].content);
  });
  it('sends nothing when the session cannot be made ready', async () => {
    const dispatch = vi.fn();
    const view = fakeSpineView();
    view.acquireWith(async () => ({ status: 'blocked' }) as never);
    const intents = intentsOver(dispatch);
    await expect(notificationActions({ local: LOCAL, dispatch, view, intents }).reply(SESSION, 'Next task')).rejects.toThrow('Open the session before sending this reply.');
    expect(dispatch).not.toHaveBeenCalled();
    expect(intents.ended).toEqual(['Not sent: the session has to be opened first']); // the words stand in the session
  });
});

// UX wave U1a §H (M6, A14): a notification offers what the one rule admits for the request it reads, and each action reads
// the request again at the press, applies the rule to what it reads, and refuses an item that no longer waits.
describe('a permission’s notification actions', () => {
  const permission = (toolName: string, input: Record<string, unknown>, over: Record<string, unknown> = {}) =>
    ev('permission.requested', { requestId: request.request.requestId, toolName, input, ...over });
  const read = permission('Read', { file_path: '/w/notes.txt' });
  const short = permission('Bash', { command: 'make build' });
  const long = permission('Bash', { command: `echo ${'x'.repeat(200)}` });
  // the engine host's answers: the request as it now stands, and the answer's outcome
  const host = (event: SessionEvent | null, outcome = 'delivered') =>
    vi.fn<(owner: string, name: string, input?: unknown) => Promise<unknown>>(async (_owner, name) =>
      name === 'session.pendingRequest' ? { ok: true, value: { event } } : name === 'session.answer' ? { ok: true, value: { outcome } } : { ok: false, error: { code: 'internal', message: `unexpected ${name}` } });
  const setup = (event: SessionEvent | null, items: AttentionItem[] = [request], outcome?: string) => {
    const dispatch = host(event, outcome);
    const view = fakeSpineView({ attention: [[SESSION, items]] });
    return { dispatch, view, actions: notificationActions({ local: LOCAL, dispatch: dispatch as never, view, intents: intentsOver(dispatch as never) }) };
  };
  const answered = (dispatch: ReturnType<typeof host>) => dispatch.mock.calls.filter(([, name]) => name === 'session.answer').map(([, , input]) => input);
  const NOTHING = { allowOnce: false, deny: false, body: null };

  it('offers nothing on a question, on a request no longer read, or on an item that no longer waits, reading nothing for the last', async () => {
    const question = item('session', 'question', '2026-10-23T00:00:00Z');
    expect(await setup(read, [question]).actions.offer(question)).toEqual(NOTHING);
    expect(await setup(null).actions.offer(request)).toEqual(NOTHING);
    const gone = setup(read, [{ ...request, state: 'delivered' }]);
    expect(await gone.actions.offer(request)).toEqual(NOTHING);
    expect(gone.dispatch).not.toHaveBeenCalled();
  });

  it('Allow once sends the once-only answer once', async () => {
    const { dispatch, actions } = setup(short);
    await expect(actions.allow(request)).rejects.toThrow('Open the session'); // RW6: no banner of this run said what it was offered on
    await actions.offer(request);
    await actions.allow(request);
    expect(answered(dispatch)).toEqual([{ appSessionId: SESSION, requestId: request.request.requestId, answer: { kind: 'permission', decision: 'allow', scope: 'once' }, presentedEventId: short.id }]);
  });

  // RW6: the request the banner showed was replaced under its id before the press; the engine host refuses this answer
  it('answers the request it was offered on, not the one that has taken its id since', async () => {
    const { dispatch, actions } = setup(short);
    await actions.offer(request);
    dispatch.mockImplementation(host({ ...short, id: 'ev-later' as SessionEvent['id'] }).getMockImplementation()!);
    await actions.allow(request);
    expect(answered(dispatch)).toMatchObject([{ presentedEventId: short.id }]);
  });

  it('refuses a request answered between the banner and the press, and answers nothing', async () => {
    const { dispatch, view, actions } = setup(read);
    expect(await actions.offer(request)).toEqual({ allowOnce: true, deny: true, body: null });
    view.setAttention(SESSION, [{ ...request, state: 'delivered' }]); // answered in the pane meanwhile
    await expect(actions.allow(request)).rejects.toThrow('Open the session');
    view.setAttention(SESSION, []); // and gone
    await expect(actions.allow(request)).rejects.toThrow('Open the session');
    expect(answered(dispatch)).toEqual([]);
  });

  it('answers nothing when another request has taken its place under the same session', async () => {
    const { dispatch, view, actions } = setup(read);
    await actions.offer(request);
    view.setAttention(SESSION, [item('session', 'permission', '2026-10-23T00:01:00Z')]); // another item, the first one gone
    await expect(actions.allow(request)).rejects.toThrow('Open the session');
    view.setAttention(SESSION, [{ ...request, request: { ...request.request, requestId: 'req-other' as RequestId } }]); // the same item naming another request
    await expect(actions.allow(request)).rejects.toThrow('Open the session');
    expect(answered(dispatch)).toEqual([]);
  });

  it('Allow once applies the rule to the request read at the press; Deny sends the plain deny', async () => {
    const { dispatch, actions } = setup(long);
    await actions.offer(request);
    await expect(actions.allow(request)).rejects.toThrow('Open the session');
    expect(answered(dispatch)).toEqual([]);
    await actions.deny(request);
    expect(answered(dispatch)).toEqual([{ appSessionId: SESSION, requestId: request.request.requestId, answer: { kind: 'permission', decision: 'deny' }, presentedEventId: long.id }]);
  });

  it('says so when the answer was not delivered', async () => {
    const { actions } = setup(read, [request], 'not_pending');
    await actions.offer(request);
    await expect(actions.deny(request)).rejects.toThrow('not delivered');
    await expect(actions.allow(request)).rejects.toThrow('not delivered');
  });
});
