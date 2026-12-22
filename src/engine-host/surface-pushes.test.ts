// The mod client repair's U2 (docs/doperpowers/specs/2026-12-22-mod-client-repair-design.md): what MAWS says it draws and
// answers, and what a mod then tells it: placed rows, notifications, the requests for the selection and for a view, and
// a `Client`'s code and traffic. Each push leaves as a wire event of its own, and is held for a window that comes later.
import { describe, expect, it } from 'vitest';
import { surfaceOffer, SURFACE_SUPPORT, type SurfaceSupport } from '@shared/engine/surface';
import type { AppSessionId, RequestId } from '@shared/graph/ids';
import type { CommandName, EventName } from '@shared/ipc/schema';
import { validateCommandInput, validateCommandOutput, validateEventPayload } from '@shared/ipc/validate';
import { handshakeResponder, INIT_RESPONSE, scriptedSession } from './conformance/session-harness';
import { registerEngineIpc } from './ipc';
import { ControlError, type ControlClient } from './rpc';
import { SessionStream } from './session-stream';
import { SessionSurface, type SurfacePush } from './surface';

const responder = (more: Record<string, unknown> = {}) =>
  handshakeResponder({
    initialize: () => ({ response: { ...INIT_RESPONSE, capabilities: ['ui_surface_v1'] } }),
    ui_attach: () => ({ response: { surfaces: ['desktop'] } }),
    ui_panes: () => ({ response: { panes: [] } }),
    ...Object.fromEntries(Object.entries(more).map(([subtype, response]) => [subtype, () => ({ response })])),
  });
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
const EVERYTHING: SurfaceSupport = {
  draws: { Placed: true, Theme: true, Shader: true, Audio: true, ClientFocus: true, PartCell: true },
  answers: { ui_copy: true, ui_prompt_read: true, ui_prompt_fill: true, ui_prompt_suggest: true, ui_read_selection: true, ui_view: true },
  notifications: true,
};

// A ready session with its pushes as the wire carries them, each checked against its schema
async function attached(more: Record<string, unknown> = {}) {
  const { session, transport, events, journal } = scriptedSession({ responder: responder(more) });
  const wire: { name: EventName; payload: Record<string, unknown> }[] = [];
  const stream = new SessionStream({
    appSessionId: 'app-s' as AppSessionId, launchId: 'L', sessionId: null, journalPath: '/tmp/unused.jsonl', batchMs: 0,
    emit: ((name: EventName, payload: Record<string, unknown>) => {
      const read = validateEventPayload(name, payload as never);
      if (!read.ok) throw new Error(`${name}: ${JSON.stringify(read)}`);
      wire.push({ name, payload });
      return true;
    }) as never,
  });
  session.on('events', (batch) => stream.events(batch));
  session.on('surface', (push) => stream.surface(push));
  await session.start();
  const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
  registerEngineIpc((name, handler) => void handlers.set(name, handler as (input: unknown) => Promise<unknown>), () => true, {
    userData: '/tmp/maws-u2-unused', replayEnabled: false, table: { get: () => session, list: () => [session], onBudget: () => {}, onDropped: () => {} } as never,
  });
  const call = async (name: CommandName, input: Record<string, unknown> = {}) => {
    const asked = { appSessionId: 'app-s', ...input };
    expect(validateCommandInput(name, asked as never)).toMatchObject({ ok: true });
    const answer = await handlers.get(name)!(asked);
    expect(validateCommandOutput(name, answer as never)).toMatchObject({ ok: true });
    return answer;
  };
  const push = async (subtype: string, fields: Record<string, unknown>) => {
    transport.push({ type: 'system', subtype, session_id: 's', uuid: `u-${subtype}`, ...fields });
    await settle();
  };
  const surfaceEvents = () => wire.filter(({ name }) => name.startsWith('session.ui.')).map(({ name, payload }) => ({ name, ...payload }));
  return { session, transport, events, journal, call, push, surfaceEvents, wire };
}

