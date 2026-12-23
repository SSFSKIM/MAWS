// The client port's own rules (P5 O3-D M4; docs/doperpowers/plans/2026-10-29-p5-o3-d-cutover.md, Interfaces §E, D43(1),
// D44(1)): an ended ref is answered `noClient` for every effect and nothing is posted for it; a notification shown for a
// ref that ends is released. The same port behind the front and over a client's connection, with its deadlines and its
// client's departure, is src/mawsd/front-streams.test.ts's.
import { afterEach, describe, expect, it } from 'vitest';
import { endableClientRef } from '@shared/ipc/client';
import { createClientPort, type ClientPortRequest, type FrontClientPort, type PortTarget } from './client-port';

const ports: FrontClientPort[] = [];
afterEach(() => {
  for (const port of ports.splice(0)) port.close();
});

function lab() {
  const posted: ClientPortRequest[] = [];
  const target: PortTarget = { post: (request) => (posted.push(request), true) };
  const port = createClientPort({ route: (ref) => (ref === null ? null : { target, client: 'page' }), deadlineMs: 10_000, log: () => {} });
  ports.push(port);
  return { port, target, posted };
}

describe('the client port', () => {
  it('answers an ended ref noClient for every effect, posting nothing, while its connection lives', async () => {
    const { port, posted } = lab();
    const ref = endableClientRef('1/page');
    ref.end();
    expect(port.badge(ref, 2)).toEqual({ noClient: true });
    expect(port.focus(ref, 'bring')).toEqual({ noClient: true });
    expect(port.notify(ref, { title: 't', body: 'b', silent: false }, () => {})).toEqual({ noClient: true });
    expect(await port.reveal(ref, '/tmp/x')).toEqual({ noClient: true });
    expect(await port.pick(ref, { kind: 'file', multiple: false })).toEqual({ noClient: true });
    expect(posted).toEqual([]);
  });

  it('releases a notification whose ref ends: its later answers are refused and its close posts nothing', () => {
    const { port, target, posted } = lab();
    const ref = endableClientRef('1/page');
    const events: unknown[] = [];
    const handle = port.notify(ref, { title: 't', body: 'b', silent: false }, (event) => void events.push(event));
    expect(handle).toHaveProperty('close');
    const { id } = posted[0];
    ref.end();
    expect(() => port.answer(target, { id, answer: { kind: 'clicked' } })).toThrow(/no client port request/);
    (handle as { close(): void }).close();
    expect(posted).toHaveLength(1);
    expect(events).toEqual([]);
  });
});
