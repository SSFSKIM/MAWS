// The hosted store's calls over the hub, as the machine (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md,
// M1 and M3; the calls are H0's, apps/org-protocol/src/store-sync.ts). A JSON call goes through `hubRequest`, its answer
// read whole under the request deadline. A file never is: its upload streams from the kind's path as a file-backed Blob,
// which `fetch` sends with its length set and never reads whole, and a press's file is streamed to disk as it comes, each
// under a stall bound (no byte moved for `stallMs`) in place of a total deadline. An upload's `Content-Length` is the size
// the record's envelope names, which the hub holds a PUT to (a chunked body is refused); a file whose size on disk is not
// that size is not sent. A fetched file is hashed and counted as it is written, and given up past its bound.
//
// Every answer is told to the caller as the hub gave it: the engine holds it to its guard and to its call. Nothing here
// logs a body.
import { createHash } from 'node:crypto';
import { openAsBlob } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { isStoreRefused, STORE_REFUSALS, storeBytesPath, type Hex64, type StoreRefused } from 'org-protocol';
import { hubRequest, type HubDeps } from '../hub-http';
import type { HubTarget } from '../hub-link';

/** What a call came to: the hub's answer (200), one of the store's refusals, or a failure (the network, a timeout, another status, a refusal out of shape). */
export type CallResult = { ok: true; answer: unknown } | { ok: false; refused: StoreRefused['error'] } | { ok: false; failed: string };

const credentialHeaders = (target: HubTarget): Record<string, string> => ({ 'CF-Access-Client-Id': target.credentials.clientId, 'CF-Access-Client-Secret': target.credentials.clientSecret });

/** A refusal is the store's only where its name is one of `STORE_REFUSALS` and its status the one that name is answered under. */
async function resultOf(response: Response): Promise<CallResult> {
  const text = await response.text().catch(() => '');
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { ok: false, failed: `${response.status} with an answer that is not JSON` };
  }
  if (response.status === 200) return { ok: true, answer: body };
  if (isStoreRefused(body) && STORE_REFUSALS[body.error] === response.status) return { ok: false, refused: body.error };
  return { ok: false, failed: `${response.status}` };
}

/** A JSON call of the store: `path`, with `body`. */
export async function storeCall(deps: HubDeps, target: HubTarget, path: string, body: unknown): Promise<CallResult> {
  try {
    return await resultOf(await hubRequest(deps, target.hub, path, { credentials: target.credentials, body }));
  } catch (error) {
    return { ok: false, failed: (error as Error).message };
  }
}

/**
 * A file's upload: what the hub answered; `local` when the file could not be opened here (gone since the kind named it,
 * say), or `size` when it is not `size` bytes long. Neither sends anything: each is this machine's, not the call's.
 * `fence` is asked once the file is open and its size checked, immediately before the PUT, since opening it awaits and
 * its record's owners may have narrowed meanwhile: false sends nothing, and answers `fenced`.
 */
