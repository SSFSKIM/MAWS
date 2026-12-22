// The hosted store's routes (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md), taken by the Worker once
// Access's assertion is verified and before `Registry.resolve`: each store request makes one Registry call, which
// resolves the caller itself. With the store's switch off (env.ts's `storeConfig`) no route here is taken and the hub
// answers as it did before the store: `404 not-found`.
//
// M1 holds the machine's calls, H0's `STORE_PATHS` (apps/org-protocol/src/store-sync.ts): a list, a records call and a
// file's upload, each under the machine's credential, for the machine the credential resolves to and never a ref the
// caller names. A JSON body is read up to `STORE_CALL_MAX_BYTES` and held to its call's guard; a refusal is
// `StoreRefused` under the status `STORE_REFUSALS` gives its name.
//
// A file's upload asks the Store first (`admitBytes`), then streams the body to the bucket with its name as the
// bucket's own SHA-256 checksum, so the bucket refuses bytes that do not hash to their name and keeps what it held, and
// last tells the Store the bytes are held (`bytesHeld`, with the admission it was given); where the Store no longer
// wants them, the Store deletes what was written, under the same per-file wait as its own deletions. An upload is ended
// `UPLOAD_BOUND_MS` after its leave, which a purge's last look waits past (objects/store.ts).
//
// M2 holds a member's routes (Z4, `STORE_MEMBER_PATHS`), chosen by what the request carries, in this order, and no
// third way: the MAWS app's proof of the request (`STORE_REQUEST_HEADER`), which the Registry checks; else a browser,
// which must say it comes from its own page (`Sec-Fetch-Site: same-origin`, or for the feed's upgrade, which carries no
// Fetch Metadata, an `Origin` that is one of the hosted site's), and then holds a session in its cookie but for the
// sign-in's two routes. A request with neither is refused `403 foreign-site`: no header's absence selects the app's way.
//
// M3 holds the inbox's routes: a member's upload (the machine's upload under a member's way in, the proof's body the
// hash in its path, which the bucket then holds the bytes to), a press (its way in and its proof judged in one Registry
// call, `storeAdmitPress`), its fate and its cancel; and the machine's presses page, the file a press brings
// (`GET storeBytesPath`), and its answers.
//
// M4 holds a browser's store subscription: `PUT` and `DELETE /api/store/push`, a session's alone (store-push.ts).
//
// H5 holds a member's read of their own count (`GET /api/store/waiting`, `StoreWaiting`), by either way in. The Worker
// takes a list whose status says `waits`, and a notice with an `alias`, by H5's guards; the relay says so in its welcome
// only for an upgrade this Worker routed (worker.ts, `RELAY_SOCKET_URL`).
import {
  decodeStoreRequest,
  isHex64,
  isMachineRef,
  isStoreKind,
  isStoreList,
  isStoreAnswersCall,
  isStoreKey,
  isStoreMarkCall,
  isStoreName,
  isStorePressCall,
  isStorePressesCall,
  isStoreRecordsCall,
  isStoreRecordsRead,
  sha256Hex,
  STORE_CALL_MAX_BYTES,
  STORE_MEMBER_PATHS,
  STORE_MEMBER_REFUSALS,
  STORE_PATHS,
  STORE_REFUSALS,
  STORE_REQUEST_HEADER,
  STORE_SESSION_COOKIE,
  type StoreBytesAnswer,
  type StoreMemberRefused,
  type StoreRefused,
} from 'org-protocol';
import { readLimited } from './drain';
import { hubConfig, storeConfig, type Env } from './env';
import type { AccessIdentity } from './identity/access';
import type { Registry, Result } from './objects/registry';
import { storeObjectName, type Answer, type Store } from './objects/store';
import { FEED_IDENTITY_HEADER, FEED_WAY_HEADER, type StoreWay } from './objects/store-gate';
import { UPLOAD_BOUND_MS } from './objects/store-times';

type Refusal = keyof typeof STORE_REFUSALS;