describe('what MAWS says it draws and answers', () => {
  it('offers exactly what the table turned on', () => {
    expect(surfaceOffer(EVERYTHING)).toEqual({
      draws: ['Placed', 'Theme', 'Shader', 'Audio', 'ClientFocus', 'PartCell'], answers: ['ui_copy', 'ui_prompt_read', 'ui_prompt_fill', 'ui_prompt_suggest', 'ui_read_selection', 'ui_view'],
    });
    const one = { ...SURFACE_SUPPORT, draws: { ...SURFACE_SUPPORT.draws, Theme: true, Placed: false } };
    expect(surfaceOffer(one).draws).toContain('Theme');
    expect(surfaceOffer(one).draws).not.toContain('Placed');
  });

  // An engine that does not know a name under `answers` refuses the whole attach
  async function attach(support: SurfaceSupport, refusal: ControlError) {
    const offers: Record<string, unknown>[] = [];
    const client = {
      request: async (subtype: string, payload: Record<string, unknown>) => {
        if (subtype !== 'ui_attach') return {};
        offers.push(payload);
        if (offers.length === 1) throw refusal;
        return { surfaces: ['desktop'] };
      },
    } as unknown as ControlClient;
    const surface = new SessionSurface({ log: () => {}, touch: () => {}, support });
    await surface.attach(client, ['ui_surface_v1']);
    return { offers, attached: surface.attached };
  }

  it('asks again with the earlier list when the engine refuses the longer one, and only then', async () => {
    const refused = new ControlError('ui_attach', 'r' as RequestId, 'answers.4: Invalid option', null);
    const { offers, attached: on } = await attach(EVERYTHING, refused);
    expect(on).toBe(true);
    expect(offers.map(({ answers, draws }) => ({ answers, draws }))).toEqual([surfaceOffer(EVERYTHING), { answers: ['ui_copy', 'ui_prompt_read', 'ui_prompt_fill', 'ui_prompt_suggest'], draws: undefined }]);
    const earlier = { ...SURFACE_SUPPORT, draws: { Placed: false, Theme: false, Shader: false, Audio: false, ClientFocus: false, PartCell: false }, answers: { ...EVERYTHING.answers, ui_read_selection: false, ui_view: false } };
    expect(await attach(earlier, refused)).toMatchObject({ offers: [{ draws: [] }], attached: false });
    expect(await attach(EVERYTHING, new ControlError('ui_attach', 'r' as RequestId, 'no answer', 'timeout'))).toMatchObject({ offers: [{}], attached: false });
  });
});

describe('rows a mod placed', () => {
  it('cross whole at each push, are held for a later window, and go when the conversation is cleared', async () => {
    const { call, push, surfaceEvents, events, transport } = await attached();
    await push('ui_placed', { rows: [{ plugin: 'notes', id: 'r1', request_id: 'p-1', after_uuid: 'm-1' }, { plugin: 'notes', id: 'r2', request_id: 'p-2' }] });
    const rows = [{ plugin: 'notes', id: 'r1', requestId: 'p-1', afterUuid: 'm-1' }, { plugin: 'notes', id: 'r2', requestId: 'p-2', afterUuid: null }];
    expect(surfaceEvents()).toEqual([{ name: 'session.ui.placed', appSessionId: 'app-s', rows }]);
    expect(await call('session.ui.held')).toEqual({ placed: rows, notifications: [] });
    expect(events.some((event) => event.kind === 'frame.unknown')).toBe(false);
    transport.push({ type: 'conversation_reset', new_conversation_id: '44444444-4444-4444-8444-444444444444', session_id: 's', uuid: 'reset' });
    await settle();
    expect(surfaceEvents().at(-1)).toEqual({ name: 'session.ui.placed', appSessionId: 'app-s', rows: [] });
    expect(await call('session.ui.held')).toMatchObject({ placed: [] });
    transport.exit(0);
  });

  it('go from a window that still draws an earlier engine’s, though this one has placed none', async () => {
    const { surfaceEvents, transport } = await attached();
    transport.push({ type: 'conversation_reset', new_conversation_id: '44444444-4444-4444-8444-444444444444', session_id: 's', uuid: 'reset' });
    await settle();
    expect(surfaceEvents()).toEqual([{ name: 'session.ui.placed', appSessionId: 'app-s', rows: [] }]);
    transport.exit(0);
  });
});

