// routingFacts and paceLine (C11 execution document, Interfaces "Gateway", *Routing facts*; M4's pins and refresh tasks
// "the popover footer as C7 asked" and "the recorded route when it is unknown").
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { EngineSessionStatus } from '@shared/engine/status';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import type { AccountUsage, UsageSnapshot } from '@shared/usage/types';
import { loadScenario } from '../../../../test/support/scenario';
import { paceLine, paceRunsOutAt, routingFacts } from './routing-facts';

const ROOT = join(__dirname, '../../../..');
const scenario = loadScenario(join(ROOT, 'test/fixtures/shell/nine-sessions.json'));
const READY = 'app-7412a115' as AppSessionId; // routed, idle, live
const recordOf = (id: string): SessionRecord => scenario.sessions.find((r) => r.appId === id)!;
const statusOf = (id: string): EngineSessionStatus => scenario.engine.find((s) => s.appSessionId === id)!;
const record = recordOf(READY);
const routed: EngineSessionStatus = { ...statusOf(READY), gateway: { ...statusOf(READY).gateway, mode: 'gateway', verified: 'routed', baseUrl: 'http://127.0.0.1:8641' } };

const account = (uuid: string, email: string): AccountUsage => ({
  uuid, email, displayName: email, planLabel: 'Max', rateLimitTier: null, needsReauthentication: false, lastSeenActive: null, pinnedSessionCount: 0, credentialOwnership: null,
  windows: { fiveHour: null, sevenDay: null, scoped: [] },
});
const snapshot = (): UsageSnapshot => ({
  available: true, dataDir: '/x', readAt: '2026-09-29T07:36:17Z', error: null, drainTarget: 'u3', drainTargetIsManual: false,
  accounts: [account('u1', '1@example.test'), account('u3', '3@example.test')], pinsFor: {}, gateway: null, codex: null, activity: null,
});

describe('routingFacts names the account and the switch', () => {
  it('the drain target when the session is not pinned', () => {
    expect(routingFacts(record, routed, snapshot(), SETTINGS_DEFAULTS_V21, null).account).toEqual({ email: '3@example.test', why: 'routing' });
    expect(routingFacts(record, routed, null, SETTINGS_DEFAULTS_V21, null).account).toBeNull();
  });

  it('an unknown recorded route is never a routing fact: route unknown, the default named, both targets offered', () => {
    const unknown = { ...record, gateway: { ...record.gateway, routed: null } };
    expect(routingFacts(unknown, null, snapshot(), SETTINGS_DEFAULTS_V21, null)).toMatchObject({
      route: 'unknown',
      line: 'Route not recorded · a resume uses the default route', // P5 O7 M9: the machine's default, which the legacy field no longer names
      account: null,
      canSwitch: true,
      targets: ['gateway', 'direct', 'machine'],
    });
  });

  it('a stopped session that last ran on the machine’s own route says so, with what it reached then', () => {
    const kept = { ...record, gateway: { ...record.gateway, routed: false, route: 'machine' as const, observed: { kind: 'login' as const, baseUrl: null, login: 'Claude Max' } } };
    expect(routingFacts(kept, null, snapshot(), SETTINGS_DEFAULTS_V21, null)).toMatchObject({ route: 'direct', machine: true, line: 'Last ran on the machine’s own route · Anthropic login · Claude Max', targets: ['gateway', 'direct'] });
    const unverified = { ...record, gateway: { ...record.gateway, routed: null, route: 'machine' as const } };
    expect(routingFacts(unverified, null, snapshot(), SETTINGS_DEFAULTS_V21, null)).toMatchObject({ route: 'unknown', line: 'Last ran on the machine’s own route · not verified yet' });
  });
});

describe('paceLine warns when the window runs out before it resets', () => {
  const NOW = Date.parse('2026-09-29T07:36:17Z'); // two minutes after the fixture's newest reading
  // test/fixtures/claude-usage/history/2aca3c4b…jsonl: 3@example.test's newest weekly_all reading
  const weekly = { percent: 63, resetsAt: '2026-09-30T03:59:59Z', recordedAt: '2026-09-29T07:26:14Z' };

  it("3@example.test's weekly at 63 % with about 20 h left shows nothing", () => {
    expect(paceRunsOutAt(weekly, 'weekly', NOW)).toBeNull();
    expect(paceLine(weekly, 'weekly', NOW)).toBeNull();
  });

  it('a copy at 90 % with three days left names the weekday and hour it runs out', () => {
    const copy = { ...weekly, percent: 90, resetsAt: new Date(NOW + 3 * 86_400_000).toISOString() };
    const at = paceRunsOutAt(copy, 'weekly', NOW)!;
    // 96 h elapsed at 90 %: 10 % more takes 96 / 9 h
    expect(at).toBeCloseTo(NOW + (96 / 9) * 3_600_000, -3);
    // the weekday and the hour in English (Thu 2 PM), under the Korean system locale the suite runs in (P4 DL 4)
    const when = new Intl.DateTimeFormat('en-US', { weekday: 'short', hour: 'numeric' }).format(at).replace(/\s/g, ' ');
    expect(paceLine(copy, 'weekly', NOW)).toBe(`At this rate weekly runs out ${when}, before it resets`);
  });
});