const json = (status: number, body: unknown) => Response.json(body, { status });
const refuse = (error: Refusal, message?: string) => json(STORE_REFUSALS[error], { error, ...(message ? { message } : {}) } satisfies StoreRefused);
const answered = <T>(answer: Answer<T>) => (answer.ok ? json(200, answer.value) : refuse(answer.error as Refusal, answer.message));

const BYTES = new RegExp(`^${STORE_PATHS.bytes}([0-9a-f]{64})$`);

/** Whether the Worker hands this request to `storeRoute`: the store is on and the path is one of its machine's or its
 * member's. */
export function isStoreRoute(env: Env, pathname: string): boolean {
  return (pathname.startsWith('/machine/store/') || pathname.startsWith('/api/store/')) && storeConfig(env) !== null;
}

/** A JSON body within a call, or the refusal to answer. */
async function callBody(request: Request): Promise<unknown | Response> {
  if (Number(request.headers.get('Content-Length') ?? 0) > STORE_CALL_MAX_BYTES) return refuse('too-large', `a call is at most ${STORE_CALL_MAX_BYTES} bytes`);
  const bytes = await readLimited(request.body, STORE_CALL_MAX_BYTES);
  if (!bytes) return refuse('too-large', `a call is at most ${STORE_CALL_MAX_BYTES} bytes`);
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return refuse('bad-shape', 'the body is JSON');
  }
}

/** The machine's JSON calls: each a POST. */
const MACHINE_CALLS: ReadonlySet<string> = new Set([STORE_PATHS.list, STORE_PATHS.records, STORE_PATHS.presses, STORE_PATHS.answers]);

/** A store request, for the identity Access admitted. */
export async function storeRoute(request: Request, url: URL, env: Env, registry: DurableObjectStub<Registry>, identity: AccessIdentity): Promise<Response> {
  if (url.pathname.startsWith('/api/store/')) return memberRoute(request, url, env, registry, identity);
  const { pathname } = url;
  const { method } = request;
  const bytes = BYTES.exec(pathname);
  const call = method === 'POST' && MACHINE_CALLS.has(pathname);
  if (!call && !(bytes && (method === 'PUT' || method === 'GET'))) return refuse('not-found');
  // A call's body is read, under its bound, before the machine is judged: the judgement is the last word on the
  // credential, so a departure or a revocation while the caller held its body open is met. Its refusal is answered after
  // the machine's own, as before.
  const body = call ? await callBody(request) : undefined;
  const machine = await registry.storeMachine(identity);
  if (!machine.ok) return json(machine.status, { error: machine.error, ...(machine.message ? { message: machine.message } : {}) });
  const store = env.STORE.get(env.STORE.idFromName(storeObjectName(machine.value.org, machine.value.ref)));
  if (bytes && method === 'GET') return pressFile(env, store, bytes[1]);
  if (bytes) {
    const sha256 = bytes[1];
    return upload(request, env, {
      admit: (length) => store.admitBytes(sha256, length),
      held: (size, admission) => store.bytesHeld(sha256, size, admission),
      refuse: (error, message) => refuse(error as Refusal, message),
    }, sha256);
  }
  if (body instanceof Response) return body;
  switch (pathname) {
    case STORE_PATHS.list:
      if (!isStoreList(body)) return refuse('bad-shape', 'the body is a StoreList');
      return answered(await store.takeList(body));
    case STORE_PATHS.records:
      if (!isStoreRecordsCall(body)) return refuse('bad-shape', 'the body is a StoreRecordsCall');
      return answered(await store.takeRecords(body));
    case STORE_PATHS.presses:
      if (!isStorePressesCall(body)) return refuse('bad-shape', 'the body is a StorePressesCall');
      return json(200, await store.handPresses(body));
    default:
      if (!isStoreAnswersCall(body)) return refuse('bad-shape', 'the body is a StoreAnswersCall');
      return json(200, await store.takeAnswers(body));
  }
}

/** A file a waiting or handed press brings, as the machine fetches it: whole, from the bucket; `not-found` for any
 * other. */