describe("a mod's notifications", () => {
  const from = { plugin: 'timer', source: 'timer@market' };
  it('cross with their due time on the host clock, one key replacing the last, and one caller alone claims each', async () => {
    const { call, push, surfaceEvents, transport } = await attached();
    await push('ui_notify', { ...from, title: 'Tea', text: 'Ready', key: 'tea', rewritten: false });
    await push('ui_notify', { ...from, title: 'Tea', text: 'Cold', key: 'tea', delay_ms: 60_000, until_back: true, rewritten: true });
    const [first, second] = surfaceEvents() as unknown as { name: string; notification: Record<string, unknown> }[];
    expect(first).toMatchObject({ name: 'session.ui.notified', notification: { ...from, title: 'Tea', text: 'Ready', key: 'tea', dueAt: null, untilBack: false, rewritten: false } });
    expect(second!.notification).toMatchObject({ text: 'Cold', untilBack: true, rewritten: true });
    expect(Date.parse(second!.notification.dueAt as string) - Date.parse(second!.notification.sentAt as string)).toBe(60_000);
    expect(await call('session.ui.held')).toEqual({ placed: [], notifications: [second!.notification] });
    const { id } = second!.notification;
    expect(await Promise.all([call('session.ui.claimNotification', { id }), call('session.ui.claimNotification', { id })])).toEqual([{ claimed: true }, { claimed: false }]);
    expect(await call('session.ui.held')).toEqual({ placed: [], notifications: [] });
    transport.exit(0);
  });

  it('a cancel takes back its key, or with none everything of its source, and no unclaimed list grows without bound', async () => {
    const { call, push, surfaceEvents, transport } = await attached();
    const held = async () => ((await call('session.ui.held')) as { notifications: { text: string }[] }).notifications.map(({ text }) => text);
    for (const [source, text, key] of [['a@m', 'a1', '1'], ['a@m', 'a2', '2'], ['a@m', 'a3', undefined], ['b@m', 'b1', '1']] as const) await push('ui_notify', { plugin: source[0], source, title: '', text, key, at: Date.now() + 3_600_000 });
    await push('ui_notify_cancel', { plugin: 'a', source: 'a@m', key: '1' });
    expect(await held()).toEqual(['a2', 'a3', 'b1']);
    await push('ui_notify_cancel', { plugin: 'a', source: 'a@m' });
    expect(await held()).toEqual(['b1']);
    expect(surfaceEvents().slice(-2)).toEqual([
      { name: 'session.ui.notifyCancelled', appSessionId: 'app-s', plugin: 'a', source: 'a@m', key: '1' }, { name: 'session.ui.notifyCancelled', appSessionId: 'app-s', plugin: 'a', source: 'a@m', key: null },
    ]);
    for (let i = 0; i < 100; i += 1) transport.push({ type: 'system', subtype: 'ui_notify', session_id: 's', uuid: `n-${i}`, plugin: 'b', source: 'b@m', title: '', text: String(i) });
    await settle();
    expect(await held()).toHaveLength(64);
    expect((await held()).at(-1)).toBe('99');
    transport.exit(0);
  });

  it('a push out of shape is left alone', () => {
    const pushes: SurfacePush[] = [];
    const surface = new SessionSurface({ log: () => {}, touch: () => {}, push: (push) => pushes.push(push) });
    surface.observe({ type: 'system', subtype: 'ui_placed', rows: 'not rows' } as never);
    expect(pushes).toEqual([]);
    expect(surface.held).toEqual({ placed: [], notifications: [] });
  });
});

