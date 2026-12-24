// R2 (charter D-9 as amended 2026-10-01; the waves plan's R2 rulings): the host side of the remote surface. The
// session attaches as "desktop" right after initialize when the engine advertises `ui_surface_v1` and reads the roster,
// detaches before `end_session`, and holds the engine's requests to the surface for the renderer, refusing one nobody
// answered just inside the engine's 5 s; the X2 commands write the `ui_*` requests with the attach's address.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RENDER_SITE_ONLY } from '@shared/engine/surface';
import type { RequestId } from '@shared/graph/ids';
import type { ControlRequestFrame, StdinFrame } from '@shared/wire/frames';
import { handshakeResponder, INIT_RESPONSE, scriptedSession } from './conformance/session-harness';
import { SessionSurface, SURFACE_ANSWER_MS } from './surface';
import { ControlClient } from './rpc';
import { MemoryJournal, scriptedTransport } from './conformance/scripted-transport';

afterEach(() => {
  vi.useRealTimers();
});

const SURFACE_INIT = { ...INIT_RESPONSE, capabilities: ['ui_surface_v1'] };
const ROSTER = { panes: [{ id: 'mods-probe-pane', title: 'Probe pane', plugin: 'mods-probe' }], shown_id: 'mods-probe-pane', focused_id: null, focus_requested_id: null };