async function pressFile(env: Env, store: DurableObjectStub<Store>, sha256: string): Promise<Response> {
  if (!isHex64(sha256)) return refuse('not-found');
  const found = await store.pressFile(sha256);
  if (!found.ok) return refuse('not-found');
  const object = await env.STORE_BYTES!.get(found.value.key);
  if (object === null) return refuse('not-found');
  // The bucket's body is of a known length, which the answer carries.
  return new Response(object.body, { status: 200, headers: { 'Content-Type': 'application/octet-stream' } });
}

/** True for the fixed-length stream's own failure of a body longer or shorter than its declared length: workerd's
 * `TypeError`s "Attempt to write too many bytes through a FixedLengthStream." and "FixedLengthStream did not see all
 * expected bytes before close()." */
const lengthMismatch = (error: unknown) => error instanceof TypeError && error.message.includes('FixedLengthStream');

/** True for the bucket's refusal of bytes whose SHA-256 is not the checksum given (its `BadDigest`). */
const badDigest = (error: unknown) => error instanceof Error && /BadDigest|checksum you specified did not match/i.test(error.message);

/** Where an upload is admitted and confirmed (a machine's file, or a member's), and how its refusals are answered. */
type Uploading = {
  admit: (length: number | null) => Promise<Answer<{ key: string; admission: string }>>;
  held: (size: number, admission: string) => Promise<Answer<StoreBytesAnswer>>;
  refuse: (error: string, message?: string) => Response;
};

/**
 * An upload of `sha256`: admitted by the Store before the bucket is touched, streamed to the bucket with its name as the
 * bucket's own SHA-256 checksum and ended at its bound, then confirmed. A machine's and a member's differ only in the
 * Store's two calls and the statuses their refusals are answered under.
 */
async function upload(request: Request, env: Env, to: Uploading, sha256: string): Promise<Response> {
  if (!isHex64(sha256)) return to.refuse('not-found');
  const header = request.headers.get('Content-Length');
  const length = header !== null && /^(0|[1-9][0-9]{0,15})$/.test(header) ? Number(header) : null;
  const admitted = await to.admit(length);
  if (!admitted.ok) return to.refuse(admitted.error, admitted.message);
  const bucket = env.STORE_BYTES!;
  const { key, admission } = admitted.value;
  const size = length!;
  // The pipe is aborted at the bound, so an unfinished `put` writes nothing.
  const bound = new AbortController();
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    bound.abort(new Error('the upload passed its bound'));
  }, UPLOAD_BOUND_MS);
  try {
    if (size === 0 || !request.body) {
      await bucket.put(key, new Uint8Array(0), { sha256 });
    } else {
      // A stream of a known length, which `put` needs.
      const { readable, writable } = new FixedLengthStream(size);
      const piped = request.body.pipeTo(writable, { signal: bound.signal }).then(
        () => null,
        (error: unknown) => ({ error }),
      );
      try {
        await bucket.put(key, readable, { sha256 });
      } catch (error) {
        // The pipe is stopped, and ends with its own error where it failed first: the fixed-length stream's where the
        // body was not as long as its Content-Length. Any other failure is the bucket's, which the Worker's failure
        // handler answers (503 where it is retryable).
        bound.abort(error);
        const pipe = await piped;
        if (badDigest(error)) return to.refuse('hash-mismatch', 'the bytes do not hash to the file’s name');
        if (late) return json(503, { error: 'hub-unavailable', message: 'the upload passed its bound: send it again' });
        if (pipe !== null && lengthMismatch(pipe.error)) return to.refuse('bad-shape', 'the body is not as long as its Content-Length');
        throw error;
      }
      await piped;
    }
  } catch (error) {
    if (badDigest(error)) return to.refuse('hash-mismatch', 'the bytes do not hash to the file’s name');
    throw error;
  } finally {
    clearTimeout(timer);
  }
  const held = await to.held(size, admission);
  return held.ok ? json(200, held.value) : to.refuse(held.error, held.message);
}

// ---- A member's routes (M2) ----------------------------------------------------------------------------------------

type MemberRefusal = keyof typeof STORE_MEMBER_REFUSALS;
const refuseMember = (error: MemberRefusal, message?: string, extra: Pick<StoreMemberRefused, 'detail' | 'refusal'> = {}) =>
  json(STORE_MEMBER_REFUSALS[error], { error, ...(message ? { message } : {}), ...extra } satisfies StoreMemberRefused);
