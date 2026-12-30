// The table of the look (docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md, "A silent machine that is linked over SSH"),
// a row of it for each state of a machine that ./service.fake.ts plays.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Identity } from '../ssh-add/types';
import { lookAt, sshFound } from './look';
import { fakeService, KEY, OLD, OLD_SHA, REF, type FakeService } from './service.fake';

let host: FakeService;
afterEach(() => host?.clean());
const APP: Identity = { sha: 'a'.repeat(40), order: 200 };
const SAME: Identity = { sha: OLD_SHA, order: 100 };
let at = 0;
const clock = { now: () => at, sleep: async (ms: number) => void (at += ms) };
const look = (app: Identity | null = SAME) => lookAt(host.session(), { ref: REF, keys: [KEY], app }, clock);
const BUILD = { version: '0.25.0', commit: '0123456789ab' };

describe('the look', () => {
  it.each<[string, (h: FakeService) => void, object, string | null]>([
    ['another machine', (h) => writeFileSync(join(h.profile, 'machine.json'), JSON.stringify({ ref: 'AnotherMachine00000000' })), { is: 'another', what: 'ref' }, null],
    ['a machine with no MAWS on it', (h) => rmSync(join(h.profile, 'machine.json')), { is: 'another', what: 'ref' }, null],
    ['the same ref with another key, running', (h) => (h.key('key-of-later'), h.runs()), { is: 'another', what: 'key' }, null],
    ['the same ref with another key, stopped', (h) => h.key('key-of-later'), { is: 'another', what: 'key' }, null],
    ['a key that can’t be read', (h) => h.key(''), { is: 'untold', why: 'no-key', values: {} }, null],
    ['a stopped one', () => {}, { is: 'stopped', failing: false }, 'start'],
    ['one that ends again and again', (h) => h.set('active', 'failed'), { is: 'stopped', failing: true }, 'start'],
    ['one whose file a killed update wrote', (h) => h.set('reload', 'yes'), { is: 'stopped', failing: false }, 'start'],
    ['one that runs and says nothing', (h) => h.runs(41, OLD, 3), { is: 'no-answer' }, 'restart'],
    ['one that runs and answers', (h) => h.runs(), { is: 'runs' }, null],
    ['no service', (h) => h.set('load', 'not-found'), { is: 'untold', why: 'no-service', values: {} }, null],
    ['another profile’s service', (h) => h.set('environment', 'MAWS_USER_DATA=/srv/other'), { is: 'untold', why: 'other-profile', values: { profile: '/srv/other' } }, null],
    ['one whose own command didn’t run', (h) => h.runs(41, OLD, 127, 'node: not found'), { is: 'untold', why: 'unreadable', values: {} }, null],
    ['one whose process has no name', (h) => (h.runs(), h.set('invocation', '')), { is: 'untold', why: 'unreadable', values: {} }, null],
    ['no service manager to ask', (h) => h.set('no-manager', ''), { is: 'untold', why: 'no-user-manager', values: {} }, null],
    ['a system MAWS doesn’t run on', (h) => h.stub('uname', 'case "$1" in -s) echo FreeBSD ;; -m) echo amd64 ;; esac'), { is: 'untold', why: 'unsupported', values: { os: 'FreeBSD', arch: 'amd64' } }, null],
  ])('of %s', async (_name, make, found, press) => {
    host = fakeService();
    make(host);
    const seen = await look();
    expect(seen).toMatchObject({ found, press });
    expect(host.did()).toEqual([]); // it changes nothing
    expect(host.asked().filter((line) => line !== 'keys --json')).toEqual([]); // and wakes nothing
  });
  it.each<[string, (h: FakeService) => void, object, string | null]>([
    ['stopped', () => {}, { is: 'stopped', failing: false }, 'update'],
    ['running and silent', (h) => h.runs(41, OLD, 3), { is: 'no-answer' }, 'update'],
    ['running and answering', (h) => h.runs(), { is: 'runs' }, 'update'],
  ])('of an older one, %s: the state as it is, and the update for its press', async (_name, make, found, press) => {
    host = fakeService();
    make(host);
    expect(await look(APP)).toMatchObject({ found, press, build: BUILD, ran: OLD });
  });
  it('is by what runs, not by what an update killed before the restart left as the current one', async () => {
    host = fakeService();
    host.release('0.26.0-aaaaaaaaaaaa-content', APP.sha, APP.order);
    host.makeCurrent('0.26.0-aaaaaaaaaaaa-content');
    expect(await look(APP)).toMatchObject({ found: { is: 'stopped' }, press: 'start', build: { commit: 'aaaaaaaaaaaa' } });
    host.runs(41, OLD, 3);
    expect(await look(APP)).toMatchObject({ found: { is: 'no-answer' }, press: 'update', build: BUILD, ran: OLD });
  });
  it.each<[string, Identity | null]>([['a newer', { sha: 'b'.repeat(40), order: 50 }], ['an equal', SAME], ['one that names no order', { sha: 'b'.repeat(40), order: null }], ['an app that names no build', null]])('offers no update to %s one', async (_name, app) => {
    host = fakeService();
    expect(await look(app)).toMatchObject({ press: 'start' });
  });
  it('offers no update of an older one that couldn’t be told', async () => {
    host = fakeService();
    host.runs(41, OLD, 127, 'node: not found');
    expect(await look(APP)).toMatchObject({ found: { is: 'untold', why: 'unreadable' }, press: null });
  });
  it('restarts what runs from no release of ours, and never updates it', async () => {
    host = fakeService();
    host.runs(41, null, 3);
    expect(await look(APP)).toMatchObject({ found: { is: 'no-answer' }, press: 'restart', build: null, process: host.process(41) });
  });
  it.each<[string, (h: FakeService) => void, object, string | null]>([
    ['stopped', () => {}, { is: 'stopped', failing: false }, 'start'],
    ['silent', (h) => h.runs(41, null, 3), { is: 'no-answer' }, 'restart'],
    ['answering', (h) => h.runs(), { is: 'runs' }, null],
    ['with nobody signed in at it', (h) => h.set('load', 'no'), { is: 'untold', why: 'not-loaded', values: {} }, null],
    ['with another profile', (h) => h.set('environment', '/Users/other'), { is: 'untold', why: 'other-profile', values: { profile: '/Users/other' } }, null],
  ])('of a Mac, %s: never an update', async (_name, make, found, press) => {
    host = fakeService({ os: 'Darwin' });
    make(host);
    expect(await look(APP)).toMatchObject({ found, press });
  });
  it('says that the check didn’t finish, and nothing of the machine', async () => {
    host = fakeService();
    mkdirSync(join(host.root, 'none'));
    const session = host.session();
    const broken = { ...session, run: async () => ({ code: 127, stdout: 'os=Linux\n', stderr: 'sh: not here' }) };
    expect(await lookAt(broken, { ref: REF, keys: [KEY], app: APP }, clock)).toMatchObject({ found: { is: 'untold', why: 'no-answer' }, press: null, build: null });
  });
});

describe('what ssh itself says', () => {
  it.each([['no-such-host'], ['unreachable'], ['refused-port'], ['connection-lost']])('%s: it doesn’t answer over SSH either', (reason) => expect(sshFound({ reason, values: {} })).toEqual({ is: 'ssh-silent', why: reason }));
  it.each([['auth'], ['host-key-changed'], ['host-key-refused'], ['host-key-strict']])('%s: it couldn’t be told', (reason) => expect(sshFound({ reason, values: { file: '/f' } })).toEqual({ is: 'untold', why: reason, values: { file: '/f' } }));
  it('is no finding where the person stopped it', () => expect(sshFound({ reason: 'cancelled', values: {} })).toBeNull());
});
