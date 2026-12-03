// The hosted store's calls over the hub, as the machine (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md,
// M1; the calls are H0's, apps/org-protocol/src/store-sync.ts). A JSON call goes through `hubRequest`, its answer read
// whole under the request deadline. A file never is: its upload streams from the kind's path as a file-backed Blob,
// which `fetch` sends with its length set and never reads whole, under a stall bound (no byte moved for `stallMs`) in
// place of a total deadline. Its `Content-Length` is the size the record's envelope names, which the hub holds a PUT to
// (a chunked body is refused); a file whose size on disk is not that size is not sent.
//
// Every answer is told to the caller as the hub gave it: the engine holds it to its guard and to its call. Nothing here
// logs a body.
import { openAsBlob } from 'node:fs';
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
 */
export async function putFile(deps: HubDeps, target: HubTarget, file: { sha256: Hex64; size: number; path: string }, stallMs: number): Promise<CallResult | { ok: false; local: string } | { ok: false; size: number }> {
  let blob: Blob;
  try {
    blob = await openAsBlob(file.path);
  } catch (error) {
    return { ok: false, local: (error as NodeJS.ErrnoException).code ?? 'not opened' };
  }
  if (blob.size !== file.size) return { ok: false, size: blob.size };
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