async function until(check: () => boolean, what: string, ms = 3_000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

const surfaceResponder = (init: Record<string, unknown> = SURFACE_INIT) =>
  handshakeResponder({
    initialize: () => ({ response: init }),
    ui_attach: () => ({ response: { surfaces: ['desktop'] } }),
    ui_panes: () => ({ response: ROSTER }),
    ui_detach: () => ({ response: { detached: true, surfaces: [] } }),
    end_session: () => ({}),
  });

const writtenSubtypes = (writes: StdinFrame[]) => writes.flatMap((w) => (w.type === 'control_request' ? [w.request.subtype] : []));

describe('the session attaches as the desktop surface (R2)', () => {
  it('attaches right after initialize when the answer advertises ui_surface_v1, reads the roster, and says so in its status', async () => {
    const { session, transport, events } = scriptedSession({ responder: surfaceResponder() });
    await session.start();
    expect(session.status().process).toBe('ready');
    expect(writtenSubtypes(transport.writes).slice(0, 3)).toEqual(['initialize', 'ui_attach', 'ui_panes']);
    expect(transport.requestsOf('ui_attach')[0]!.request).toEqual({
      subtype: 'ui_attach', surface: 'desktop', client_id: 'maws-main', viewport: { columns: 100, rows: 30, isFullscreen: true }, answers: ['ui_copy', 'ui_prompt_read', 'ui_prompt_fill', 'ui_prompt_suggest', 'ui_read_selection', 'ui_view'], draws: ['Placed', 'Theme', 'ClientFocus', 'PartCell'],
    });
    expect(transport.requestsOf('ui_panes')[0]!.request).toEqual({ subtype: 'ui_panes', client_id: 'maws-main' });
    expect(session.status().uiSurface).toEqual({ clientId: 'maws-main', places: [...RENDER_SITE_ONLY], textWithheld: true });
    // the roster read's answer is the graph's `plugin.panes`
    expect(events.filter((e) => e.kind === 'plugin.panes')).toMatchObject([{ panes: [{ id: 'mods-probe-pane', title: 'Probe pane', plugin: 'mods-probe', closeOnEscape: false, holdToasts: false, rows: null, columns: null }], shownId: 'mods-probe-pane', focusedId: null }]);
  });

  it('never attaches to an engine that does not advertise the protocol (2.1.283, or the rollout served off)', async () => {
    const { session, transport } = scriptedSession({ responder: surfaceResponder(INIT_RESPONSE) });
    await session.start();
    expect(session.status().process).toBe('ready');
    expect(writtenSubtypes(transport.writes)).not.toContain('ui_attach');
    expect(session.status().uiSurface).toBeUndefined();
  });

  it('a refused attach leaves the session ready and unattached, logged', async () => {
    const { session, transport, logs } = scriptedSession({ responder: { ...surfaceResponder(), ui_attach: () => ({ error: 'Unsupported control request subtype: ui_attach' }) } });
    await session.start();
    expect(session.status().process).toBe('ready');
    expect(writtenSubtypes(transport.writes)).not.toContain('ui_panes');
    expect(session.status().uiSurface).toBeUndefined();
    expect(logs.some((line) => line.includes('did not attach'))).toBe(true);
  });

  it('detaches before end_session when the session stops', async () => {
    const { session, transport } = scriptedSession({ responder: surfaceResponder() });
    await session.start();
    const stopping = session.stop('stop');
    await until(() => transport.requestsOf('end_session').length === 1, 'end_session');
    const order = writtenSubtypes(transport.writes);
    expect(order.indexOf('ui_detach')).toBeGreaterThan(-1);
    expect(order.indexOf('ui_detach')).toBeLessThan(order.indexOf('end_session'));
    expect(transport.requestsOf('ui_detach')[0]!.request).toEqual({ subtype: 'ui_detach', client_id: 'maws-main' });
    transport.exit(0);
    await stopping;
    expect(session.status().uiSurface).toBeUndefined();
  });

  it("holds the engine's requests for the renderer: a copy becomes plugin.ask, the renderer's answer is written once, another kind is refused", async () => {
    const { session, transport, events } = scriptedSession({ responder: surfaceResponder() });
    await session.start();
    // pass3/mods-surface-copy seq 19
    transport.push({ type: 'control_request', request_id: 'copy-1', request: { subtype: 'ui_copy', surface: 'desktop', client_id: 'maws-main', plugin: 'mods-probe', text: 'MODS_PROBE_COPY' } });
    await until(() => events.some((e) => e.kind === 'plugin.ask'), 'plugin.ask');
    expect(events.find((e) => e.kind === 'plugin.ask')).toMatchObject({ requestId: 'copy-1', ask: 'copy', plugin: 'mods-probe', text: 'MODS_PROBE_COPY', mode: null });
    await expect(session.answerSurface('copy-1' as RequestId, { ask: 'prompt_read', text: '', cursor: 0 })).rejects.toThrow(/cannot take a prompt_read answer/);
    expect(await session.answerSurface('copy-1' as RequestId, { ask: 'copy', copied: true })).toBe('delivered');
    expect(transport.writes.filter((w) => w.type === 'control_response')).toEqual([{ type: 'control_response', response: { subtype: 'success', request_id: 'copy-1', response: { copied: true } } }]);
    expect(await session.answerSurface('copy-1' as RequestId, { ask: 'copy', copied: true })).toBe('not_pending');
  });

  it('a fill, a read and a suggest become plugin.ask with what each carries (pass3/mods-surface-prompt-access seq 22, 27, 36)', async () => {
    const { session, transport, events } = scriptedSession({ responder: surfaceResponder() });
    await session.start();
    transport.push({ type: 'control_request', request_id: 'read-1', request: { subtype: 'ui_prompt_read', surface: 'desktop', client_id: 'maws-main' } });
    transport.push({ type: 'control_request', request_id: 'fill-1', request: { subtype: 'ui_prompt_fill', surface: 'desktop', client_id: 'maws-main', text: 'MODS_PROBE_FILL', mode: 'replace' } });
    transport.push({ type: 'control_request', request_id: 'suggest-1', request: { subtype: 'ui_prompt_suggest', surface: 'desktop', client_id: 'maws-main', text: 'MODS_PROBE_SUGGEST' } });
    await until(() => events.filter((e) => e.kind === 'plugin.ask').length === 3, 'three asks');
    expect(events.filter((e) => e.kind === 'plugin.ask').map((e) => ({ ...e }))).toMatchObject([
      { requestId: 'read-1', ask: 'prompt_read', text: null, mode: null },
      { requestId: 'fill-1', ask: 'prompt_fill', text: 'MODS_PROBE_FILL', mode: 'replace' },
      { requestId: 'suggest-1', ask: 'prompt_suggest', text: 'MODS_PROBE_SUGGEST', mode: null },
    ]);
    await session.answerSurface('read-1' as RequestId, { ask: 'prompt_read', text: 'MAWS draft', cursor: 10 });
    await session.answerSurface('fill-1' as RequestId, { ask: 'prompt_fill', filled: true });
    await session.answerSurface('suggest-1' as RequestId, { ask: 'prompt_suggest', shown: false });
    expect(transport.writes.filter((w) => w.type === 'control_response').map((w) => (w as { response: { response: unknown } }).response.response)).toEqual([{ text: 'MAWS draft', cursor: 10 }, { filled: true }, { shown: false }]);
  });
});

describe('SessionSurface attachment cannot outlive shutdown', () => {
  it.each(['exit', 'detach'] as const)('invalidates an answered attach before its continuation runs on %s', async (ending) => {
    const transport = scriptedTransport({ onWrite: (frame) => {
      if (frame.type !== 'control_request' || frame.request.subtype === 'ui_attach') return;
      const response = frame.request.subtype === 'ui_panes' ? ROSTER : { detached: true, surfaces: [] };
      queueMicrotask(() => client.observe({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response } }));
    } });
    const client = new ControlClient(transport, new MemoryJournal(), 'surface-race');
    const published: boolean[] = [];
    const surface = new SessionSurface({ log: () => {}, touch: () => published.push(surface.attached) });
    try {
      const attaching = surface.attach(client, ['ui_surface_v1']);
      await client.writer.whenIdle();
      const request = transport.requestsOf('ui_attach')[0]!;
      // The response is delivered; shutdown runs before the awaiting attach continuation.
      client.observe({ type: 'control_response', response: { subtype: 'success', request_id: request.request_id, response: { surfaces: ['desktop'] } } });
      if (ending === 'exit') surface.processExited();
      else surface.detach(client);
      await attaching;
      expect(surface.attached).toBe(false);
      expect(published).not.toContain(true);
      expect(writtenSubtypes(transport.writes)).toEqual(ending === 'detach' ? ['ui_attach', 'ui_detach'] : ['ui_attach']);
      // A late system/init cannot start a second attach during shutdown.
      await surface.attach(client, ['ui_surface_v1']);
      expect(transport.requestsOf('ui_attach')).toHaveLength(1);
    } finally {
      surface.processExited();
      client.close('test finished');
      transport.exit(0);
    }
  });

  it('detaches a still-unanswered attach before end_session and never publishes its late success', async () => {
    const { session, transport } = scriptedSession({ responder: { ...surfaceResponder(), ui_attach: () => null } });
    const starting = session.start();
    await until(() => transport.requestsOf('ui_attach').length === 1, 'ui_attach');
    const stopping = session.stop('stop');
    try {
      await until(() => transport.requestsOf('end_session').length === 1, 'end_session');
      transport.answer('ui_attach', { surfaces: ['desktop'] });
      await starting;
      expect(session.status().process).toBe('exiting');
      expect(session.status().uiSurface).toBeUndefined();
      const order = writtenSubtypes(transport.writes);
      expect(order).not.toContain('ui_panes');
      expect(order.indexOf('ui_detach')).toBeGreaterThan(order.indexOf('ui_attach'));
      expect(order.indexOf('ui_detach')).toBeLessThan(order.indexOf('end_session'));
    } finally {
      transport.exit(0);
      await stopping;
    }
  });
});

