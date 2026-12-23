// C10's `session.start` as the route switch calls it (C11 execution document, Interfaces "Gateway", *The switch*; M4
// refresh task "the switch's failure and the queue"): a `session.setup` failure after `starting` is heard for its session
// only (the start itself and its refusals: switch-route.test.ts).
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { loadScenario } from '../../../../test/support/scenario';
import { createWidgetBackend } from '../../../../test/support/widget-backend';
import { at } from '../../../../test/support/machine';
import { createClient } from '../ipc/client';
import { sessionStartOver } from './session-start';

const ROOT = join(__dirname, '../../../..');
// P5 O6 M2: the backend is main (bare `READY`, `OTHER`); the switch runs on the page's client over it, with the page's ids.
const READY = 'app-7412a115' as AppSessionId;
const OTHER = 'app-bdb23713' as AppSessionId;
const PAGE_READY = at(READY);
const HEALTH = { url: 'http://127.0.0.1:8641', ok: false, status: null, latencyMs: null, checkedAt: '2026-09-29T12:00:00.000Z', error: 'ECONNREFUSED' };
const KEPT = { worktree: null, record: 'kept' as const, transcript: 'kept' as const };

function setup() {
  const { engine, sessions } = loadScenario(join(ROOT, 'test/fixtures/shell/nine-sessions.json'));
  const backend = createWidgetBackend({ root: ROOT, statuses: engine, records: sessions });
  return { backend, start: sessionStartOver(createClient(() => backend.bridge())) };
}

describe("the route switch's start over C10's session.start", () => {
  it("hears a setup failure for its session only, in words, until unsubscribed", () => {
    const { backend, start } = setup();
    const heard = vi.fn();
    const off = start.onSetupFailure(PAGE_READY, heard);
    backend.emitSetup({ appSessionId: OTHER, phase: 'failed', detail: null, outcome: { kind: 'error', message: 'not mine', resources: KEPT } });
    backend.emitSetup({ appSessionId: READY, phase: 'launching', detail: 'Starting', outcome: null });
    backend.emitSetup({ appSessionId: READY, phase: 'failed', detail: null, outcome: { kind: 'relay_unreachable', health: HEALTH } });
    backend.emitSetup({ appSessionId: READY, phase: 'failed', detail: null, outcome: { kind: 'held', holder: { kind: 'background_job', pid: null, jobId: 'e6dcd828' }, attach: null } });
    backend.emitSetup({ appSessionId: READY, phase: 'failed', detail: null, outcome: { kind: 'error', message: 'the engine exited', resources: KEPT } });
    expect(heard.mock.calls.map((c) => c[0])).toEqual(['The relay was unreachable', 'Held by bg · e6dcd828', 'the engine exited']);
    off();
    backend.emitSetup({ appSessionId: READY, phase: 'failed', detail: null, outcome: { kind: 'error', message: 'later', resources: KEPT } });
    expect(heard).toHaveBeenCalledTimes(3);
  });
});
