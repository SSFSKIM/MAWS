// C11's part of C10's relay card (C11 execution document, Interfaces "Gateway", *The launch policy*; M4 refresh task
// "the relay policy in C10's card"; Ask of C10 (7)): Run direct on a gateway model first asks for a Claude model, which a
// record's resume takes as the start's overrides (the card itself, the policy and an intent's patch:
// ../sessions/cards.test.tsx).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandName, PreloadBridge } from '@shared/ipc/schema';
import { useSetup } from '../sessions/store';
import { useSessions } from '../stores/sessions'; // P2-A
import { record } from '../../../../test/support/builders'; // P2-A
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import { intent, MESSAGE } from '../test-support/setup-intents';
import { runDirect } from './relay-card';

// P5 O6 M2: the page holds `ID` (an address); the fake `window.maws`, standing for main, is asked and answers with `BARE`.
const BARE = intent().appSessionId as AppSessionId;
const ID = at(BARE);
let calls: { name: CommandName; input: unknown }[];

beforeEach(() => {
  calls = [];
  window.maws = {
    invoke: vi.fn(async (name: CommandName, input: unknown) => {
      calls.push({ name, input });
      if (name === 'session.start') return { ok: true, value: { status: 'starting', appSessionId: BARE } };
      if (name === 'session.acquire') return { ok: true, value: { status: 'ready', appSessionId: BARE, launched: true, joined: false } }; // P2-A: a record's card
      return { ok: false, error: { code: 'internal', message: `unexpected ${name}` } };
    }),
    on: () => () => {},
    pathForFile: () => '',
    localMachine: TEST_MACHINE,
  } as unknown as PreloadBridge;
});
afterEach(() => {
  useSetup.setState({ intents: new Map(), cards: new Map(), invoking: new Set(), phases: new Map() });
  useSessions.setState({ records: new Map() }); // P2-A
  delete (window as { maws?: PreloadBridge }).maws;
});

describe('Run direct', () => {
  it('on a Claude model starts direct at once, asking nothing', async () => {
    const pick = vi.fn();
    await runDirect(ID, MESSAGE, false, pick);
    expect(pick).not.toHaveBeenCalled();
    expect(calls).toEqual([{ name: 'session.start', input: { appSessionId: BARE, message: null, options: { gateway: 'direct' } } }]);
  });

  // P2-A: a record's card continuation is an acquisition with the owner's choice as its options
  it("on a gateway model, a record's resume passes the choice as the acquisition's overrides (no effort key when the model admits the current one)", async () => {
    useSessions.setState({ records: new Map([[ID, record(ID)]]) });
    await runDirect(ID, null, true, async () => ({ model: 'sonnet', effort: null }));
    expect(calls).toEqual([{ name: 'session.acquire', input: { appSessionId: BARE, reason: 'resume', options: { gateway: 'direct', model: 'sonnet' } } }]);
  });

  // P2-A (M1's re-review): the card dismissed or replaced while the model pick was open ends the wait
  it('a choice made after its card went starts nothing', async () => {
    useSetup.setState({ intents: new Map([[ID, intent({ appSessionId: ID, model: 'claude/astra' })]]) });
    await runDirect(ID, MESSAGE, true, async () => ({ model: 'sonnet', effort: null }), () => false);
    expect(calls).toEqual([]);
  });
});