/** A Registry's answer: its value, or its refusal under its own status. */
const result = <T>(answer: Result<T>, headers: Record<string, string> = {}) =>
  answer.ok
    ? Response.json(answer.value, { headers })
    : json(answer.status, { error: answer.error, ...(answer.message ? { message: answer.message } : {}), ...(answer.detail ? { detail: answer.detail } : {}) });
/** A Store's answer: its value, or its refusal, a press's refusal and detail with it. */
const memberAnswer = <T>(answer: Answer<T>) =>
  answer.ok
    ? json(200, answer.value)
    : refuseMember(answer.error as MemberRefusal, answer.message, {
        ...(answer.refusal ? { refusal: answer.refusal as StoreMemberRefused['refusal'] } : {}),
        ...(answer.detail ? { detail: answer.detail } : {}),
      });

/** A machine's member routes, `<m>/…`: the machine's ref, and the rest of the path. */
const MACHINE_PATH = /^\/api\/store\/machines\/([^/]+)\/(.+)$/;
/** A member's upload, whose body is the file: never read as a call's. */
const UPLOAD_PATH = /^\/api\/store\/machines\/[^/]+\/uploads\/([0-9a-f]{64})$/;
type MachineRoute =
  | { what: 'presses' }
  | { what: 'index' | 'records' | 'stream' | 'marks' }
  | { what: 'bytes' | 'uploads'; sha256: string }
  | { what: 'press' | 'cancel'; key: string };

/** The route `rest` (the path after `<m>/`) names under `method`; null for none. */
function machineRoute(rest: string, method: string): MachineRoute | null {
  const fixed = { index: 'GET', records: 'POST', stream: 'GET', marks: 'PUT', presses: 'POST' } as const;
  if (Object.hasOwn(fixed, rest)) return fixed[rest as keyof typeof fixed] === method ? ({ what: rest } as MachineRoute) : null;
  const file = /^(bytes|uploads)\/([0-9a-f]{64})$/.exec(rest);
  if (file) return method === (file[1] === 'bytes' ? 'GET' : 'PUT') ? { what: file[1] as 'bytes' | 'uploads', sha256: file[2] } : null;
  const press = /^presses\/([^/]+?)(\/cancel)?$/.exec(rest);
  if (press && isStoreKey(press[1])) return method === (press[2] ? 'POST' : 'GET') ? { what: press[2] ? 'cancel' : 'press', key: press[1] } : null;
  return null;
}
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** A browser's session token, from its cookie; null where it carries none. */
function sessionToken(request: Request): string | null {
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === STORE_SESSION_COOKIE) {
      const token = part.slice(at + 1).trim();
      return TOKEN.test(token) ? token : null;
    }
  }
  return null;
}