export async function putFile(deps: HubDeps, target: HubTarget, file: { sha256: Hex64; size: number; path: string }, stallMs: number, fence: () => Promise<boolean>): Promise<CallResult | { ok: false; local: string } | { ok: false; size: number } | { ok: false; fenced: true }> {
  let blob: Blob;
  try {
    blob = await openAsBlob(file.path);
  } catch (error) {
    return { ok: false, local: (error as NodeJS.ErrnoException).code ?? 'not opened' };
  }
  if (blob.size !== file.size) return { ok: false, size: blob.size };
  if (!(await fence())) return { ok: false, fenced: true };
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const moved = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(new Error(`no byte moved for ${stallMs} ms`)), stallMs);
  };
  // The Blob's own stream, each chunk counted as a byte moved: `fetch` reads a Blob body through `stream()`, and sends
  // its length as it is
  const stream = blob.stream.bind(blob);
  Object.defineProperty(blob, 'stream', {
    value: () =>
      stream().pipeThrough(
        new TransformStream({
          transform(chunk, out) {
            moved();
            out.enqueue(chunk);
          },
        }),
      ),
  });
  moved();
  try {
    const response = await deps.fetch(`${target.hub}${storeBytesPath(file.sha256)}`, {
      method: 'PUT',
      // no `content-length` here: `fetch` sets it from the Blob, which is `file.size` long
      headers: { ...credentialHeaders(target), 'content-type': 'application/octet-stream' },
      body: blob,
      redirect: 'manual',
      signal: controller.signal,
    });
    moved();
    return await resultOf(response);
  } catch (error) {
    return { ok: false, failed: controller.signal.aborted ? String((controller.signal.reason as Error | undefined)?.message ?? 'aborted') : (error as Error).message };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A press's file fetched to `path` (made new, private), streamed as it comes: `ok` with its size where its bytes are its
 * name's; `missing` where they will not come right (the hub has no such file, its bytes are not its name's, or it passes
 * `maxBytes`); `failed` for the network, a stall, a body cut short, a disk that refused the write, or any other answer.
 * A file is `ok` only once every byte hashed was written whole to `path`; a local file that cannot be opened or written
 * ends the fetch at once. Whatever was written is the caller's to remove.
 */
export async function getFile(deps: HubDeps, target: HubTarget, sha256: Hex64, path: string, limits: { stallMs: number; maxBytes: number }): Promise<{ ok: true; size: number } | { ok: false; missing: 'not-found' | 'hash-mismatch' | 'too-large' } | { ok: false; failed: string }> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const moved = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(new Error(`no byte moved for ${limits.stallMs} ms`)), limits.stallMs);
  };
  moved();
  let file: FileHandle | null = null;
  try {
    const response = await deps.fetch(`${target.hub}${storeBytesPath(sha256)}`, { method: 'GET', headers: credentialHeaders(target), redirect: 'manual', signal: controller.signal });
    moved();
    if (response.status !== 200) {
      const result = await resultOf(response);
      if (!result.ok && 'refused' in result && result.refused === 'not-found') return { ok: false, missing: 'not-found' };
      return { ok: false, failed: result.ok ? `${response.status}` : 'refused' in result ? result.refused : result.failed };
    }
    const header = response.headers.get('content-length');
    const length = header !== null && /^\d+$/.test(header) ? Number(header) : null;
    if ((length ?? 0) > limits.maxBytes || response.body === null) {
      controller.abort();
      return response.body === null ? { ok: false, failed: 'no body' } : { ok: false, missing: 'too-large' };
    }
    const hash = createHash('sha256');
    let size = 0;
    file = await open(path, 'wx', 0o600);
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      moved();
      size += value.byteLength;
      if (size > limits.maxBytes) {
        controller.abort();
        return { ok: false, missing: 'too-large' };
      }
      hash.update(value);
      // a write may take fewer bytes than it was given: the rest is written until the chunk is whole
      for (let at = 0; at < value.byteLength; ) {
        const { bytesWritten } = await file.write(value, at, value.byteLength - at);
        if (bytesWritten <= 0) throw new Error('the disk took no byte');
        at += bytesWritten;
      }
    }
    if (length !== null && length !== size) return { ok: false, failed: 'the file was cut short' };
    // closed before it is called whole: a close that fails is a write that failed
    const written = file;
    file = null;
    await written.close();
    return hash.digest('hex') === sha256 ? { ok: true, size } : { ok: false, missing: 'hash-mismatch' };
  } catch (error) {
    return { ok: false, failed: controller.signal.aborted ? String((controller.signal.reason as Error | undefined)?.message ?? 'aborted') : (error as Error).message };
  } finally {
    clearTimeout(timer);
    // whatever ended the attempt (a local file that could not be opened or written among it), the transfer ends with it
    if (!controller.signal.aborted) controller.abort(new Error('the fetch ended'));
    await file?.close().catch(() => {});
  }
}
