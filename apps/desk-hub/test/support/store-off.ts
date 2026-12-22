// Every route of the hosted store, asked once each as its callers ask it: the machine's (H0's `STORE_PATHS`) under its
// credential, and a member's (Z4's) by the app's way and the browser's. With the store's switch off each is a path the
// hub does not serve, `404 not-found` (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, acceptance 11 and 14).
import { encodeStoreRequest, STORE_MEMBER_PATHS, STORE_PATHS, storeBytesPath, storeCancelPath, storeFilePath, storeIndexPath, storeMarksPath, storePressesPath, storePressPath, storeRecordsPath, storeStreamPath, storeUploadPath } from 'org-protocol';
import { machineFetch } from '../../fake-machine/org';
import type { StoreMachine } from './store-machine';
import { SITE_ORIGIN, type StoreMember } from './store-member';

export type RouteAnswer = { status: number; error: unknown };

const errorOf = (body: unknown) => (typeof body === 'object' && body !== null ? (body as { error?: unknown }).error : body);
/** A body as JSON where it is JSON, as its text otherwise. */
function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Each store route with how the hub answered it, named `<who> <method> <path>`. */
export async function storeRouteAnswers(m: StoreMachine, member: StoreMember): Promise<Array<[string, RouteAnswer]>> {
  const sha = 'c'.repeat(64);
  const key = crypto.randomUUID();
  const bytes = new Uint8Array([1, 2, 3]);
  const answers: Array<[string, RouteAnswer]> = [];

  const machineCalls: Array<[string, string, unknown]> = [
    ['POST', STORE_PATHS.list, { v: 1 }],
    ['POST', STORE_PATHS.records, { v: 1 }],
    ['POST', STORE_PATHS.presses, { v: 1, after: null }],
    ['POST', STORE_PATHS.answers, { v: 1, answers: [] }],
    ['GET', storeBytesPath(sha), undefined],
  ];
  for (const [method, path, body] of machineCalls) {
    const response = await machineFetch(m.hub.url, m.rl1.creds, path, body, method);
    answers.push([`machine ${method} ${path}`, { status: response.status, error: errorOf(parse(await response.text())) }]);
  }
  const put = await m.put(bytes);
  answers.push([`machine PUT ${STORE_PATHS.bytes}…`, { status: put.status, error: put.body.error }]);

  const memberCalls: Array<[string, string, unknown]> = [
    ['POST', STORE_MEMBER_PATHS.challenge, undefined],
    ['POST', STORE_MEMBER_PATHS.session, { v: 1 }],
    ['GET', STORE_MEMBER_PATHS.session, undefined],
    ['DELETE', STORE_MEMBER_PATHS.session, undefined],
    ['GET', STORE_MEMBER_PATHS.machines, undefined],
    ['GET', STORE_MEMBER_PATHS.waiting, undefined],
    ['GET', storeIndexPath(m.ref), undefined],
    ['POST', storeRecordsPath(m.ref), { v: 1, kind: 'task', ids: ['t-1'] }],
    ['GET', storeStreamPath(m.ref, { kind: 'message', project: 'p', writer: 'w', after: 0 }), undefined],
    ['GET', storeFilePath(m.ref, sha, { kind: 'task', record: 't-1' }), undefined],
    ['PUT', storeMarksPath(m.ref), { v: 1, kind: 'message', project: 'p', writer: 'w', seq: 1 }],
    ['POST', storePressesPath(m.ref), { v: 1, press: {} }],
    ['GET', storePressPath(m.ref, key), undefined],
    ['POST', storeCancelPath(m.ref, key), undefined],
    ['PUT', STORE_MEMBER_PATHS.push, { v: 1, endpoint: 'https://push.test/off', keys: { p256dh: 'p', auth: 'a' }, kinds: ['task'] }],
    ['DELETE', STORE_MEMBER_PATHS.push, { v: 1, endpoint: 'https://push.test/off' }],
    // The feed's path as a request; its upgrade is asked below.
    ['GET', STORE_MEMBER_PATHS.socket, undefined],
  ];
  for (const way of ['app', 'browser'] as const) {
    for (const [method, path, body] of memberCalls) {
      const answered = await member.fetch(way, path, { method, body });
      answers.push([`${way} ${method} ${path}`, { status: answered.status, error: errorOf(answered.body) }]);
    }
    const uploaded = await member.upload(way, m.ref, bytes, sha);
    answers.push([`${way} PUT ${storeUploadPath(m.ref, sha)}`, { status: uploaded.status, error: errorOf(uploaded.body) }]);
  }
  const upgrade = await member.browserFetch(STORE_MEMBER_PATHS.socket, { headers: { Upgrade: 'websocket', Origin: SITE_ORIGIN, 'Sec-Fetch-Site': null } });
  answers.push([`browser upgrade ${STORE_MEMBER_PATHS.socket}`, { status: upgrade.status, error: errorOf(upgrade.body) }]);
  // The app's upgrade, dispatched to the Worker as the proxy hands it on (Node's fetch sends no Upgrade header).
  const proof = encodeStoreRequest(await member.proof({ path: STORE_MEMBER_PATHS.socket }));
  const app = (await member.hub.mf().dispatchFetch(`https://hub.test${STORE_MEMBER_PATHS.socket}`, {
    headers: { Upgrade: 'websocket', 'Cf-Access-Jwt-Assertion': await member.hub.standin.person(member.email), 'X-Store-Request': proof },
  })) as unknown as Response;
  const text = await app.text();
  answers.push([`app upgrade ${STORE_MEMBER_PATHS.socket}`, { status: app.status, error: errorOf(parse(text)) }]);
  return answers;
}
