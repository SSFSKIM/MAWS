// The weekly successor's asking (P5 O8 M3, docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, M3's "The weekly
// successor" and Proves; Interfaces §K; Q6): due only when this device may sign, nothing is pending and the held head is
// a week old; Touch ID asked at the first focus while due, `lastAsked` written first, never twice a day; a notification
// an hour's check sends only while no window is focused, once a day, `lastNotified` written first.
//
// The signing store is the real one over a temporary profile's files and a commit queue, as the session composes it;
// the signer is a fake that records what it was asked and what the store held at that moment. No prompt, no
// notification and no window: focus, the focused window and `notify` are injected.
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { SignedOrgState } from '../../../apps/org-protocol/src/index.ts';
import { orgFiles, SIGNING_FILE, type OrgFiles, type SigningFile } from './files';
import type { Edit, OrgSigner, SignOutcome } from './signer';
import { createSigningStore, type SigningStore } from './signing-store';
import { formatShortDate } from '@shared/app/date-format';
import { startWeekly } from './weekly';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const START = Date.parse('2026-10-28T09:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();

const profiles: string[] = [];
const stops: Array<() => void> = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) stop();
  await Promise.all(profiles.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** Polls `check` until it holds, on the real clock (the weekly check's interval is shortened, never faked). */
async function until(check: () => boolean, what: string, ms = 2_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
const settle = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

type Asked = { edit: Edit; lastAsked: string | null; onDisk: string | null };

async function harness(options: { headAgeDays?: number; checkMs?: number } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'maws-weekly-'));
  profiles.push(dir);
  const base = orgFiles({ userData: dir, log: () => {} });
  expect(await base.ensure()).toEqual({ ok: true });
  /** Runs inside each signing.json write before it lands: a test holds the date's write open here. */
  const gates = { write: null as ((value: SigningFile) => Promise<void> | void) | null };
  const files: OrgFiles = {
    ...base,
    write: async (name, value) => {
      if (name === SIGNING_FILE) await gates.write?.(value as SigningFile);
      return base.write(name, value);
    },
  };
  let commits: Promise<unknown> = Promise.resolve();
  const commit = <T>(body: () => Promise<T>): Promise<T> => {
    const turn = commits.then(body);
    commits = turn.catch(() => {});
    return turn;
  };
  const registration: { signing?: true } = {};
  const store: SigningStore = await createSigningStore({ files, commit, registration: () => registration, markRegistration: async () => void (registration.signing = true) });
  const disk = (): SigningFile | null => {
    try {
      return JSON.parse(readFileSync(join(dir, 'org', SIGNING_FILE), 'utf8')) as SigningFile;
    } catch {
      return null;
    }
  };

  const clock = { now: START };
  const head = { issued: iso(START - (options.headAgeDays ?? 9) * DAY) };
  const asked: Asked[] = [];
  const notes: Array<{ text: string; lastNotified: string | null }> = [];
  const focus = new Set<() => void>();
  const signerListeners = new Set<() => void>();
  const t = {
    dir,
    clock,
    head,
    store,
    disk,
    asked,
    notes,
    focused: false,
    maySign: true,
    root: true,
    hub: 'following' as 'following' | 'away' | 'ended',
    pending: null as ReturnType<OrgSigner['pending']>,
    answer: { ok: false, reason: 'cancelled' } as SignOutcome,
    /** Runs while the person is asked, before the answer. */
    during: null as (() => Promise<void>) | null,
    /** Runs in the signer before its gate (its settle, the hub's chain read, the checks). */
    before: null as (() => Promise<void>) | null,
    gates,
    /** Signs that have ended, asked or not: an ask's gate, the date's write and its taking back are behind each. */
    ended: 0,
    focus: () => [...focus].forEach((listener) => listener()),
  };
  const signer: Pick<OrgSigner, 'isRoot' | 'maySign' | 'pending' | 'sign' | 'onChanged'> = {
    isRoot: () => t.root,
    maySign: () => t.maySign,
    pending: () => t.pending,
    // As the signer does: everything before Touch ID, then the caller's gate right before it; a closed gate asks nothing.
    async sign(edit, options) {
      try {
        await t.before?.();
        if (options?.beforePrompt !== undefined && !(await options.beforePrompt())) return { ok: false, reason: 'cancelled', detail: 'not asked' };
        const file = store.get();
        asked.push({ edit, lastAsked: file === 'damaged' ? null : file.lastAsked, onDisk: disk()?.lastAsked ?? null });
        await t.during?.();
        return t.answer;
      } finally {
        t.ended++;
      }
    },
    onChanged(listener) {
      signerListeners.add(listener);
      return () => void signerListeners.delete(listener);
    },
  };
  const weekly = startWeekly({
    signer,
    hub: () => t.hub,
    head: () => ({ state: { version: 4, issued: head.issued } }) as unknown as SignedOrgState,
    store,
    focused: () => t.focused,
    onFocus(listener) {
      focus.add(listener);
      return () => void focus.delete(listener);
    },
    notify(text) {
      const file = disk();
      notes.push({ text, lastNotified: file?.lastNotified ?? null });
    },
    timing: { WEEKLY_CHECK_MS: options.checkMs ?? 10 },
    now: () => clock.now,
    log: () => {},
  });
  stops.push(() => weekly.close());
  return { ...t, weekly, t, focusListeners: focus };
}

describe('due', () => {
  it('only while this device may sign, nothing is pending, and the held head is at least seven days old', async () => {
    const h = await harness({ headAgeDays: 7 });
    expect(h.weekly.due()).toBe(true);
    expect(h.weekly.ageDays()).toBe(7);

    h.head.issued = iso(START - 7 * DAY + 1);
    expect(h.weekly.due()).toBe(false);
    expect(h.weekly.ageDays()).toBe(6);

    h.head.issued = iso(START - 12 * DAY);
    expect(h.weekly.due()).toBe(true);
    h.t.maySign = false; // not a root, unmarked, or signing.json damaged: the signer's word
    expect(h.weekly.due()).toBe(false);
    h.t.maySign = true;
    h.t.pending = { version: 5, exposed: true, fork: false, hash: 'pending-5', refused: null, unsent: null };
    expect(h.weekly.due()).toBe(false);
    h.t.pending = null;
    expect(h.weekly.due()).toBe(true);
  });
});

describe('asking at a focus', () => {
  it('asks once at the first focus while due, `lastAsked` written to disk before Touch ID asks', async () => {
    const h = await harness();
    h.t.focused = true;
    expect(h.disk()).toBeNull();
    h.focus();
    await until(() => h.asked.length === 1, 'the ask');
    expect(h.asked[0].edit.summary).toBe('re-sign the org state (no change)');
    expect(h.asked[0].lastAsked).toBe(iso(START));
    expect(h.asked[0].onDisk).toBe(iso(START));
  });

  it('does not ask again at a second focus the same day, and asks again a day later', async () => {
    const h = await harness();
    h.t.focused = true;
    h.focus();
    await until(() => h.asked.length === 1, 'the first ask');
    h.clock.now = START + 23 * HOUR;
    h.focus();
    await settle();
    expect(h.asked).toHaveLength(1);
    h.clock.now = START + DAY;
    h.focus();
    await until(() => h.asked.length === 2, 'the next day’s ask');
    expect(h.disk()?.lastAsked).toBe(iso(START + DAY));
  });

  it('neither asks nor writes anything at a focus while not due', async () => {
    const h = await harness({ headAgeDays: 3 });
    h.t.focused = true;
    h.focus();
    h.t.maySign = false;
    h.head.issued = iso(START - 9 * DAY);
    h.focus();
    await settle();
    expect(h.asked).toEqual([]);
    expect(h.disk()).toBeNull();
  });
});

type Harness = Awaited<ReturnType<typeof harness>>;

/** Holds the next signing.json write that `which` matches, before it lands: `held` once it is held, then `release()`. */
function holdWrite(h: Harness, which: (value: SigningFile) => boolean): { held: Promise<void>; release(): void } {
  let release!: () => void;
  let holding!: () => void;
  const held = new Promise<void>((resolve) => (holding = resolve));
  h.t.gates.write = (value) => {
    if (!which(value)) return;
    h.t.gates.write = null;
    return new Promise<void>((resolve) => ((release = resolve), holding()));
  };
  return { held, release: () => release() };
}

describe('focus at the moment Touch ID would ask', () => {
  it('asks nothing when no window is in front by then, and the day stays unspent for the next focus', async () => {
    const h = await harness();
    h.t.focused = true;
    // The signer's reads before Touch ID (its settle, the hub's chain) are held open; the person switches apps meanwhile.
    let release!: () => void;
    let holding!: () => void;
    const held = new Promise<void>((resolve) => (holding = resolve));
    h.t.before = () => new Promise<void>((resolve) => ((release = resolve), holding()));
    h.focus();
    await held;
    h.t.focused = false;
    release();
    await until(() => h.t.ended === 1, 'the ask to end');
    expect(h.asked).toEqual([]);
    expect(h.disk()?.lastAsked ?? null).toBeNull();

    h.t.before = null;
    h.t.focused = true;
    h.focus();
    await until(() => h.asked.length === 1, 'the ask at the next focus');
    expect(h.asked[0].onDisk).toBe(iso(START));
  });

  it('focus lost while `lastAsked` is written: the date is taken back and nothing is asked', async () => {
    const h = await harness();
    h.t.focused = true;
    const claim = holdWrite(h, (value) => value.lastAsked !== null);
    h.focus();
    await claim.held;
    h.t.focused = false;
    claim.release();
    // The ask ends once the date is back on disk, however many writes the queue holds before that one (the hourly
    // check's `lastNotified`, here every 10 ms, among them).
    await until(() => h.t.ended === 1, 'the ask to end');
    expect(h.asked).toEqual([]);
    expect(h.disk()?.lastAsked ?? null).toBeNull();

    h.t.focused = true;
    h.focus();
    await until(() => h.asked.length === 1, 'the ask at the next focus');
  });

  it('focus back while the date is being taken back: that focus asks, once the day is unspent again', async () => {
    const h = await harness({ checkMs: 3_600_000 });
    h.t.focused = true;
    const claim = holdWrite(h, (value) => value.lastAsked !== null);
    h.focus();
    await claim.held;
    h.t.focused = false;
    const takeBack = holdWrite(h, (value) => value.lastAsked === null);
    claim.release();
    await takeBack.held;
    // The person is back before the ask that lost them has ended.
    h.t.focused = true;
    h.focus();
    takeBack.release();
    await until(() => h.asked.length === 1, 'the ask at the focus that came back');
    expect(h.asked[0].onDisk).toBe(iso(START));
  });
});

describe('the notification', () => {
  it('goes out on the hourly check only while no window is focused, once a day, `lastNotified` written first', async () => {
    const h = await harness({ headAgeDays: 9 });
    h.t.focused = true;
    await settle();
    expect(h.notes).toEqual([]);

    h.t.focused = false;
    await until(() => h.notes.length === 1, 'the notification');
    expect(h.notes[0]).toEqual({ text: 'The org state is 9 days old. MAWS will ask for Touch ID when you next open it.', lastNotified: iso(START) });
    await settle();
    expect(h.notes).toHaveLength(1);

    h.clock.now = START + DAY;
    await until(() => h.notes.length === 2, 'the next day’s notification');
    expect(h.notes[1].text).toBe('The org state is 10 days old. MAWS will ask for Touch ID when you next open it.');
    // The notification never asks: Touch ID waits for a focus.
    expect(h.asked).toEqual([]);
  });

  it('is not sent while not due', async () => {
    const h = await harness({ headAgeDays: 6 });
    await settle();
    expect(h.notes).toEqual([]);
  });
});

// Board ticket 1331: a sign-in that lapsed stopped the re-sign with no word, and every remote act 30 days later.
describe('the warning', () => {
  const STOPS = iso(START + 21 * DAY); // a head nine days old, and the 30-day backstop
  const waiting = { version: 5, exposed: true, fork: false, hash: 'pending-5', refused: null, unsent: null };

  it('a lapsed sign-in on the Mac that signs: no Touch ID for a state that could not be sent, and the notification names it', async () => {
    const h = await harness({ headAgeDays: 9 });
    h.t.hub = 'ended';
    expect(h.weekly.warning()).toEqual({ why: 'sign-in', stops: STOPS });
    expect(h.weekly.due()).toBe(false);
    await until(() => h.notes.length === 1, 'the notification');
    expect(h.notes[0].text).toBe(`Your org sign-in expired. Remote requests stop on ${formatShortDate(Date.parse(STOPS), START)}.`);
    h.t.focused = true;
    h.focus();
    await settle();
    expect(h.asked).toEqual([]);

    // Signed in again: the weekly asking goes on by itself, and nothing more is said.
    h.t.hub = 'following';
    expect(h.weekly.warning()).toBeNull();
    h.focus();
    await until(() => h.asked.length === 1, 'the ask');
  });

  it('a sign-in found over by the signer\'s own reads asks for no fingerprint, and the day stays unspent', async () => {
    const h = await harness({ headAgeDays: 9 });
    h.t.focused = true;
    h.t.before = async () => void (h.t.hub = 'ended');
    h.focus();
    await until(() => h.t.ended === 1, 'the ask to end');
    expect(h.asked).toEqual([]);
    expect(h.disk()?.lastAsked ?? null).toBeNull();
  });

  it('a signed state on its way is not reported; one two checks found is', async () => {
    const h = await harness({ headAgeDays: 9 });
    h.t.focused = true;
    h.t.pending = waiting;
    expect(h.weekly.warning()).toBeNull();
    h.t.hub = 'away'; // the hub refusing this member, or not reached: the state is as unsent
    await until(() => h.weekly.warning() !== null, 'the warning');
    expect(h.weekly.warning()).toEqual({ why: 'unsent', stops: STOPS });
    h.t.pending = null;
    expect(h.weekly.warning()).toBeNull();
  });

  it('says nothing while the weekly re-sign works, and after three weeks warns whatever the cause, on a Mac that does not sign too', async () => {
    const h = await harness({ headAgeDays: 6 });
    h.t.hub = 'ended';
    expect(h.weekly.warning()).toBeNull();
    h.t.hub = 'following';
    h.head.issued = iso(START - 20 * DAY);
    expect(h.weekly.warning()).toBeNull();
    h.head.issued = iso(START - 21 * DAY);
    expect(h.weekly.warning()?.why).toBe('unsigned');
    h.t.root = false;
    expect(h.weekly.warning()?.why).toBe('elsewhere');
    h.t.hub = 'away'; // the head it holds may no longer be the org's
    expect(h.weekly.warning()).toBeNull();
  });
});

describe('changes and the end', () => {
  it('tells listeners when it turns due, and stops checking and listening at close', async () => {
    const h = await harness({ headAgeDays: 6 });
    h.t.focused = true;
    let told = 0;
    h.weekly.onChanged(() => told++);
    h.clock.now = START + DAY;
    await until(() => told === 1, 'the change to due');
    expect(h.weekly.due()).toBe(true);

    await h.weekly.close();
    expect(h.focusListeners.size).toBe(0);
    h.t.focused = false;
    await settle();
    expect(h.notes).toEqual([]);
  });
});
