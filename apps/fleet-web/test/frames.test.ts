// The frame host's Worker on workerd (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M2; acceptance
// 8's host): one document for one deployment, under the frame's policy and framed by the site alone. The hand-off itself
// is the browser's (e2e/frames.spec.ts) and its two halves' suites (worker/frames.test.ts, src/frames/tickets.test.ts).
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { startLocalHub, type LocalHub } from '../../desk-hub/test/support/local';
import { frameDocument } from '../worker/frames';
import { SEALED_FRAME_POLICY } from '../../../src/shared/sealed-frame/policy';
import { frameHeaders } from '../worker/policy';
import { FRAMES_ORIGIN, fleetSiblings, SITE_ORIGIN } from './support/site';

let hub: LocalHub;
beforeAll(async () => {
  hub = await startLocalHub({ siblings: fleetSiblings(inject('fleetScripts')) });
});
afterAll(async () => {
  await hub?.close();
});

describe('the frame host', () => {
  it('answers GET / with the deployment’s one document, under the frame’s policy framed by the site alone', async () => {
    const answer = (await hub.mf().dispatchFetch(`${FRAMES_ORIGIN}/`, { redirect: 'manual' })) as unknown as Response;
    expect(answer.status).toBe(200);
    expect(await answer.text()).toBe(frameDocument(SITE_ORIGIN));
    const headers = Object.fromEntries(answer.headers);
    for (const [name, value] of Object.entries(frameHeaders(SITE_ORIGIN))) expect(headers[name.toLowerCase()], name).toBe(value);
    expect(headers['content-security-policy']).toBe(`${SEALED_FRAME_POLICY}; frame-ancestors ${SITE_ORIGIN}`);
    expect(headers['content-security-policy']).toMatch(/^sandbox allow-scripts;/);
    expect(headers['x-frame-options']).toBeUndefined();
    expect(frameDocument(SITE_ORIGIN)).toContain(JSON.stringify(SITE_ORIGIN));
  });
});
