// The store's push as Fleet Web's service worker reads and draws it (the Fleet View composite's V3; docs/doperpowers/
// plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5). The payload's shape is H1's (`StorePush`, Z4); the worker holds no
// key and checks nothing it draws: the notification says what wants the owner and opens Fleet at its address, which
// reads everything through the session as everywhere else.
//
// The worker's own module: it imports `../addresses` and the protocol's types alone, so its bundle holds nothing of the
// page (sw-bundle.config.ts).
import type { StorePush } from 'org-protocol';
import { addressOf, MESSAGES_ADDRESS, threadAddress } from '../addresses';

/** The kinds this worker draws a notification for by its own rule; a subscription lists no other (D11). */
export const KINDS_DRAWN: readonly string[] = ['task', 'question', 'message'];

/** What `showNotification` is called with. */
export type StorePushDisplay = { title: string; options: NotificationOptions & { body: string; tag?: string; renotify?: boolean; data: { url: string } } };

const NOTICE_KEYS = ['kind', 'line', 'machine', 'name', 'notice', 'record', 'session', 'store', 'v'];
const PRIVATE_KEYS = ['count', 'kind', 'machine', 'name', 'store', 'v'];
/** What a push may carry beside its keys of before (H5): what waits on the member, on either shape; a notice's alias. */
const NOTICE_MORE = ['alias', 'waiting'];
const PRIVATE_MORE = ['waiting'];
/** A notice's alias, at most 64 UTF-16 units (`StoreNotice`). */
const ALIAS_MAX = 64;

const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/** Every key of `required`, any of `optional`, and nothing else. */
function hasExactly(value: object, required: string[], optional: string[]): boolean {
  const own = Object.keys(value);
  return required.every((key) => own.includes(key)) && own.every((key) => required.includes(key) || optional.includes(key));
}

/** `StorePush`, exactly one of its two shapes with exactly its keys; anything else is null. */
export function parseStorePush(value: unknown): StorePush | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const p = value as Record<string, unknown>;
  if (p.v !== 1 || !isText(p.machine) || !isText(p.name) || !isText(p.kind)) return null;
  if (p.waiting !== undefined && (!Number.isSafeInteger(p.waiting) || (p.waiting as number) < 0)) return null;
  const waiting = p.waiting === undefined ? {} : { waiting: p.waiting as number };
  if (p.store === 'private' && hasExactly(p, PRIVATE_KEYS, PRIVATE_MORE)) {
    if (!Number.isSafeInteger(p.count) || (p.count as number) < 1) return null;
    return { v: 1, store: 'private', machine: p.machine, name: p.name, kind: p.kind, count: p.count as number, ...waiting };
  }
  if (p.store === 'notice' && hasExactly(p, NOTICE_KEYS, NOTICE_MORE)) {
    if (!isText(p.record) || !isText(p.notice) || typeof p.line !== 'string' || (p.session !== null && !isText(p.session))) return null;
    // The protocol's bound on an alias (`isStoreText(alias, 64)`): the worker takes no wider a shape than the hub sends.
    if (p.alias !== undefined && (!isText(p.alias) || p.alias.length > ALIAS_MAX)) return null;
    const alias = p.alias === undefined ? {} : { alias: p.alias };
    return { v: 1, store: 'notice', machine: p.machine, name: p.name, kind: p.kind, record: p.record, notice: p.notice, line: p.line, session: p.session, ...alias, ...waiting };
  }
  return null;
}

/** A sheet's question id, sminos's grammar (the protocol's `isStoreNoticeId` takes it beside a key): the question a
 * question's notice names, which its sheet opens at. A notice that is no question id opens the sheet as a whole. */
const QUESTION_ID = /^q[1-9][0-9]{0,8}$/;

const NOUNS: Record<string, [string, string]> = { task: ['task', 'tasks'], question: ['question', 'questions'], message: ['message', 'messages'] };

/** A private count's address: that machine's place of its kind. */
function countAddress(machine: string, kind: string): string {
  if (kind === 'task') return addressOf({ at: 'tasks', machine });
  if (kind === 'question') return addressOf({ at: 'questions', machine });
  if (kind === 'message') return MESSAGES_ADDRESS;
  return '/';
}

/**
 * The notification for a push: a notice's line over the Mac's name (after the notice's alias where it names one: a
 * message's thread, H5), tagged and addressed by its kind (V3), every tag
 * renotified, since the hub pushes each notice once; a private count with how many and of what, and nothing that names
 * a session, a record or a title. A push the guard refused, or a notice of a kind with no address, is still drawn,
 * untagged, opening Fleet: a push that shows nothing counts against the subscription on iOS.
 */
export function describeStorePush(push: StorePush | null): StorePushDisplay {
  if (push === null) return { title: 'Fleet', options: { body: 'Something is waiting for you. Open Fleet.', data: { url: '/' } } };
  const { machine, name, kind } = push;
  if (push.store === 'private') {
    const [one, many] = NOUNS[kind] ?? ['item', 'items'];
    return {
      title: `${push.count} private ${push.count === 1 ? one : many} waiting`,
      options: { body: `${name} · private`, tag: `private/${machine}`, renotify: true, data: { url: countAddress(machine, kind) } },
    };
  }
  const body = push.alias === undefined ? name : `${push.alias} · ${name}`;
  const tagged = (tag: string, url: string): StorePushDisplay => ({ title: push.line, options: { body, tag, renotify: true, data: { url } } });
  if (kind === 'task') return tagged(`task/${machine}/${push.record}`, addressOf({ at: 'task', machine, task: push.record }));
  // The record of a question is its storage session and its notice the question's own id (the store's section 8, Z8).
  if (kind === 'question') {
    const question = QUESTION_ID.test(push.notice) ? push.notice : null;
    return tagged(`question/${machine}/${push.record}`, addressOf({ at: 'sheet', machine, id: push.record, question }));
  }
  if (kind === 'message') {
    const session = push.session ?? push.record;
    return tagged(`message/${machine}/${session}`, threadAddress(machine, session));
  }
  return { title: push.line, options: { body, data: { url: '/' } } };
}
