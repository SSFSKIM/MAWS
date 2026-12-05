// A press's road while the site is out of reach (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M4):
// the same bytes are sent again for the minute the hub takes a press in, and never after it, a tab that slept through a
// wait included; then the page asks for it by its key. A miss there leaves the outcome unknown under the same key, and
// trying again sends the same bytes: no miss ever makes another press. A refusal is the press's answer and is not sent
// again. The hub here is a
// stand-in that the clock and the failures are scripted against; the real hub's answers are test/session.test.ts's.
import { describe, expect, it } from 'vitest';
import { generateSigningKey, STORE_CLOCK_MS, type CertifiedKey, type StorePressView } from 'org-protocol';
import type { FleetSession } from '../session/sign-in';
import { StoreRefused, StoreUnreachable, type StoreClient } from './client';
import { PressUnknown, pressing, RESEND_MS } from './press';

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

  it('past its minute is asked for by its key: one the hub holds is sent; a miss is unknown under the same key, never another press', async () => {
    const recorded = scripted(() => down(), () => ({ fate: { key: 'x', state: 'waiting' }, kind: 'task', record: 't-1', recorded: '' }) as StorePressView);
    const pressed = await pressing({ client: recorded.client, session: await session(), now: recorded.now, wait: recorded.wait }).pressAct(act);
    expect(recorded.asked).toEqual([pressed.key]);
    // Sent for the minute and no longer, and asked for only once it had passed.
    expect(recorded.sent.length).toBe(STORE_CLOCK_MS / RESEND_MS + 1);
    const signed = Date.parse((JSON.parse(recorded.sent[0]) as { press: { signed: string } }).press.signed);
    expect(recorded.now() - signed).toBeGreaterThan(STORE_CLOCK_MS);

    // Unanswered for the minute, then missed by its key, then the owner tries again: the hub, whose clock runs behind
    // the browser's, takes the same bytes.
    let hubTakes = false;
    const missed = scripted((n) => (hubTakes ? null : n > 0 ? down() : null), () => new StoreRefused(404, 'not-found'));
    const unknown = await pressing({ client: missed.client, session: await session(), now: missed.now, wait: missed.wait })
      .pressAct(act)
      .catch((error: unknown) => error);
    expect(unknown).toBeInstanceOf(PressUnknown);
    const { key, retry } = unknown as PressUnknown;
    expect(missed.asked).toEqual([key]);
    expect((JSON.parse(missed.sent[0]) as { press: { key: string } }).press.key).toBe(key);
    const before = missed.sent.length;
    hubTakes = true;
    expect(await retry()).toEqual({ key });
    expect(missed.sent).toHaveLength(before + 1);
    expect(new Set(missed.sent).size).toBe(1);
  });

  it('tried again once the hub calls it too old, and still not found by its key, stays unknown under its key', async () => {
    let tooOld = false;
    const road = scripted(() => (tooOld ? new StoreRefused(422, 'press-refused', undefined, 'too-old') : down()), () => new StoreRefused(404, 'not-found'));
    const first = (await pressing({ client: road.client, session: await session(), now: road.now, wait: road.wait })
      .pressAct(act)
      .catch((error: unknown) => error)) as PressUnknown;
    tooOld = true;
    const again = await first.retry().catch((error: unknown) => error);
    expect(again).toBeInstanceOf(PressUnknown);
    expect((again as PressUnknown).key).toBe(first.key);
    expect(new Set(road.sent).size).toBe(1);
    expect(road.asked).toEqual([first.key, first.key]);
  });

  it('sends nothing once a tab that slept through a wait wakes past its minute', async () => {
    const road = scripted(() => down(), () => new StoreRefused(404, 'not-found'));
    // The tab suspended in its first wait for ten minutes.
    const wait = async (ms: number) => road.wait(road.sent.length === 1 ? 600_000 : ms);
    await expect(pressing({ client: road.client, session: await session(), now: road.now, wait }).pressAct(act)).rejects.toBeInstanceOf(PressUnknown);
    expect(road.sent).toHaveLength(1);
  });

  it('refused is not sent again', async () => {
    const road = scripted(() => new StoreRefused(422, 'press-refused', 'expired', 'not-proven'), () => down());
    await expect(pressing({ client: road.client, session: await session(), now: road.now, wait: road.wait }).pressAct(act)).rejects.toMatchObject({ status: 422, refusal: 'not-proven' });
    expect(road.sent).toHaveLength(1);
    expect(road.asked).toEqual([]);
  });
});