/** The cookie a sign-in sets, until the session's end; and the one a sign-out sets, already ended. */
const sessionCookie = (token: string, until: string) => `${STORE_SESSION_COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Expires=${new Date(until).toUTCString()}`;
const endedCookie = () => `${STORE_SESSION_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;

/** A member's body as read: its JSON value (`json` false for a body that is none, or that does not parse), and the
 * SHA-256 of its bytes (null for none). */
type MemberBody = { json: boolean; value: unknown; sha256: string | null };

/** A member's JSON body, read under a call's bound, or the refusal to answer. */
async function memberBody(request: Request): Promise<MemberBody | Response> {
  if (Number(request.headers.get('Content-Length') ?? 0) > STORE_CALL_MAX_BYTES) return refuseMember('too-large', `a call is at most ${STORE_CALL_MAX_BYTES} bytes`);
  const bytes = request.body ? await readLimited(request.body, STORE_CALL_MAX_BYTES) : new Uint8Array(0);
  if (!bytes) return refuseMember('too-large', `a call is at most ${STORE_CALL_MAX_BYTES} bytes`);
  if (bytes.length === 0) return { json: false, value: undefined, sha256: null };
  const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
  try {
    return { json: true, value: JSON.parse(new TextDecoder().decode(bytes)) as unknown, sha256 };
  } catch {
    return { json: false, value: undefined, sha256 };
  }
}

/** A Registry's answer to the feed's upgrade. A Registry on the code before the store does not know the feed's path,
 * and answers it a bare `404` of text where every answer of this code's is JSON: that is a hub still updating. */
async function feedAnswer(answer: Response): Promise<Response> {
  if (answer.status !== 404 || answer.headers.get('Content-Type')?.startsWith('application/json')) return answer;
  await answer.body?.cancel();
  return json(503, { error: 'hub-updating', message: 'the hub is being updated: connect again' });
}

/**
 * A member's request: its way in chosen (the app's proof, or a browser from its own page holding a session), then its
 * route. Each makes one Registry call, which checks the way in and reads the owners, and the Store is handed the
 * caller the Registry answered.
 */
async function memberRoute(request: Request, url: URL, env: Env, registry: DurableObjectStub<Registry>, identity: AccessIdentity): Promise<Response> {
  const { pathname } = url;
  const { method } = request;
  const signIn = (pathname === STORE_MEMBER_PATHS.challenge || pathname === STORE_MEMBER_PATHS.session) && method === 'POST';
  const upgrade = request.headers.get('Upgrade')?.toLowerCase() === 'websocket';
  const proofHeader = request.headers.get(STORE_REQUEST_HEADER);
  // The app signs in to nothing: a sign-in's routes are a browser's, whatever the request carries.
  if (proofHeader !== null && signIn) return refuseMember('not-found');
  // Every route with a body reads it, and hashes the bytes read, before any proof is checked; the challenge has none,
  // and an upload's body is the file, which the bucket holds to the hash in its path: that hash is what its proof signs.
  const uploading = method === 'PUT' ? UPLOAD_PATH.exec(pathname)?.[1] : undefined;
  const reads =
    ((method === 'POST' || method === 'PUT') && pathname !== STORE_MEMBER_PATHS.challenge && uploading === undefined) ||
    (method === 'DELETE' && pathname === STORE_MEMBER_PATHS.push);
  const body = reads ? await memberBody(request) : { json: false, value: undefined, sha256: null };
  if (body instanceof Response) return body;
  let way: StoreWay | null;
  if (proofHeader !== null) {
    // The app's way. A proof that cannot be read is `null`, never absent, so the way stays the app's wherever it is
    // carried (the feed's hop drops a key whose value is undefined), and the check refuses it `malformed`.
    way = { proof: decodeStoreRequest(proofHeader) ?? null, method, path: `${pathname}${url.search}`, body: uploading ?? body.sha256 };
  } else {
    const sites = storeConfig(env)!.sites;
    const fromSite = upgrade
      ? sites.some((host) => request.headers.get('Origin') === `https://${host}`)
      : request.headers.get('Sec-Fetch-Site') === 'same-origin';
    if (!fromSite) return refuseMember('foreign-site', 'the store answers the MAWS app’s signed requests, and a browser on the hosted site');
    const token = sessionToken(request);
    way = token === null ? null : { session: sha256Hex(token) };
    if (way === null && !signIn) return refuseMember('no-session', 'sign in to the store first', { detail: 'missing' });
  }

  if (signIn && pathname === STORE_MEMBER_PATHS.challenge) return result(await registry.storeChallenge(identity));
  if (signIn) {
    // A body that is not JSON is out of shape here as on every route; JSON the check refuses is a sign-in not admitted.
    if (!body.json) return refuseMember('bad-shape', 'the body is a StoreSessionCall');
    const signed = await registry.storeSignIn(identity, body.value, request.headers.get('Origin'));
    if (!signed.ok) return result(signed);
    return Response.json(signed.value.session, { headers: { 'Set-Cookie': sessionCookie(signed.value.token, signed.value.session.until) } });
  }
  const asked = way!;
  if (pathname === STORE_MEMBER_PATHS.session && method === 'GET') return result(await registry.storeSession(identity, asked));
  if (pathname === STORE_MEMBER_PATHS.session && method === 'DELETE') return result(await registry.storeSignOut(identity, asked), { 'Set-Cookie': endedCookie() });
  if (pathname === STORE_MEMBER_PATHS.machines && method === 'GET') return result(await registry.storeMachines(identity, asked));
  if (pathname === STORE_MEMBER_PATHS.waiting && method === 'GET') return result(await registry.storeWaiting(identity, asked));
  // A body out of shape is refused after the way in, as on every route.
  if (pathname === STORE_MEMBER_PATHS.push && method === 'PUT') return result(await registry.storeKeepPush(identity, asked, body.value));
  if (pathname === STORE_MEMBER_PATHS.push && method === 'DELETE') return result(await registry.storeDropPush(identity, asked, body.value));
  if (pathname === STORE_MEMBER_PATHS.socket && method === 'GET') {
    if (!upgrade) return refuseMember('bad-shape', 'the feed is a WebSocket');
    const forwarded = new Request('https://registry/store-feed', request);
    forwarded.headers.set(FEED_IDENTITY_HEADER, JSON.stringify(identity));
    forwarded.headers.set(FEED_WAY_HEADER, JSON.stringify(asked));
    return feedAnswer(await registry.fetch(forwarded));
  }
  const route = MACHINE_PATH.exec(pathname);
  const at = route && isMachineRef(route[1]) ? machineRoute(route[2], method) : null;
  if (!route || at === null) return refuseMember('not-found');
  const ref = route[1];
  const store = env.STORE.get(env.STORE.idFromName(storeObjectName(hubConfig(env)!.org.id, ref)));
  if (at.what === 'presses') {
    // The press is proven in the call that judges the way in; one out of shape is refused there, after the way in.
    const press = isStorePressCall(body.value) ? body.value.press : undefined;
    // Typed as the Registry answers it: the RPC's own typing of a press, whose lines are the kind's open shape, loses it.
    const admitted = (await registry.storeAdmitPress(identity, asked, ref, press)) as Awaited<ReturnType<Registry['storeAdmitPress']>>;
    if (!admitted.ok) return result(admitted);
    // Typed as the Store answers it, for the same reason: a view's lines are the kind's open shape.
    const taken = (await store.takePress(admitted.value.caller, admitted.value.press, admitted.value.verdict)) as Awaited<ReturnType<Store['takePress']>>;
    return taken.ok ? json(taken.value.made ? 201 : 200, taken.value.view) : memberAnswer(taken);
  }
  // An upload is a write the Registry's pass must know of: the machine may never have made a store call of its own.
  const caller = await registry.storeCaller(identity, asked, ref, at.what === 'uploads');
  if (!caller.ok) return result(caller);
  const { member } = caller.value;
  switch (at.what) {
    case 'index':
      return memberAnswer(await store.index(caller.value));
    case 'records':
      if (!isStoreRecordsRead(body.value)) return refuseMember('bad-shape', 'the body is a StoreRecordsRead');
      return memberAnswer(await store.read(caller.value, body.value));
    case 'stream': {
      const stream = streamQuery(url);
      if (stream === null) return refuseMember('bad-shape', '?kind=&project=&writer=&after= name a stream and a number from 0');
      return memberAnswer(await store.readStream(caller.value, stream));
    }
    case 'marks':
      if (!isStoreMarkCall(body.value)) return refuseMember('bad-shape', 'the body is a StoreMarkCall');
      return memberAnswer(await store.mark(caller.value, body.value));
    case 'press':
      return memberAnswer(await store.fate(member, at.key, url.searchParams.get('lines') === '1'));
    case 'cancel':
      return memberAnswer(await store.cancel(member, at.key));
    case 'uploads': {
      const { sha256 } = at;
      return upload(request, env, {
        admit: (length) => store.admitUpload(member, sha256, length),
        held: (size, admission) => store.uploadHeld(member, sha256, size, admission),
        refuse: (error, message) => refuseMember(error as MemberRefusal, message),
      }, sha256);
    }
    default:
      return fileAnswer(request, url, env, store, caller.value, at.sha256);
  }
}