describe('SessionSurface refuses what no window answered', () => {
  it('answers the engine its own unanswered outcome just inside the 5 s, once, and a late renderer answer finds nothing pending', async () => {
    vi.useFakeTimers();
    const written: { requestId: RequestId; response: unknown }[] = [];
    const respond = async (requestId: RequestId, response: unknown) => void written.push({ requestId, response });
    const surface = new SessionSurface({ log: () => {}, touch: () => {} });
    const ask = (id: string, request: Record<string, unknown>): ControlRequestFrame => ({ type: 'control_request', request_id: id, request: request as ControlRequestFrame['request'] });
    surface.accept(ask('c', { subtype: 'ui_copy', text: 't' }), respond);
    surface.accept(ask('r', { subtype: 'ui_prompt_read' }), respond);
    surface.accept(ask('f', { subtype: 'ui_prompt_fill', text: 't' }), respond);
    surface.accept(ask('s', { subtype: 'ui_prompt_suggest', text: 't' }), respond);
    surface.accept(ask('x', { subtype: 'can_use_tool' }), respond); // not the surface's
    expect(SURFACE_ANSWER_MS).toBeLessThan(5_000);
    await vi.advanceTimersByTimeAsync(SURFACE_ANSWER_MS - 1);
    expect(written).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(written).toEqual([
      { requestId: 'c', response: { copied: false } },
      { requestId: 'r', response: { text: '', cursor: 0 } },
      { requestId: 'f', response: { filled: false } },
      { requestId: 's', response: { shown: false } },
    ]);
    expect(await surface.answer('c' as RequestId, { ask: 'copy', copied: true }, respond)).toBe('not_pending');
  });
});

