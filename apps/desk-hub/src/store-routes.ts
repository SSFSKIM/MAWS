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
import { isHex64, isStoreList, isStoreRecordsCall, STORE_CALL_MAX_BYTES, STORE_PATHS, STORE_REFUSALS, type StoreRefused } from 'org-protocol';
import { readLimited } from './drain';
import { storeConfig, type Env } from './env';
import type { AccessIdentity } from './identity/access';
import type { Registry } from './objects/registry';
import { storeObjectName, type Answer, type Store } from './objects/store';
import { UPLOAD_BOUND_MS } from './objects/store-times';

type Refusal = keyof typeof STORE_REFUSALS;

const json = (status: number, body: unknown) => Response.json(body, { status });
const refuse = (error: Refusal, message?: string) => json(STORE_REFUSALS[error], { error, ...(message ? { message } : {}) } satisfies StoreRefused);
const answered = <T>(answer: Answer<T>) => (answer.ok ? json(200, answer.value) : refuse(answer.error as Refusal, answer.message));

const BYTES = new RegExp(`^${STORE_PATHS.bytes}([0-9a-f]{64})$`);

/** Whether the Worker hands this request to `storeRoute`: the store is on and the path is one of its machine's. */
export function isStoreRoute(env: Env, pathname: string): boolean {
  return pathname.startsWith('/machine/store/') && storeConfig(env) !== null;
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

/** A store request, for the identity Access admitted. */
export async function storeRoute(request: Request, url: URL, env: Env, registry: DurableObjectStub<Registry>, identity: AccessIdentity): Promise<Response> {
  const { pathname } = url;
  const { method } = request;
  const bytes = BYTES.exec(pathname);
  const call = method === 'POST' && (pathname === STORE_PATHS.list || pathname === STORE_PATHS.records);
  if (!call && !(bytes && method === 'PUT')) return refuse('not-found');
  const machine = await registry.storeMachine(identity);
  if (!machine.ok) return json(machine.status, { error: machine.error, ...(machine.message ? { message: machine.message } : {}) });
  const store = env.STORE.get(env.STORE.idFromName(storeObjectName(machine.value.org, machine.value.ref)));
  if (bytes) return upload(request, env, store, bytes[1]);
  const body = await callBody(request);
  if (body instanceof Response) return body;
  if (pathname === STORE_PATHS.list) {
    if (!isStoreList(body)) return refuse('bad-shape', 'the body is a StoreList');
    return answered(await store.takeList(body));
  }
  if (!isStoreRecordsCall(body)) return refuse('bad-shape', 'the body is a StoreRecordsCall');
  return answered(await store.takeRecords(body));
}

/** True for the fixed-length stream's own failure of a body longer or shorter than its declared length: workerd's
 * `TypeError`s "Attempt to write too many bytes through a FixedLengthStream." and "FixedLengthStream did not see all
 * expected bytes before close()." */
const lengthMismatch = (error: unknown) => error instanceof TypeError && error.message.includes('FixedLengthStream');

/** True for the bucket's refusal of bytes whose SHA-256 is not the checksum given (its `BadDigest`). */
const badDigest = (error: unknown) => error instanceof Error && /BadDigest|checksum you specified did not match/i.test(error.message);

async function upload(request: Request, env: Env, store: DurableObjectStub<Store>, sha256: string): Promise<Response> {
  if (!isHex64(sha256)) return refuse('not-found');
  const header = request.headers.get('Content-Length');
  const length = header !== null && /^(0|[1-9][0-9]{0,15})$/.test(header) ? Number(header) : null;
  const admitted = await store.admitBytes(sha256, length);
  if (!admitted.ok) return answered(admitted);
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
        if (badDigest(error)) return refuse('hash-mismatch', 'the bytes do not hash to the file’s name');
        if (late) return json(503, { error: 'hub-unavailable', message: 'the upload passed its bound: send it again' });
        if (pipe !== null && lengthMismatch(pipe.error)) return refuse('bad-shape', 'the body is not as long as its Content-Length');
        throw error;
      }
      await piped;
    }
  } catch (error) {
    if (badDigest(error)) return refuse('hash-mismatch', 'the bytes do not hash to the file’s name');
    throw error;
  } finally {
    clearTimeout(timer);
  }
  return answered(await store.bytesHeld(sha256, size, admission));
}