/** `?kind=&project=&writer=&after=` of a stream's read; null where any is out of shape. */
function streamQuery(url: URL): { kind: string; project: string; writer: string; after: number } | null {
  const q = url.searchParams;
  const kind = q.get('kind');
  const project = q.get('project');
  const writer = q.get('writer');
  const after = q.get('after') ?? '0';
  if (!isStoreKind(kind) || !isStoreName(project, 64) || !isStoreName(writer, 160) || !/^(0|[1-9][0-9]{0,15})$/.test(after) || !Number.isSafeInteger(Number(after))) return null;
  return { kind, project, writer, after: Number(after) };
}

/** The types a file is shown inline as: raster images and videos. Every other type, an SVG or HTML among them, is a
 * download, since a document opened on the site's origin could run script there, and that origin's code can press; and
 * it is served as `application/octet-stream` whatever its envelope says, so no stored file comes back under a type a
 * browser runs, however a page loads it (a `<script src>`, a worker's `register()`). */
const INLINE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm']);

/** Whether `pathname` is a member's store route while the store is on: every answer to it is that member's alone, so the
 * Worker marks each, a refusal's and a failure's included, for no cache to keep. */
export const isStoreMember = (env: Env, pathname: string) => pathname.startsWith('/api/store/') && storeConfig(env) !== null;

