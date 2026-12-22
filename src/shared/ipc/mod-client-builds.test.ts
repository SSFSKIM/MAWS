// The mod client repair's U2 between builds (docs/doperpowers/specs/2026-12-22-mod-client-repair-design.md, "An older peer
// keeps working"): an earlier build reads what this one adds to its answers and events with the new keys dropped, never
// losing the batch they came in, and an earlier host refuses each new command by name.
import { describe, expect, it, vi } from 'vitest';
import * as z from 'zod';
import { RenderAnswerSchema } from '../engine/surface';
import { EngineSessionStatusSchema } from '../engine/status';
import { SessionEventSchema } from '../graph/events';
import { createHostRuntime, type HostPort } from '../host/runtime';
import { REGISTRY } from './registry';
import { events, HOST_EVENTS } from './schema';
import { readTolerant } from './tolerant';

const ADDED_COMMANDS = ['session.ui.held', 'session.ui.claimNotification', 'session.ui.reply', 'session.ui.draftEdit', 'session.ui.clientModule', 'session.ui.clientPress', 'session.ui.clientMessage', 'session.ui.clientFault'] as const;
const ADDED_EVENTS = ['session.ui.placed', 'session.ui.notified', 'session.ui.notifyCancelled', 'session.ui.asked'] as const;

// The kind as an earlier build has it: this one's without `keys`
const kind = (name: string) => SessionEventSchema.options.find((option) => (option.shape.kind as z.ZodLiteral).value === name)! as unknown as z.ZodObject;
const earlier = (schema: z.ZodObject, ...keys: string[]) => schema.omit(Object.fromEntries(keys.map((key) => [key, true])) as never);
const base = { id: 'app-1:L:1:0', seq: 1, launchId: 'L', sessionId: 's', at: '2026-12-22T00:00:00.000Z', agentId: null, parentToolUseId: null };

describe('what this build adds, read by an earlier one', () => {
  it('a batch with the wider events keeps every event, without the new keys', () => {
    const batch = z.array(z.discriminatedUnion('kind', [earlier(kind('plugin.invalidate'), 'instances'), earlier(kind('plugin.ask'), 'cursor', 'runs', 'answersPress')] as never));
    const invalidate = { ...base, kind: 'plugin.invalidate', event: 'ui.render' };
    const ask = { ...base, kind: 'plugin.ask', requestId: 'r', ask: 'prompt_fill', plugin: null, text: 't', mode: 'replace' };
    const sent = [{ ...invalidate, instances: [{ component: 'Theme', instanceId: 'theme' }] }, { ...ask, cursor: 1, runs: [{ start: 0, end: 1 }], answersPress: 'p' }];
    for (const event of sent) expect(SessionEventSchema.safeParse(event).success).toBe(true);
    expect(readTolerant(batch, sent)).toMatchObject({ ok: true, value: [invalidate, ask] });
  });

  it('a render answer and a status lose what they do not know, and this build reads theirs', () => {
    const answer = { tree: null, props: {}, rewritten: false, hooked: true };
    expect(readTolerant(earlier(RenderAnswerSchema, 'drawnBy', 'clientModules'), { ...answer, drawnBy: ['a'], clientModules: { a: 'h' } })).toMatchObject({ ok: true, value: answer });
    expect(RenderAnswerSchema.safeParse(answer).success).toBe(true);
    const { uiSurface } = EngineSessionStatusSchema.shape;
    expect(readTolerant(z.strictObject({ clientId: z.string() }), { clientId: 'c', places: ['Placed'], textWithheld: true })).toMatchObject({ ok: true, value: { clientId: 'c' } });
    expect(uiSurface.safeParse({ clientId: 'c' }).success).toBe(true);
  });
});

describe('the new commands and events', () => {
  it('are the engine host’s, the events of their own and none a graph kind', () => {
    for (const name of ADDED_COMMANDS) expect(REGISTRY.commands[name].owner, name).toBe('engine-host');
    for (const name of ADDED_EVENTS) expect([HOST_EVENTS.includes(name), name in events], name).toEqual([true, true]);
  });

  it('an earlier host answers each command with unknown_command', async () => {
    const without = { ...REGISTRY, commands: Object.fromEntries(Object.entries(REGISTRY.commands).filter(([name]) => !(ADDED_COMMANDS as readonly string[]).includes(name))) } as typeof REGISTRY;
    const listeners: ((event: { data: unknown }) => void)[] = [];
    const posted: unknown[] = [];
    const port: HostPort = { on: (_event, listener) => void listeners.push(listener), postMessage: (message) => void posted.push(message), start: vi.fn() };
    createHostRuntime(() => {}, { registry: without }).serve(port);
    for (const name of ADDED_COMMANDS) {
      for (const listener of listeners) listener({ data: { t: 'req', id: name, name, input: { appSessionId: 'app-1' } } });
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(posted).toEqual(ADDED_COMMANDS.map((name) => ({ t: 'res', id: name, ok: false, error: expect.objectContaining({ code: 'unknown_command' }) })));
  });
});