describe('the selection, and a view', () => {
  const ask = (id: string, request: Record<string, unknown>) => ({ type: 'control_request', request_id: id, request: { surface: 'desktop', client_id: 'maws-main', ...request } });
  it('are asked by an event of their own and answered by session.ui.reply, never by the closed session.ui.answer', async () => {
    const { session, call, surfaceEvents, events, transport } = await attached();
    transport.push(ask('s-1', { subtype: 'ui_read_selection' }));
    transport.push(ask('v-1', { subtype: 'ui_view', plugin: 'agents', agent_id: 'task-1', answers_press: 'press-9' }));
    await settle();
    expect(surfaceEvents()).toMatchObject([
      { name: 'session.ui.asked', requestId: 's-1', ask: 'selection', plugin: null, agentId: null, answersPress: null }, { name: 'session.ui.asked', requestId: 'v-1', ask: 'view', plugin: 'agents', agentId: 'task-1', answersPress: 'press-9' },
    ]);
    expect(events.some((event) => event.kind === 'plugin.ask' || event.kind === 'frame.unknown')).toBe(false);
    await expect(call('session.ui.reply', { requestId: 's-1', answer: { ask: 'view', shown: true } })).rejects.toMatchObject({ ipcError: { code: 'invalid_input' } });
    expect(await call('session.ui.reply', { requestId: 's-1', answer: { ask: 'selection', text: 'three words here', instanceId: 'm-1' } })).toEqual({ outcome: 'delivered' });
    expect(await call('session.ui.reply', { requestId: 'v-1', answer: { ask: 'view', shown: true } })).toEqual({ outcome: 'delivered' });
    expect(await call('session.ui.reply', { requestId: 'v-1', answer: { ask: 'view', shown: true } })).toEqual({ outcome: 'not_pending' });
    const answers = transport.writes.filter((write) => write.type === 'control_response').map((write) => (write as { response: { response: unknown } }).response.response);
    expect(answers).toEqual([{ text: 'three words here', instance_id: 'm-1' }, { shown: true }]);
    // a request of the closed command is not settled by this one, whatever it says it answers
    transport.push(ask('c-1', { subtype: 'ui_copy', text: 't' }));
    await settle();
    await expect(call('session.ui.reply', { requestId: 'c-1', answer: { ask: 'copy', text: 'typed' } })).rejects.toMatchObject({ ipcError: { code: 'invalid_input' } });
    expect(await session.answerSurface('c-1' as RequestId, { ask: 'copy', copied: true })).toBe('delivered');
    transport.exit(0);
  });

  it('nobody answering, the host says that nothing is selected and nothing was shown', async () => {
    const written: unknown[] = [];
    const surface = new SessionSurface({ log: () => {}, touch: () => {}, answerMs: 1 });
    for (const subtype of ['ui_read_selection', 'ui_view']) surface.accept(ask(subtype, { subtype }) as never, async (_id, response) => void written.push(response));
    await settle();
    expect(written).toEqual([{}, { shown: false }]);
  });
});

describe('the wider asks', () => {
  it('a press names itself, a field names a site outside the closed set, and what the press leads to names it back', async () => {
    const { call, events, transport } = await attached({ ui_press: { handled: true }, ui_input: { handled: true, value: 'x' }, ui_select: { handled: true, value: 'x' } });
    const last = (subtype: string) => transport.requestsOf(subtype).at(-1)!.request;
    await call('session.ui.press', { plugin: 'p', handle: 1, pressId: 'press-9' });
    expect(last('ui_press')).toMatchObject({ press_id: 'press-9' });
    await call('session.ui.input', { plugin: 'p', handle: 1, kind: 'change', value: 'x', key: 'k', site: 'Placed', instanceId: 'p-1' });
    expect(last('ui_input')).toMatchObject({ component: 'Placed', instance_id: 'p-1' });
    expect(last('ui_input')).not.toHaveProperty('site');
    await call('session.ui.select', { plugin: 'p', handle: 1, value: 'x', site: 'Theme' });
    expect(last('ui_select')).toMatchObject({ component: 'Theme' });
    transport.push({ type: 'control_request', request_id: 'c', request: { subtype: 'ui_copy', text: 't', answers_press: 'press-9' } });
    transport.push({ type: 'control_request', request_id: 'f', request: { subtype: 'ui_prompt_fill', text: 'fill', mode: 'replace', cursor: 2, decorations: [{ start: 0, end: 4, bold: true, later: 1 }], answers_press: 'press-9' } });
    await settle();
    expect(events.filter((event) => event.kind === 'plugin.ask')).toMatchObject([{ ask: 'copy', answersPress: 'press-9' }, { ask: 'prompt_fill', cursor: 2, runs: [{ start: 0, end: 4, bold: true }], answersPress: 'press-9' }]);
    transport.exit(0);
  });

  it('a live edit answers the box to show, its paint, and whether it was heard', async () => {
    const { call, transport } = await attached({ ui_prompt_edit: { text: 'Hello', cursor: 5, decorations: [{ start: 0, end: 5, color: 'red' }] } });
    const edit = { text: 'hello', cursor: 5, by: 'person' };
    expect(await call('session.ui.draftEdit', edit)).toEqual({ text: 'Hello', cursor: 5, runs: [{ start: 0, end: 5, color: 'red' }], superseded: false, unheard: false });
    expect(transport.requestsOf('ui_prompt_edit').at(-1)!.request).toEqual({ subtype: 'ui_prompt_edit', surface: 'desktop', client_id: 'maws-main', ...edit });
    transport.exit(0);
    const quiet = await attached({ ui_prompt_edit: { text: 'hello', cursor: 5, unheard: true, superseded: true } });
    expect(await quiet.call('session.ui.draftEdit', edit)).toMatchObject({ superseded: true, unheard: true });
    quiet.transport.exit(0);
  });

  it('a render says who drew it and which Client code it needs; an invalidate says which drawings; a pane where it wants to stand', async () => {
    const { call, push, events, transport } = await attached({ ui_render: { tree: { type: 'Text' }, props: {}, hooked: true, rewritten: false, drawn_by: ['a', 'b'], client_modules: { a: 'hash' } } });
    expect(await call('session.ui.renderSite', { component: 'Theme', instanceId: 'backdrop', props: {} })).toMatchObject({ drawnBy: ['a', 'b'], clientModules: { a: 'hash' } });
    await push('ui_invalidate', { event: 'ui.render', instances: [{ surface: 'desktop', component: 'Theme', instance_id: 'theme' }, { surface: 'terminal', component: 'Theme', instance_id: 'theme' }] });
    await push('ui_invalidate', { event: 'ui.render' });
    const stale = events.filter((event) => event.kind === 'plugin.invalidate');
    expect(stale[0]).toMatchObject({ instances: [{ component: 'Theme', instanceId: 'theme' }] });
    expect(stale[1]).not.toHaveProperty('instances');
    await push('ui_panes', { panes: [{ id: 'p', title: 'P', plugin: 'a', placement: 'rail', background_color: '#fff' }] });
    expect(events.filter((event) => event.kind === 'plugin.panes').at(-1)).toMatchObject({ panes: [{ placement: 'rail', backgroundColor: '#fff' }] });
    transport.exit(0);
  });
});