/** Whether `pathname` is a file's route: every answer to it is a file's, a refusal's and a failure's included. */
export const isStoreFile = (pathname: string) => /^\/api\/store\/machines\/[^/]+\/bytes\/[^/]*$/.test(pathname);

/** Sets the three headers every answer of a file carries (acceptance 12). The Worker sets them on whatever it answers a
 * file's route (`isStoreFile`), its own guard's refusal and its failure handler's included. */
export function setFileHeaders(headers: Headers): void {
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Content-Security-Policy', "sandbox; default-src 'none'");
  headers.set('Cache-Control', 'private, no-store');
}

/** One byte range of `bytes=a-b`, `bytes=a-` or `bytes=-n` over `size`; undefined for none asked, null for one the file
 * cannot satisfy or more than one. */
function byteRange(header: string | null, size: number): { offset: number; length: number } | undefined | null {
  if (header === null) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === '' && match[2] === '')) return null;
  if (match[1] === '') {
    const suffix = Number(match[2]);
    if (suffix === 0 || size === 0) return null;
    const length = Math.min(suffix, size);
    return { offset: size - length, length };
  }
  const start = Number(match[1]);
  const end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  if (start >= size || end < start) return null;
  return { offset: start, length: end - start + 1 };
}

/**
 * A file, through the record the request names: the Store answers its key, size and type only when that record's
 * shown copy names it and the member may read it. Streamed from the bucket, whole or by one range: inline under the type
 * the machine gave for a raster image or a video, a download of bytes otherwise; the Worker adds the three safe headers
 * (`setFileHeaders`).
 */
async function fileAnswer(request: Request, url: URL, env: Env, store: DurableObjectStub<Store>, caller: Parameters<Store['file']>[0], sha256: string): Promise<Response> {
  const kind = url.searchParams.get('kind');
  const record = url.searchParams.get('record');
  if (!isStoreKind(kind) || record === null || !isHex64(sha256)) return refuseMember('not-found');
  const found = await store.file(caller, { kind, record, sha256 });
  if (!found.ok) return refuseMember('not-found');
  const { key, size, type } = found.value;
  const range = byteRange(request.headers.get('Range'), size);
  if (range === null) {
    return Response.json({ error: 'range', message: 'one range the file holds' } satisfies StoreMemberRefused, { status: 416, headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes */${size}` } });
  }
  const object = await env.STORE_BYTES!.get(key, range ? { range } : undefined);
  if (object === null) return refuseMember('not-found');
  const inline = INLINE_TYPES.has(type);
  const headers = new Headers({
    'Content-Type': inline ? type : 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Content-Disposition': inline ? 'inline' : 'attachment',
  });
  // The bucket's body is of a known length, which the answer carries.
  if (!range) return new Response(object.body, { status: 200, headers });
  headers.set('Content-Range', `bytes ${range.offset}-${range.offset + range.length - 1}/${size}`);
  return new Response(object.body, { status: 206, headers });
}
