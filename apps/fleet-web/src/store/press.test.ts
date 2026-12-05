// A press's road while the site is out of reach (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M4):
// the same bytes are sent again for the minute the hub takes a press in, then the page asks for it by its key, and one
// the hub never recorded is told as not sent. A refusal is the press's answer and is not sent again. The hub here is a
// stand-in that the clock and the failures are scripted against; the real hub's answers are test/session.test.ts's.
import { describe, expect, it } from 'vitest';
import { generateSigningKey, STORE_CLOCK_MS, type CertifiedKey, type StorePressView } from 'org-protocol';
import type { FleetSession } from '../session/sign-in';
import { StoreRefused, StoreUnreachable, type StoreClient } from './client';
import { PressNotSent, pressing, RESEND_MS } from './press';

const MACHINE = 'm-0123456789abcdef';
const certified = { certificate: { v: 1, org: 'org-fleet', member: '0a1b2c3d4e5f60718293a4b5c6d7e8f9', key: 'k', from: '', until: '' }, assertion: {} } as unknown as CertifiedKey;
const session = async (): Promise<FleetSession> => ({ member: certified.certificate.member, device: 'phone', until: '', key: await generateSigningKey(false), certified });
const act = { machine: MACHINE, kind: 'task', record: 't-1', bound: null, lines: [{ key: 'line-0001', act: 'done' }], bytes: [] };

/** A clock the waits move, and a client whose `press` fails as `posting` says and whose `fate` answers `fate`. */
function scripted(posting: (n: number) => Error | null, fate: () => StorePressView | Error) {
  let now = Date.parse('2026-12-04T10:00:00.000Z');
  const sent: string[] = [];
  const asked: string[] = [];
  const client = {
    press: async (_ref: string, text: string) => {
      sent.push(text);
      const failure = posting(sent.length);
      if (failure) throw failure;
      const key = (JSON.parse(text) as { press: { key: string } }).press.key;
      return { view: { fate: { key, state: 'waiting' }, kind: 'task', record: 't-1', recorded: new Date(now).toISOString() }, made: sent.length === 1 };
    },
    fate: async (_ref: string, key: string) => {
      asked.push(key);
      const answer = fate();
      if (answer instanceof Error) throw answer;
      return answer;
    },
  } as unknown as StoreClient;
  return { client, sent, asked, now: () => now, wait: async (ms: number) => void (now += ms) };
}

const down = () => new StoreUnreachable('the site did not answer');

describe('a press while the site is out of reach', () => {
  it('is sent again, the same bytes, until the hub answers within its minute', async () => {
    const road = scripted((n) => (n < 4 ? down() : null), () => down());
    const acts = pressing({ client: road.client, session: await session(), now: road.now, wait: road.wait });
    const { key } = await acts.pressAct(act);
    expect(road.sent).toHaveLength(4);
    expect(new Set(road.sent).size).toBe(1);
    expect((JSON.parse(road.sent[0]) as { press: { key: string } }).press.key).toBe(key);
    expect(road.asked).toEqual([]);
  });

  it('past its minute is asked for by its key: one the hub recorded is sent, one it never did is told as not sent', async () => {
    const recorded = scripted(() => down(), () => ({ fate: { key: 'x', state: 'waiting' }, kind: 'task', record: 't-1', recorded: '' }) as StorePressView);
    const pressed = await pressing({ client: recorded.client, session: await session(), now: recorded.now, wait: recorded.wait }).pressAct(act);
    expect(recorded.asked).toEqual([pressed.key]);
    // Sent for the minute and no longer, and asked for only once it had passed.
    expect(recorded.sent.length).toBe(STORE_CLOCK_MS / RESEND_MS + 1);
    const signed = Date.parse((JSON.parse(recorded.sent[0]) as { press: { signed: string } }).press.signed);
    expect(recorded.now() - signed).toBeGreaterThan(STORE_CLOCK_MS);

    const lost = scripted(() => down(), () => new StoreRefused(404, 'not-found'));
    await expect(pressing({ client: lost.client, session: await session(), now: lost.now, wait: lost.wait }).pressAct(act)).rejects.toBeInstanceOf(PressNotSent);
  });

  it('refused is not sent again', async () => {
    const road = scripted(() => new StoreRefused(422, 'press-refused', 'expired', 'not-proven'), () => down());
    await expect(pressing({ client: road.client, session: await session(), now: road.now, wait: road.wait }).pressAct(act)).rejects.toMatchObject({ status: 422, refusal: 'not-proven' });
    expect(road.sent).toHaveLength(1);
    expect(road.asked).toEqual([]);
  });
});
