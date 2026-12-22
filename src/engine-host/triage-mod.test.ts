// The terminal's /complete and /snooze as written (mods/maws-triage; docs/doperpowers/specs/
// 2026-12-22-attention-sidebar-design.md, "Commands"): its time grammar against the app's, and its hooks registered
// against a recording `on`. What the engine does with the commands is the probe's
// (spikes/protocol-probe/findings-attention-triage-mod.txt).
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseWhen, unreadableWhen, WHEN_EXAMPLES, type When } from '@shared/triage/when';
import table from '@shared/triage/when-cases.json';

const MOD = resolve(__dirname, '../../mods/maws-triage');
const load = <T>(file: string) => import(pathToFileURL(join(MOD, 'hooks', file)).href) as Promise<T>;
type Hook = (...args: unknown[]) => unknown;

const zone = process.env.TZ;
beforeEach(() => {
  process.env.TZ = 'Asia/Seoul';
  vi.useFakeTimers({ now: Date.parse('2026-12-22T01:00:00Z') }); // Tuesday, 10:00 in Seoul
});
afterEach(() => {
  vi.useRealTimers();
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

describe("the mod's time grammar", () => {
  it.each(table.cases)('reads "$text" at $now in $zone as the app does', async ({ text, zone: at, now, ...expected }) => {
    process.env.TZ = at;
    const mod = await load<{ parseWhen: typeof parseWhen }>('when.mjs');
    const wanted: When = 'unreadable' in expected ? { ok: false } : { ok: true, until: expected.until! };
    expect(mod.parseWhen(text, Date.parse(now))).toEqual(wanted);
    expect(parseWhen(text, Date.parse(now))).toEqual(wanted);
  });

  it('answers an unreadable time in the app\'s words, with examples that can be read', async () => {
    const mod = await load<{ unreadableWhen: typeof unreadableWhen; parseWhen: typeof parseWhen }>('when.mjs');
    expect(mod.unreadableWhen(' soon ')).toBe(unreadableWhen(' soon '));
    for (const example of WHEN_EXAMPLES) expect(mod.parseWhen(example, Date.now()).ok).toBe(true);
  });
});

async function harness({ env = { HOME: '/home/u' } as Record<string, string>, fail = null as string | null } = {}) {
  const hooks: { event: string; matcher: unknown; hook: Hook }[] = [];
  const module = await load<{ register: (on: Hook) => void }>('register.mjs');
  module.register((event: unknown, a: unknown, b?: unknown) => hooks.push({ event: event as string, matcher: b === undefined ? null : a, hook: (b ?? a) as Hook }));
  const calls: unknown[][] = [];
  const call = (name: string) => async (...args: unknown[]) => {
    calls.push([name, ...args]);
    if (name === fail) throw new Error('no room');
  };
  const $ = {
    command: { register: call('register') },
    env: { get: async (name: string) => env[name] },
    session: { id: async () => 'session-1' },
    fs: { write: call('write'), rename: call('rename'), remove: call('remove') },
    ui: { toast: (text: string) => calls.push(['toast', text]), log: vi.fn() },
  };
  const hookOf = (event: string) => hooks.find((h) => h.event === event)!;
  const fire = (event: string, e: object) => hookOf(event).hook($, e, async () => ({}));
  const run = (command: string, args = '') => fire('command.run', { command, args }) as Promise<{ text: string }>;
  return { calls, hookOf, fire, run };
}

describe('the maws-triage mod', () => {
  it('is a plugin of one hooks module', () => {
    expect(JSON.parse(readFileSync(join(MOD, '.claude-plugin/plugin.json'), 'utf8')).name).toBe('maws-triage');
    expect(JSON.parse(readFileSync(join(MOD, 'hooks/hooks.json'), 'utf8'))).toEqual({ modules: ['./register.mjs'] });
  });

  it('registers both commands for a terminal alone, to run while a turn does', async () => {
    const { calls, fire, hookOf } = await harness();
    await fire('session.start', {});
    expect(calls).toEqual(['complete', 'snooze'].map((name) => ['register', expect.objectContaining({ name, immediate: true, isTerminalOnly: true })]));
    expect(hookOf('command.run').matcher).toEqual({ command: ['complete', 'snooze'] });
  });

  it('hands an act over under a temporary name in the same folder, then renames it', async () => {
    const { calls, run } = await harness();
    expect(await run('snooze', '2h')).toEqual({ text: 'Snoozed until today at 12:00.', isTextDisplayOnly: true });
    const [write, rename] = calls as [[string, string, string], [string, string, string]];
    expect(calls).toHaveLength(2);
    expect(write[1]).toMatch(/^\/home\/u\/\.claude\/maws\/triage\/[0-9a-f-]{36}\.tmp$/);
    expect(rename).toEqual(['rename', write[1], write[1].replace(/tmp$/, 'json')]);
    expect(write[2]).toBe('{"v":1,"sessionId":"session-1","act":"snooze","until":"2026-12-22T03:00:00.000Z","at":"2026-12-22T01:00:00.000Z"}');
  });

  it('writes under CLAUDE_CONFIG_DIR where it is set', async () => {
    const { calls, run } = await harness({ env: { HOME: '/home/u', CLAUDE_CONFIG_DIR: '/elsewhere' } });
    expect(await run('complete')).toMatchObject({ text: 'Completed.' });
    expect(calls[0]![1]).toMatch(/^\/elsewhere\/maws\/triage\//);
    expect(JSON.parse(calls[0]![2] as string)).toEqual({ v: 1, sessionId: 'session-1', act: 'complete', until: null, at: '2026-12-22T01:00:00.000Z' });
  });

  it.each([
    ['', 'Snoozed until you wake it.'],
    ['tomorrow', 'Snoozed until tomorrow at 9:00.'],
    ['friday 5pm', 'Snoozed until Friday at 17:00.'],
    ['1w', 'Snoozed until Tuesday 29 December at 10:00.'],
    ['3w', 'Snoozed until Tuesday 12 January 2027 at 10:00.'],
  ])('says when "%s" is', async (args, text) => {
    expect(await (await harness()).run('snooze', args)).toMatchObject({ text });
  });

  it('changes nothing on a time it cannot read, or on words after /complete', async () => {
    const { calls, run } = await harness();
    expect(await run('snooze', 'soon')).toMatchObject({ text: `${unreadableWhen('soon')} Nothing changed.` });
    expect(await run('complete', 'the report')).toMatchObject({ text: '/complete takes nothing after it. Nothing changed.' });
    expect(calls).toEqual([]);
  });

  it('says so when the file cannot be handed over, and leaves no part of it', async () => {
    const { calls, run } = await harness({ fail: 'rename' });
    expect(await run('complete')).toMatchObject({ text: 'MAWS could not be told, so nothing changed: no room' });
    expect(calls.map(([name]) => name)).toEqual(['write', 'rename', 'remove']);
  });

  it('says the answer at once only while a turn of the main conversation runs, when the engine holds its row back', async () => {
    const { calls, fire, run } = await harness();
    const toasts = () => calls.filter(([name]) => name === 'toast');
    await fire('turn.start', { agentId: 'a1' });
    await run('complete');
    expect(toasts()).toEqual([]);
    await fire('turn.start', {});
    await fire('turn.complete', { agentId: 'a1' });
    await run('complete');
    expect(toasts()).toEqual([['toast', 'Completed.']]);
    await fire('turn.complete', {});
    await run('complete');
    expect(toasts()).toHaveLength(1);
  });
});
