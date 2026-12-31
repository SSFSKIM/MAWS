// A press's road while the site is out of reach (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M4):
// the same bytes are sent again for the minute the hub takes a press in, and never after it, a tab that slept through a
// wait included; then the page asks for it by its key. A miss there leaves the outcome unknown under the same key, and
// trying again sends the same bytes: no miss ever makes another press. A refusal is the press's answer and is not sent
// again. The hub here is a
// stand-in that the clock and the failures are scripted against; the real hub's answers are test/session.test.ts's.
import { describe, expect, it } from 'vitest';
import { generateSigningKey, STORE_CLOCK_MS, type CertifiedKey, type StorePressView } from 'org-protocol';
import { StoreRefused, StoreUnreachable, type StoreClient } from './client';
import { PressUnknown, pressing, RESEND_MS, type PressSession } from './press';

const MACHINE = 'm-0123456789abcdef';
const certified = { certificate: { v: 1, org: 'org-fleet', member: '0a1b2c3d4e5f60718293a4b5c6d7e8f9', key: 'k', from: '', until: '' }, assertion: {} } as unknown as CertifiedKey;
const session = async (): Promise<PressSession> => ({ member: certified.certificate.member, device: 'phone', key: await generateSigningKey(false), certified });
const act = { machine: MACHINE, kind: 'task', record: 't1', bound: null, lines: [{ v: 1, key: '0b0a0d00-0000-4000-8000-000000000001', act: 'done', task: 't1', revision: 1, text: '', wake: null }], bytes: [] };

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
      return { view: { fate: { key, state: 'waiting' }, kind: 'task', record: 't1', recorded: new Date(now).toISOString() }, made: sent.length === 1 };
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
    const recorded = scripted(() => down(), () => ({ fate: { key: 'x', state: 'waiting' }, kind: 'task', record: 't1', recorded: '' }) as StorePressView);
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
});

describe('a failure after a send went unanswered', () => {
  it('is unknown, never refused: a 401 at the lookup by key leaves it unknown, and trying again sends the same bytes under the same key', async () => {
    let lost = true;
    // Unanswered for its minute, then the session lost at the lookup by key; then the site answers again.
    const road = scripted(() => (lost ? down() : null), () => (lost ? new StoreRefused(401, 'no-session', 'ended') : down()));
    const acts = pressing({ client: road.client, session: await session(), now: road.now, wait: road.wait });
    const pressed = await acts.press(act);
    expect(pressed.sent).toBe('unknown');
    const key = pressed.sent === 'unknown' ? pressed.press : '';
    expect((JSON.parse(road.sent[0]) as { press: { key: string } }).press.key).toBe(key);
    expect(road.asked).toEqual([key]);
    const before = road.sent.length;
    lost = false;
    acts.again(key);
    await until(() => road.sent.length > before);
    expect(new Set(road.sent).size).toBe(1);
  });

  it('a refusal of a later send is unknown too: the first may have arrived', async () => {
    const road = scripted((n) => (n === 1 ? down() : new StoreRefused(401, 'no-session', 'ended')), () => down());
    await expect(pressing({ client: road.client, session: await session(), now: road.now, wait: road.wait }).pressAct(act)).rejects.toBeInstanceOf(PressUnknown);
    expect(road.sent).toHaveLength(2);
  });
});