describe("a Client's code and traffic", () => {
  const at = { plugin: 'a', component: 'Pane', instanceId: 'pane-1', client: 'board', module: 'hooks/board.tsx' };
  const wireAt = { plugin: 'a', component: 'Pane', instance_id: 'pane-1', client: 'board', module: 'hooks/board.tsx' };
  it('its modules, a press and what its handler runs with, a message and the next props, and a fault', async () => {
    const code = { plugin: 'a', hash: 'h', runtime: 'surface:runtime', modules: [{ module: 'hooks/board.tsx', entry: 'surface:///hooks/board.tsx', component: 'Board' }], limits: { nodes: 1, depth: 2, chars: 3, values: 4, dataDepth: 5 }, files: [{ key: 'surface:runtime', source: 'export {}' }] };
    const { call, transport } = await attached({ ui_client_module: { ...code, later: 1 }, ui_client_press: { handled: true, reached: { kind: 'submit', value: 'x' } }, ui_message: { handled: true, props: { n: 1 } }, ui_client_fault: { handled: false } });
    const last = (subtype: string) => transport.requestsOf(subtype).at(-1)!.request;
    expect(await call('session.ui.clientModule', { plugin: 'a' })).toEqual(code);
    expect(await call('session.ui.clientPress', { ...at, element: 'go', event: { type: 'input', kind: 'submit', value: 'x' } })).toEqual({ handled: true, reached: { kind: 'submit', value: 'x' } });
    expect(last('ui_client_press')).toEqual({ subtype: 'ui_client_press', ...wireAt, element: 'go', event: { type: 'input', kind: 'submit', value: 'x' } });
    expect(await call('session.ui.clientMessage', { ...at, data: { moved: [1, 2] } })).toEqual({ handled: true, props: { n: 1 } });
    expect(last('ui_message')).toEqual({ subtype: 'ui_message', ...wireAt, data: { moved: [1, 2] }, surface: 'desktop', client_id: 'maws-main' });
    expect(await call('session.ui.clientFault', { ...at, phase: 'render', reason: 'x is undefined' })).toEqual({ handled: false });
    expect(last('ui_client_fault')).toEqual({ subtype: 'ui_client_fault', ...wireAt, phase: 'render', reason: 'x is undefined' });
    transport.exit(0);
  });
});
