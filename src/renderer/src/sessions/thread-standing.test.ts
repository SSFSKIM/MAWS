// The tab's guard (the Peers spec, docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §9; M3's "the tab's guard"):
// the window's command client, made over a bridge that answers by command, with the guard connected as App.tsx connects
// it; the composer's send (`sendHumanPrompt`) and the route switch's `session.start` go through it as they do in the app.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandName, PreloadBridge } from '@shared/ipc/schema';
import { bareOf } from '@shared/machine/address';
import { record, status } from '../../../../test/support/builders';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import { LAUNCHES } from '../app/supervisor-notices';
import { sendHumanPrompt } from '../composer/submit/send-human-prompt';
import { createClient } from '../ipc/client';
import { useSessions } from '../stores/sessions';
import { connectThreadStanding, LAUNCH_RULES, markThread, resetThreadStanding, STANDING_COPY, useThreadStanding } from './thread-standing';

const HELPER = at('app-helper' as AppSessionId);
const OTHER = at('app-other' as AppSessionId);

// A preload bridge answering each command by its name; `peers.standing` with what main would say, or a failure.
function bridge(standing: () => string | null) {
  const sent: { name: string; input: unknown }[] = [];
  const answers: Partial<Record<CommandName, (input: unknown) => unknown>> = {
    'peers.standing': () => {
      const said = standing();
      return said === null ? { ok: false, error: { code: 'internal', message: 'main lost the read' } } : { ok: true, value: { standing: said } };
    },
    'session.acquire': (input) => ({ ok: true, value: { status: 'ready', appSessionId: (input as { appSessionId: string }).appSessionId, launched: true, joined: false } }),
    'session.send': () => ({ ok: true, value: { disposition: 'sent', queueId: 'q1', messageUuid: null } }),
    'session.start': () => ({ ok: true, value: undefined }),
  };
  const raw = {
    localMachine: TEST_MACHINE,
    invoke: vi.fn(async (name: CommandName, input: unknown) => {
      sent.push({ name, input });
      return answers[name]?.(input) ?? { ok: true, value: undefined };
    }),
    on: () => () => {},
  } as unknown as PreloadBridge;
  const client = createClient(() => raw);
  return { client, sent: (name: string) => sent.filter((call) => call.name === name).map((call) => call.input) };
}

let off: () => void;
beforeEach(() => {
  resetThreadStanding();
  useSessions.setState({ records: new Map([[HELPER, record(HELPER, { holder: { kind: 'none' } })], [OTHER, record(OTHER, { holder: { kind: 'none' } })]]), engine: new Map(), digests: new Map() });
  off = connectThreadStanding();
});
afterEach(() => off());