describe('the X2 surface commands (R2)', () => {
  it('render, press, input, select, focus, scroll, panes, show, focus a pane, close and edit write the ui_* request with the attach address and answer in MAWS shapes', async () => {
    const answers: Record<string, unknown> = {
      ui_render: { tree: { type: 'Text', children: ['MODS_PROBE_MODE modes=0'] }, props: { modes: [] }, rewritten: false, hooked: true },
      ui_press: { handled: true, element: 'press' },
      ui_input: { handled: true, element: 'reply', value: 'hel' },
      ui_select: { handled: false },
      ui_focus: { moved: true, element: null },
      ui_scroll: { moved: true, offset: 13 },
      ui_pane_show: { shown_id: 'mods-probe-pane' },
      ui_pane_focus: { focused_id: null },
      ui_close: { closed: true },
      ui_prompt_edit: { text: 'MAWS draft', cursor: 10 },
    };
    const responder = { ...surfaceResponder(), ...Object.fromEntries(Object.entries(answers).map(([subtype, response]) => [subtype, () => ({ response })])) };
    const { session, transport } = scriptedSession({ responder });
    await session.start();
    const { registerEngineIpc } = await import('./ipc');
    const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
    registerEngineIpc((name, handler) => void handlers.set(name, handler as (input: unknown) => Promise<unknown>), () => true, {
      userData: '/tmp/maws-r2-unused', replayEnabled: false, table: { get: () => session, list: () => [session], onBudget: () => {}, onDropped: () => {} } as never,
    });
    const call = (name: string, input: Record<string, unknown>) => handlers.get(name)!({ appSessionId: 'app-s', ...input });
    const last = (subtype: string) => transport.requestsOf(subtype).at(-1)!.request;

    expect(await call('session.ui.render', { component: 'SessionMode', instanceId: 'session-mode', props: { modes: [] }, viewport: { columns: 80, rows: 24, isFullscreen: true } })).toEqual({ tree: { type: 'Text', children: ['MODS_PROBE_MODE modes=0'] }, props: { modes: [] }, rewritten: false, hooked: true });
    expect(last('ui_render')).toEqual({ subtype: 'ui_render', surface: 'desktop', client_id: 'maws-main', component: 'SessionMode', instance_id: 'session-mode', props: { modes: [] }, viewport: { columns: 80, rows: 24, isFullscreen: true } });
    expect(await call('session.ui.press', { plugin: 'mods-probe', handle: 1, key: 'press' })).toEqual({ handled: true, element: 'press' });
    expect(last('ui_press')).toEqual({ subtype: 'ui_press', plugin: 'mods-probe', handle: 1, key: 'press', surface: 'desktop', client_id: 'maws-main' });
    expect(await call('session.ui.input', { plugin: 'mods-probe', handle: 7, kind: 'change', value: 'hel', key: 'reply', component: 'AbovePrompt', instanceId: 'above-prompt' })).toEqual({ handled: true, element: 'reply', value: 'hel' });
    expect(last('ui_input')).toEqual({ subtype: 'ui_input', plugin: 'mods-probe', handle: 7, kind: 'change', value: 'hel', key: 'reply', component: 'AbovePrompt', instance_id: 'above-prompt', surface: 'desktop', client_id: 'maws-main' });
    expect(await call('session.ui.select', { plugin: 'mods-probe', handle: 999999, value: 'one' })).toEqual({ handled: false, element: null, value: null });
    expect(await call('session.ui.focus', { component: 'Pane', instanceId: 'mods-probe-pane', isHeld: true, element: null, by: 'person' })).toEqual({ moved: true, element: null, deny: null });
    expect(last('ui_focus')).toEqual({ subtype: 'ui_focus', component: 'Pane', instance_id: 'mods-probe-pane', is_held: true, element: null, by: 'person', surface: 'desktop', client_id: 'maws-main' });
    expect(await call('session.ui.scroll', { component: 'Pane', instanceId: 'mods-probe-pane', offset: 16, by: -3, bodyRows: 4, contentRows: 20 })).toEqual({ moved: true, offset: 13, deny: null, followEnd: false });
    expect(last('ui_scroll')).toEqual({ subtype: 'ui_scroll', component: 'Pane', instance_id: 'mods-probe-pane', offset: 16, by: -3, body_rows: 4, content_rows: 20, surface: 'desktop', client_id: 'maws-main' });
    expect(await call('session.ui.panes', {})).toMatchObject({ panes: [{ id: 'mods-probe-pane' }], shownId: 'mods-probe-pane', focusedId: null, focusRequestedId: null });
    expect(await call('session.ui.paneShow', { id: 'mods-probe-pane' })).toEqual({ shownId: 'mods-probe-pane' });
    expect(await call('session.ui.paneFocus', { id: null })).toEqual({ focusedId: null });
    expect(last('ui_pane_focus')).toEqual({ subtype: 'ui_pane_focus', id: null, surface: 'desktop', client_id: 'maws-main' });
    expect(await call('session.ui.close', { id: 'mods-probe-pane' })).toEqual({ closed: true });
    expect(await call('session.ui.promptEdit', { text: 'MAWS draft', cursor: 10, by: 'person' })).toBeUndefined();
    expect(last('ui_prompt_edit')).toEqual({ subtype: 'ui_prompt_edit', text: 'MAWS draft', cursor: 10, by: 'person', surface: 'desktop', client_id: 'maws-main' });
  });
});
