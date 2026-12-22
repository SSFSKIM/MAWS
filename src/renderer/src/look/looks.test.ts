import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { record, status } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { hashOf, PAPER, SKY } from '../../../../test/support/mod-look';
import { useSessions } from '../stores/sessions';
import { connectLooks, useLooks } from './looks';

const A = 'app-a' as AppSessionId;
type Theme = Record<string, unknown>;
const attach = (id: AppSessionId, pluginsObservedAt = 't1') =>
  useSessions.setState((s) => ({ engine: new Map(s.engine).set(id, { ...status(id), process: 'ready', uiSurface: { clientId: 'maws-main' }, pluginsObservedAt } as never) }));
const rest = (id: AppSessionId) => useSessions.setState((s) => ({ engine: new Map([...s.engine].filter(([key]) => key !== id)) }));

/** An engine that answers each `Theme` instance from `parts`, one the engine does not hold as `{}`. */
function engine(parts: Record<string, Theme>, refuse?: { code: string; message: string }, takes = 0) {
  const asked: string[] = [];
  const fake = fakeClient();
  const invoke = fake.client.invoke;
  fake.client.invoke = ((name: string, input: { instanceId: string }, ...rest: never[]) => {
    if (name !== 'session.ui.renderSite') return (invoke as (...all: unknown[]) => unknown)(name, input, ...rest);
    asked.push(input.instanceId);
    if (refuse) return Promise.resolve({ ok: false, error: refuse });
    const { tree = { type: 'engine', ref: 0 }, ...props } = parts[input.instanceId] ?? {};
    return new Promise((resolve) => setTimeout(resolve, takes)).then(() => ({ ok: true, value: { tree, props, rewritten: false, hooked: true } }));
  }) as never;
  return { fake, asked, parts };
}
let off = () => {};
const start = (made: ReturnType<typeof engine>) => (off = connectLooks(made.fake.client));
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const look = (id = A) => useLooks.getState().looks.get(id);
const invalidate = (fake: ReturnType<typeof engine>['fake'], instances?: { component: string; instanceId: string }[]) =>
  fake.event('session.eventBatch', { appSessionId: A, events: [{ kind: 'plugin.invalidate', ...(instances && { instances }) }] });

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  off();
  vi.useRealTimers();
  useLooks.setState({ looks: new Map() });
  useSessions.setState({ engine: new Map(), records: new Map() });
});

describe('the look a session’s mods set', () => {
  it('is read in its parts and lands whole, each sound and style once', async () => {
    const made = engine({ theme: { plugin: 'paper', colors: PAPER, backdrop: { gradient: SKY }, soundHash: hashOf('a'), styleHash: hashOf('b') }, [`sound:${hashOf('a')}`]: { sound: { cues: {} } }, [`style:${hashOf('b')}`]: { style: { Text: {} } } });
    const seen: unknown[] = [];
    const stop = useLooks.subscribe((s) => seen.push(s.looks.get(A)));
    start(made);
    attach(A);
    await settle(5);
    expect(look()).toEqual({ mod: 'paper', mode: null, colors: PAPER, ground: { gradient: SKY }, sound: { cues: {} }, style: { Text: {} } });
    expect(new Set(seen).size).toBe(1);
    invalidate(made.fake, [{ component: 'Theme', instanceId: 'theme' }]);
    await settle(650);
    expect(made.asked.filter((instance) => instance.length > 60)).toHaveLength(2);
    stop();
  });

  it('is a scene’s alone where a mod sets nothing else, in the mode the scene is made for', async () => {
    const tree = { type: 'Svg', props: { source: '<svg/>', alt: 'Sky' }, children: [] };
    const made = engine({ backdrop: { tree, plugin: 'sky', scene: 'dusk', glass: false, overrideColorScheme: 'dark' } });
    start(made);
    attach(A);
    await settle(5);
    expect(look()).toEqual({ mod: 'sky', mode: 'dark', scene: { tree, glass: false } });
  });

  it('is asked again at most twice a second however often its mod sets it, and not for another place’s sake', async () => {
    const made = engine({ theme: { plugin: 'paper', colors: PAPER } });
    start(made);
    attach(A);
    await settle(5);
    made.asked.length = 0;
    for (let at = 0; at < 20; at += 1) {
      invalidate(made.fake, [{ component: 'Theme', instanceId: 'theme' }]);
      await settle(50);
    }
    await settle(650);
    expect(made.asked.filter((instance) => instance === 'theme').length).toBeLessThanOrEqual(3);
    made.asked.length = 0;
    invalidate(made.fake, [{ component: 'AbovePrompt', instanceId: 'x' }]);
    await settle(5_000);
    expect(made.asked).toEqual([]);
  });

  it('is worn from an engine slower to answer than its mod is to set it again', async () => {
    const made = engine({ theme: { plugin: 'paper', colors: PAPER } }, undefined, 800);
    start(made);
    attach(A);
    for (let at = 0; at < 30; at += 1) {
      invalidate(made.fake, [{ component: 'Theme', instanceId: 'theme' }]);
      await settle(100);
    }
    expect(look()?.mod).toBe('paper');
  });

  it('stays while the session rests and until the next engine’s mods have had time to set it', async () => {
    const made = engine({ theme: { plugin: 'paper', colors: PAPER } });
    start(made);
    attach(A);
    await settle(5);
    rest(A);
    await settle(60_000);
    expect(look()?.mod).toBe('paper');
    delete made.parts.theme;
    attach(A, 't2');
    await settle(2_000);
    expect(look()?.mod).toBe('paper');
    await settle(12_000);
    expect(look()).toBeUndefined();
  });

  it('goes at once when the mod clears it, and with the session', async () => {
    const made = engine({ theme: { plugin: 'paper', colors: PAPER } });
    useSessions.setState({ records: new Map([[A, record(A)]]) });
    start(made);
    attach(A);
    await settle(11_000);
    const parts = made.parts.theme!;
    delete made.parts.theme;
    invalidate(made.fake, [{ component: 'Theme', instanceId: 'theme' }]);
    await settle(650);
    expect(look()).toBeUndefined();
    made.parts.theme = parts;
    invalidate(made.fake, [{ component: 'Theme', instanceId: 'theme' }]);
    await settle(650);
    expect(look()).toBeDefined();
    rest(A);
    useSessions.setState({ records: new Map([[A, record(A, { archived: true })]]) });
    expect(look()).toBeUndefined();
  });

  it('is none on an engine host that asks no Theme', async () => {
    const made = engine({}, { code: 'unknown_command', message: 'no' });
    start(made);
    attach(A);
    await settle(5);
    expect(look()).toBeUndefined();
  });
});