describe('a press as a component’s host answers it', () => {
  it('is recorded under its key, told to the copy with its lines as it settled', async () => {
    const road = scripted(() => null, () => down());
    const told: unknown[] = [];
    const acts = pressing({ client: road.client, session: await session(), now: road.now, wait: road.wait, copy: { noteSent: (machine, sent) => void told.push({ machine, ...sent }) } });
    const pressed = await acts.press(act);
    expect(pressed).toEqual({ sent: 'recorded', press: (JSON.parse(road.sent[0]) as { press: { key: string } }).press.key });
    expect(told).toEqual([{ machine: MACHINE, key: (pressed as { press: string }).press, kind: 'task', record: 't1', lines: act.lines, arrival: 'recorded' }]);
  });

  it('is refused in the hub’s words, and sent nothing more', async () => {
    const road = scripted(() => new StoreRefused(422, 'press-refused', 'expired', 'not-proven', 'the certificate has ended'), () => down());
    const told: unknown[] = [];
    const acts = pressing({ client: road.client, session: await session(), now: road.now, wait: road.wait, copy: { noteSent: (_m, sent) => void told.push(sent) } });
    expect(await acts.press(act)).toEqual({ sent: 'no', message: 'the certificate has ended' });
    expect(road.sent).toHaveLength(1);
    expect(told).toEqual([]);
    const bare = scripted(() => new StoreRefused(409, 'unknown-bytes'), () => down());
    expect(await pressing({ client: bare.client, session: await session(), now: bare.now, wait: bare.wait }).press(act)).toEqual({ sent: 'no', message: 'unknown-bytes' });
  });

  it('of unknown arrival is told so, kept by its key, and sent again only by `again`, the same bytes', async () => {
    let hubTakes = false;
    const road = scripted(() => (hubTakes ? null : down()), () => new StoreRefused(404, 'not-found'));
    const told: Array<{ arrival: string; key: string }> = [];
    const acts = pressing({ client: road.client, session: await session(), now: road.now, wait: road.wait, copy: { noteSent: (_m, sent) => void told.push(sent) } });
    const pressed = await acts.press(act);
    expect(pressed.sent).toBe('unknown');
    const key = (pressed as { press: string }).press;
    expect(told).toMatchObject([{ key, arrival: 'unknown' }]);
    const before = road.sent.length;
    hubTakes = true;
    acts.again(key);
    acts.again(key); // one resend at a time
    await until(() => road.sent.length > before);
    expect(road.sent).toHaveLength(before + 1);
    expect(new Set(road.sent).size).toBe(1);
    acts.again('not-a-press-of-this-page');
    expect(road.sent).toHaveLength(before + 1);
  });
});