describe('the tab’s guard', () => {
  it('refuses a send to an ended peer and starts no engine, and the tab knows it ended', async () => {
    markThread(HELPER, 'ended');
    const { client, sent } = bridge(() => 'ended');
    await expect(sendHumanPrompt(HELPER, 'carry on', { origin: 'composer' }, client)).rejects.toThrow(STANDING_COPY.ended);
    expect(sent('session.acquire')).toEqual([]);
    expect(sent('session.send')).toEqual([]);
    expect(sent('peers.standing')).toEqual([{ appSessionId: bareOf(HELPER) }]);
    expect(useThreadStanding.getState().known.get(HELPER)).toBe('ended');
  });

  it('lets a stopped thread’s send acquire it: the tab’s hand-off', async () => {
    markThread(HELPER, 'stopped');
    const { client, sent } = bridge(() => 'stopped');
    expect(await sendHumanPrompt(HELPER, 'carry on', { origin: 'composer' }, client)).toMatchObject({ disposition: 'sent', started: true });
    expect(sent('session.acquire')).toEqual([{ appSessionId: bareOf(HELPER), reason: 'send' }]);
  });

  it('refuses a peer retired a moment before the send, though Peers last read it stopped, by main’s read made for the ask', async () => {
    markThread(HELPER, 'stopped'); // what the kept listing said, under ten seconds old
    const { client, sent } = bridge(() => 'ended'); // main's fresh read: retired since
    await expect(sendHumanPrompt(HELPER, 'carry on', { origin: 'composer' }, client)).rejects.toThrow(STANDING_COPY.ended);
    expect(sent('session.acquire')).toEqual([]);
  });

  it('refuses a route switch from an ended peer’s tab, and starts no engine', async () => {
    markThread(HELPER, 'ended');
    const { client, sent } = bridge(() => 'ended');
    const result = await client.invoke('session.start', { appSessionId: HELPER } as never);
    expect(result).toMatchObject({ ok: false, error: { message: STANDING_COPY.ended } });
    expect(sent('session.start')).toEqual([]);
  });

  it('refuses a marked session’s start when its standing could not be read', async () => {
    markThread(HELPER, 'stopped');
    const failed = bridge(() => null);
    await expect(sendHumanPrompt(HELPER, 'carry on', { origin: 'composer' }, failed.client)).rejects.toThrow(STANDING_COPY.unknown);
    const unread = bridge(() => 'unknown');
    await expect(sendHumanPrompt(HELPER, 'carry on', { origin: 'composer' }, unread.client)).rejects.toThrow(STANDING_COPY.unknown);
    expect([...failed.sent('session.acquire'), ...unread.sent('session.acquire')]).toEqual([]);
  });

  it('asks nothing for an unmarked session, or a marked one whose process runs', async () => {
    const { client, sent } = bridge(() => 'ended');
    expect(await sendHumanPrompt(OTHER, 'carry on', { origin: 'composer' }, client)).toMatchObject({ disposition: 'sent' });
    markThread(HELPER, 'ended');
    useSessions.getState().applyStatus({ appSessionId: HELPER, status: status(HELPER, { process: 'starting' }) }, TEST_MACHINE);
    expect(await client.invoke('session.acquire', { appSessionId: HELPER, reason: 'send' })).toMatchObject({ ok: true });
    useSessions.setState({ engine: new Map(), records: new Map([[HELPER, record(HELPER, { holder: { kind: 'terminal', pid: 1, tty: null } as never })]]) });
    await client.invoke('session.takeOver', { appSessionId: HELPER, holder: { kind: 'terminal' } } as never);
    expect(sent('session.takeOver')).toHaveLength(1); // sent, whatever it answers
    expect(sent('peers.standing')).toEqual([]);
  });

  // A send or a steer resumes a session only on another machine, in main, at the act's turn behind the sends before it:
  // what the window sees when it sends (a process running) may be gone by then. So the rule goes with the act, for main
  // to judge at the resume itself, whatever the window last saw, and the window asks nothing first.
  it('sends a marked session’s sends and steers with the standing rule for main’s resume, asking nothing, whatever runs now', async () => {
    markThread(HELPER, 'live');
    useSessions.getState().applyStatus({ appSessionId: HELPER, status: status(HELPER, { process: 'ready' }) }, TEST_MACHINE);
    const { client, sent } = bridge(() => 'ended');
    await client.invoke('session.steer', { appSessionId: HELPER, content: 'next', priority: 'next' });
    useSessions.setState({ engine: new Map() });
    await client.invoke('session.send', { appSessionId: HELPER, content: 'again' });
    expect(sent('session.steer')).toEqual([{ appSessionId: bareOf(HELPER), content: 'next', priority: 'next', resume: 'standing' }]);
    expect(sent('session.send')).toEqual([{ appSessionId: bareOf(HELPER), content: 'again', resume: 'standing' }]);
    expect(sent('peers.standing')).toEqual([]);
  });

  it('leaves the panel’s rule (never) as it is, and an unmarked session’s send bare', async () => {
    markThread(HELPER, 'live');
    const { client, sent } = bridge(() => 'live');
    await client.invoke('session.send', { appSessionId: HELPER, content: 'hi', resume: 'never' });
    await client.invoke('session.send', { appSessionId: OTHER, content: 'hi' });
    expect(sent('session.send')).toEqual([
      { appSessionId: bareOf(HELPER), content: 'hi', resume: 'never' },
      { appSessionId: bareOf(OTHER), content: 'hi' },
    ]);
  });

  it('draws Ended once main refuses a resume because the thread ended', async () => {
    markThread(HELPER, 'stopped');
    const failing = createClient(() => ({ localMachine: TEST_MACHINE, invoke: async () => ({ ok: false, error: { code: 'internal', message: STANDING_COPY.ended, issues: { standing: 'ended' } } }), on: () => () => {} }) as unknown as PreloadBridge);
    expect(await failing.invoke('session.send', { appSessionId: HELPER, content: 'hi' })).toMatchObject({ ok: false, error: { message: STANDING_COPY.ended } });
    expect(useThreadStanding.getState().known.get(HELPER)).toBe('ended');
  });

  it('names every launching command the renderer lists as guarded, judged at main’s resume, or exempt, with its reason', () => {
    for (const name of LAUNCHES) {
      const rule = LAUNCH_RULES[name];
      expect(rule === 'guarded' || rule === 'at-resume' || (typeof rule === 'object' && rule.exempt.length > 0), name).toBe(true);
    }
    expect(LAUNCH_RULES['session.fork']).toEqual({ exempt: expect.any(String) });
    expect(LAUNCH_RULES['session.steer']).toBe('at-resume');
  });
});