describe('a press and the session’s copy', () => {
  it('sends nothing where the session ended while the press was being signed, and is not sent', async () => {
    let running = true;
    const road = scripted(() => null, () => down());
    const acts = pressing({ client: road.client, session: await session(), copy: { live: () => running } });
    const pressing_ = acts.press(act);
    running = false; // the copy stops while the press is signed
    expect(await pressing_).toEqual({ sent: 'no', message: 'Signed out: nothing was sent.' });
    expect(road.sent).toEqual([]);
  });

  it('uploads nothing once the copy stopped, nor one asked for before it stopped and hashed after', async () => {
    let running = true;
    const uploaded: string[] = [];
    const client = { upload: async (_m: string, sha: string) => void uploaded.push(sha) } as unknown as StoreClient;
    const acts = pressing({ client, session: await session(), copy: { live: () => running } });
    await acts.upload('m-1', new Uint8Array([1]));
    expect(uploaded).toHaveLength(1);
    const late = acts.upload('m-1', new Uint8Array([2]));
    running = false; // signed out while the bytes are hashed
    await expect(late).rejects.toThrow('Signed out: nothing was sent.');
    await expect(acts.upload('m-1', new Uint8Array([3]))).rejects.toThrow('Signed out: nothing was sent.');
    expect(uploaded).toHaveLength(1);
  });

  it('forgets every kept retry when the copy stops', async () => {
    let running = true;
    let told = () => {};
    const copy = { live: () => running, subscribe: (changed: () => void) => ((told = changed), () => {}) };
    const road = scripted(() => down(), () => new StoreRefused(404, 'not-found'));
    const acts = pressing({ client: road.client, session: await session(), now: road.now, wait: road.wait, copy });
    const pressed = await acts.press(act);
    expect(pressed.sent).toBe('unknown');
    running = false;
    told();
    running = true; // a later copy of the same object would not bring it back
    const before = road.sent.length;
    acts.again((pressed as { press: string }).press);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(road.sent).toHaveLength(before);
  });

  it('is recorded whatever the copy’s listeners do with being told it', async () => {
    const road = scripted(() => null, () => down());
    const throwing = () => {
      throw new Error('a listener failed');
    };
    const acts = pressing({ client: road.client, session: await session(), now: road.now, wait: road.wait, copy: { noteFate: throwing, noteSent: throwing } });
    expect(await acts.press(act)).toMatchObject({ sent: 'recorded' });
    expect(road.sent).toHaveLength(1);
  });

  it('sends nothing once the copy stopped: a press is not sent, a resend in its wait stops, and `again` sends nothing more', async () => {
    let running = true;
    const copy = { live: () => running };
    const idle = scripted(() => null, () => down());
    running = false;
    expect(await pressing({ client: idle.client, session: await session(), copy }).press(act)).toEqual({ sent: 'no', message: 'Signed out: nothing was sent.' });
    expect(idle.sent).toEqual([]);

    running = true;
    const road = scripted(() => down(), () => new StoreRefused(404, 'not-found'));
    // The session ends during the first wait between sends.
    const acts = pressing({ client: road.client, session: await session(), now: road.now, copy, wait: async (ms) => ((running = false), road.wait(ms)) });
    const pressed = await acts.press(act);
    expect(pressed.sent).toBe('unknown');
    expect(road.sent).toHaveLength(1);
    expect(road.asked).toEqual([]);
    acts.again((pressed as { press: string }).press);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(road.sent).toHaveLength(1);
  });

  it('nobody waits for any more is not sent, and one that was is told as unknown at once, to be cancelled, and not sent again', async () => {
    const [closed, asking] = [new AbortController(), new AbortController()];
    closed.abort();
    const idle = scripted(() => null, () => down());
    expect(await pressing({ client: idle.client, session: await session() }).press({ ...act, until: closed.signal })).toMatchObject({ sent: 'no' });
    expect(idle.sent).toEqual([]);

    const road = scripted(() => down(), () => down());
    let resend = () => {};
    const wait = () => new Promise<void>((resolve) => (resend = resolve));
    const pressed = pressing({ client: road.client, session: await session(), now: road.now, wait }).press({ ...act, until: asking.signal });
    await until(() => road.sent.length === 1);
    asking.abort();
    expect(await pressed).toMatchObject({ sent: 'unknown', press: (JSON.parse(road.sent[0]!) as { press: { key: string } }).press.key });
    resend();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(road.sent).toHaveLength(1);
  });
});

async function until(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !ready(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  if (!ready()) throw new Error('never');
}

// The hosted store's H8 (T7; docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 4)
describe('a task’s press its machine would not read', () => {
  it('is refused before it is signed or written down: a Defer or a Move to Open that names no deferral', async () => {
    const road = scripted(() => null, () => down());
    const before: string[] = [];
    const acts = pressing({ client: road.client, session: await session(), now: road.now, wait: road.wait, before: async (key) => void before.push(key) });
    const line = { v: 1, key: '0b0a0d00-0000-4000-8000-000000000002', act: 'undefer', task: 't1' };
    const defer = { ...line, act: 'defer', revision: 1, text: '', until: null, wake: null };
    for (const naming of [line, defer]) expect(await acts.press({ ...act, lines: [naming] })).toEqual({ sent: 'no', message: 'The act does not say what it was pressed on: nothing was sent.' });
    expect([road.sent, before]).toEqual([[], []]);
    for (const naming of [line, defer]) expect(await acts.press({ ...act, lines: [{ ...naming, deferral: null }] })).toMatchObject({ sent: 'recorded' });
    expect([road.sent.length, before.length]).toEqual([2, 2]);
    // another kind's press is its own host's to make
    expect(await acts.press({ ...act, kind: 'question', record: 'any', lines: [{ key: 'line-0001' }] })).toMatchObject({ sent: 'recorded' });
  });
});
