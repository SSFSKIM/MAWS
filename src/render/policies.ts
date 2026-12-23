// Main-side policies for every store frame, whatever its sandbox (E2 execution document, Design §3 and §12, G3;
// Decision Log 20, 22 and 31; P3-A M7, Decision Log 35e and 44): defence in depth for the viewer's sandboxed frames, and
// the whole defence for the PDF frame, which the trial leaves without a sandbox. A frame is judged by its ancestry: a
// `maws-artifact:` frame and every frame beneath it (Chromium's PDF viewer is a `chrome-extension:` child of the PDF's
// frame, and it is where the PDF's links are handled) may reach only its own artifact on the scheme, the PDF viewer's
// own files and `chrome://resources/`, all inside Electron. On a session (the window's default session and the capture
// partition): a request filter, a download filter and permission handlers. On a webContents (the app window, the
// capture window): a guard on subframe navigations and the WebRTC policy (CSP does not govern WebRTC, and STUN never
// passes `webRequest`). New windows and top-level navigations are already refused on every window (`window.ts`,
// `capture.ts`; the app window's through `guardWindowNavigation`). Under MAWS_E2E=1 with MAWS_E2E_OPEN_LOG set, a
// cancelled navigation (a frame's or the app window's own) or download appends
// `blocked-navigation <url>` or `blocked-download <url>` to the seam log, so the e2e sees the policies run on the real
// session and webContents.
//
// UX wave U6b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md): a file frame's URL,
// `maws-artifact://<token>/<the file's name>`, is a store frame to every decision here as it stands; the one question
// added is which web contents asks for a token (`shouldCancelForOwner`), asked first by the request filter of main's two
// partitions, with its `frame-decision` line under the e2e.
//
// The Task Board's B7 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §34, J6's first condition; the owner's
// ruling of 2026-12-02, "the public internet only"): a sealed token's frame is a store frame to every decision here, and
// gets one passage the others do not. A request from it, from beneath no other store frame, passes where its address is
// `https:` or `wss:` and `isLocalAddress` does not call it local (`sealedOf`, the file frames' tokens,
// asked of each store frame above the request's frame). Navigations, downloads and permissions stay refused for it; WebRTC
// keeps the store frames' policy, which stops UDP but not a TURN relay over TCP (a known limit, `SEALED_FRAME_POLICY`'s comment).
//
// Console attribution (Design §8, Decision Log 9) lives here too: a message an app window's artifact frame logged, read
// by the frame's URL, becomes the main-owned event `artifacts.console`, cut and rate-bounded.
//
// E2 wrote these for `maws-deliverable:`, P3-A extended them to `maws-artifact:`, and P3-L's cutover (M6b) left the
// artifact scheme alone: a `maws-deliverable:` URL is no store frame of this build.
import { appendFile } from 'node:fs/promises';
import type { Session, WebContents } from 'electron';
import { ARTIFACT_SCHEME, parseArtifactUrl } from '@shared/artifacts/scheme';
import { ARTIFACT_CONSOLE_MESSAGE_MAX, type ArtifactConsole } from '@shared/ipc/schema/artifacts';
import { isLocalAddress } from '@shared/sealed-frame/local-address'; // the Task Board's B7

const ARTIFACT_PREFIX = `${ARTIFACT_SCHEME}://`;
const isStoreUrl = (url: string | null | undefined): boolean => typeof url === 'string' && url.startsWith(ARTIFACT_PREFIX);

// Chromium's built-in PDF viewer (Electron's internal extension, a fixed id): the PDF frame asks it for its bundled
// files (`pdf_embedder.css`, measured in the trial), and the viewer's own page loads `chrome://resources/` scripts.
// These are files inside Electron, never the network. Its Save writes a `blob:` of its own origin.
const PDF_VIEWER = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/';
const PDF_VIEWER_BLOB = `blob:${PDF_VIEWER}`;
const ALLOWED_BENEATH = [ARTIFACT_PREFIX, PDF_VIEWER, 'chrome://resources/'];
const allowedBeneath = (url: string) => ALLOWED_BENEATH.some((prefix) => url.startsWith(prefix));

// ---- the decisions --------------------------------------------------------------------------------------------------

// What a frame offers of itself: Electron's WebFrameMain, or a test's stand-in.
export interface FrameLike {
  readonly url: string;
  readonly parent: FrameLike | null;
}

const MAX_DEPTH = 64; // frames nest far less deep; a bound keeps a malformed chain from looping

// Whether a frame is a store frame or lies beneath one; null when that cannot be read (Electron throws on a disposed
// frame's properties), so the caller falls back to what else it knows.
export function beneathStoreFrame(frame: FrameLike | null | undefined): boolean | null {
  try {
    let current = frame ?? null;
    for (let depth = 0; current && depth < MAX_DEPTH; depth++, current = current.parent) {
      if (isStoreUrl(current.url)) return true;
    }
    return false;
  } catch {
    return null;
  }
}

// The artifact a frame shows (fix wave 1, Decision Log 44a): read from the nearest store frame at or above it, its
// artifact id; undefined when no store frame lies above it (the app's own frames). Throws when a frame can no longer be
// read.
export function shownArtifact(frame: FrameLike | null | undefined): string | undefined {
  let current = frame ?? null;
  for (let depth = 0; current && depth < MAX_DEPTH; depth++, current = current.parent) {
    if (isStoreUrl(current.url)) return artifactIdOf(current.url);
  }
  return undefined;
}
// The artifact a `maws-artifact:` URL names (its host, as Chromium lowercases it), whatever its path.
const artifactIdOf = (url: string): string => url.slice(ARTIFACT_PREFIX.length).split(/[/?#]/, 1)[0]!.toLowerCase();

// Whether a request or navigation to `url`, made from within store frames showing `shown`, reaches an artifact other
// than the one shown: an artifact frame reaches its own artifact (any revision, its assets) and nothing of another's
// (Decision Log 44a). The app's own frames (`shown` undefined) reach every artifact.
function crossesArtifacts(url: string, shown: string | null | undefined): boolean {
  if (!url.startsWith(ARTIFACT_PREFIX) || shown === undefined) return false;
  return shown !== artifactIdOf(url);
}

// UX wave U6b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md, R1; decision 11): a file frame's host is a
// token main issued to one app window's web contents, and a scheme handler is told nothing of who asks, so the request
// filter is where the asker is judged. `ownerOf` answers for a host: undefined when it has no token's shape (an artifact's
// id, which this question leaves alone), null for a token nobody holds, else the owning web contents' id.
export type StoreHostOwner = (host: string) => number | null | undefined;

// The mod client repair's U5: whether an address is a script of a held code frame, which its worker imports (the file
// frames' tokens' `codeScriptAt`).
export type CodeScriptAt = (url: string) => boolean;

// Whether a request is a script asked by a worker of an opaque origin. Electron names no web contents and no frame for a
// worker's request, on the custom schemes too since 44.12.0 (electron#55825; before it such a request never reached the
// filter), so its kind and its initiator are all there is to know it by. A frame that can no longer be read is no worker.
function fromOpaqueWorker(details: { webContentsId?: number; frame?: FrameLike | null; resourceType?: string; initiatorOrigin?: string }): boolean {
  if (details.webContentsId !== undefined || details.resourceType !== 'script' || details.initiatorOrigin !== 'null') return false;
  try {
    return details.frame == null;
  } catch {
    return false;
  }
}

// A request for a token host, unless it comes from the web contents the token was issued to: from another one, from
// none (a request the browser itself started), and for a token nobody holds, it is cancelled. The one exception is a
// code frame's script asked by a worker (`worker`, `fromOpaqueWorker`), whose window cannot be told: what keeps another
// frame's worker from it is that worker's own policy, which names no address but its own, and the token, which only the
// owner's page and the frame itself hold. The frame's document, a file's token and a sealed one stay the owner's alone.
export function shouldCancelForOwner(details: { url: string; webContentsId: number | undefined; ownerOf: StoreHostOwner; worker?: boolean; codeScriptAt?: CodeScriptAt }): boolean {
  if (!isStoreUrl(details.url)) return false;
  const owner = details.ownerOf(artifactIdOf(details.url));
  if (owner === undefined || owner === details.webContentsId) return false;
  return !(details.worker === true && details.codeScriptAt?.(details.url) === true);
}

// The Task Board's B7: whether a host is a held sealed token (the file frames' tokens' `sealedOf`).
export type SealedHost = (host: string) => boolean;

// Whether a frame lies beneath a sealed token's frame and beneath no other store frame: every store frame at or above it
// is a sealed token, and there is at least one. Null when that cannot be read: a frame Electron has disposed, or a chain
// deeper than MAX_DEPTH, whose top was never reached, so a store frame of another kind may stand above.
export function beneathSealedFrame(frame: FrameLike | null | undefined, sealedOf: SealedHost): boolean | null {
  try {
    let current = frame ?? null;
    let sealed = false;
    for (let depth = 0; current && depth < MAX_DEPTH; depth++, current = current.parent) {
      if (!isStoreUrl(current.url)) continue;
      if (!sealedOf(artifactIdOf(current.url))) return false; // a file's frame or an artifact's above it: judged as that frame
      sealed = true;
    }
    if (current) return null; // the walk stopped at its cap, short of the top
    return sealed;
  } catch {
    return null;
  }
}

// J6's one passage: the web, and the public part of it alone, judged on the address as written. A sealed frame passes
// over `https:` and `wss:` alone, as its policy allows and the owner's https-only ruling says; the cancel for an
// unreadable frame judges every web scheme, so plain `http:` and `ws:` to a local address stay cancelled there.
const WEB_SCHEMES = new Set(['http:', 'https:', 'ws:', 'wss:']);
const SECURE_WEB_SCHEMES = new Set(['https:', 'wss:']);
function schemeIn(schemes: ReadonlySet<string>, url: string): boolean {
  try {
    return schemes.has(new URL(url).protocol);
  } catch {
    return false;
  }
}
const webScheme = (url: string): boolean => schemeIn(WEB_SCHEMES, url);
const publicWeb = (url: string): boolean => schemeIn(SECURE_WEB_SCHEMES, url) && !isLocalAddress(url);

// The cancel for a frame that can no longer be read (see `shouldCancelRequest`): its own rule, so the listener can log
// each request it refuses and a wrong block shows in main's log instead of failing silently.
export function unknownFrameToLocal(details: { url: string; initiatorOrigin?: string; sealed?: boolean | null }): boolean {
  return details.sealed === null && details.initiatorOrigin === 'null' && webScheme(details.url) && isLocalAddress(details.url);
}

// What main's log says of a request `unknownFrameToLocal` cancelled: the address's host and the resource's type, never
// its path or query, which may carry what a page sent.
export function unknownFrameLine(url: string, resourceType: string | undefined): string {
  return `[frame-policies] cancelled a request from a frame that could not be read, to a local address: ${new URL(url).host} ${resourceType ?? 'unknown'}`;
}

// A request whose frame is (or lies beneath) a store frame, or whose initiator is the scheme (an unsandboxed frame
// reports it; a sandboxed one reports the opaque "null"), for anything outside the scheme, the PDF viewer's files and
// `chrome://resources/`: http, https, ws, wss and file alike. `data:` and `blob:` never reach `webRequest`. Unlike the
// navigation guard, a frame that can no longer be read counts as not beneath one here (only an initiator in the scheme
// still cancels): safe because every scheme answer that can run script carries a CSP without network sources
// (`protocol.ts`), so the frame's own policy refuses what this filter lets by. Fix wave 1 (Decision Log 44a): also a
// request from within an artifact frame (`shown`, `shownArtifact` of its frame) for another artifact, unless the app
// made it: an initiator that is exactly the app's renderer origin (`appOrigin`, fix wave 2), the app pointing its frame
// elsewhere; no other origin is trusted, an opaque one, a store frame's or the PDF viewer's included.
// The Task Board's B7 (J6's first condition): `sealed`, `beneathSealedFrame` of the request's frame, given only where
// sealed tokens can exist (main's two partitions; the render host's pass none). A request beneath a sealed frame alone
// passes to the public web and nothing else: it is decided before the allowances a legacy store frame has (the PDF
// viewer's files, `chrome://resources/`), so only the scheme's own address is left to it, its own token alone (another
// was refused above, and the owner's check judges its own). A frame that can no longer be read may have been a sealed one, whose policy
// lets it fetch over https: so a request from such a frame with an opaque initiator, to a web address that is local, is
// cancelled too, where the old rule leaned on a frame's policy having no network at all.
export function shouldCancelRequest(details: { url: string; beneath: boolean | null; initiatorOrigin?: string; shown?: string | null; appOrigin?: string | null; sealed?: boolean | null }): boolean {
  const fromApp = details.appOrigin != null && details.initiatorOrigin === details.appOrigin;
  if (!fromApp && crossesArtifacts(details.url, details.shown)) return true;
  if (details.sealed === true) return !(isStoreUrl(details.url) || publicWeb(details.url));
  if (unknownFrameToLocal(details)) return true;
  if (allowedBeneath(details.url)) return false;
  return details.beneath === true || isStoreUrl(details.initiatorOrigin);
}

// A subframe navigation of a frame that is (or lies beneath) a store frame, or asked by one, to anything outside the
// same three. The app never points a store frame elsewhere (a version switch stays in the scheme; React
// removes the frame rather than navigating it away). A frame that can no longer be read counts as beneath one.
// Fix wave 1 (Decision Log 44a): a navigation an artifact frame asks for (`initiatorShows`, `shownArtifact` of the
// initiator) to another artifact is prevented too; the app's own (initiator outside every store frame) is not.
export function shouldBlockFrameNavigation(details: { url: string; frameBeneath: boolean | null; initiatorBeneath: boolean | null; initiatorShows?: string | null }): boolean {
  if (crossesArtifacts(details.url, details.initiatorShows)) return true;
  if (allowedBeneath(details.url)) return false;
  return details.frameBeneath !== false || details.initiatorBeneath === true;
}

// A download whose URL, or any URL of its redirect chain, is the scheme's or the PDF viewer's save (`blob:` of its
// origin). Electron's DownloadItem reports no referrer; a sandboxed frame without `allow-downloads` cannot start one at
// all. The app's own page never downloads (exports go through main's save dialog), and its blobs are `blob:file:`.
export function shouldCancelDownload(details: { url: string; urlChain: readonly string[] }): boolean {
  return [details.url, ...details.urlChain].some((url) => isStoreUrl(url) || url.startsWith(PDF_VIEWER_BLOB));
}

// The app-wide policy (`window.ts`) leaves the scheme's answers alone: each carries its own (`protocol.ts`). It leaves
// the PDF viewer's own pages alone too: they carry Chromium's policy, and the app's (`script-src 'self'`) refuses the
// `chrome://resources` scripts the viewer is built from, so a PDF frame stayed an empty viewer (the PDF trial).
export function isCspExempt(url: string): boolean {
  return isStoreUrl(url) || url.startsWith(PDF_VIEWER);
}

// Whether a permission request or check comes from a store frame, by every origin Electron reports for it.
// (Permission details carry no frame, so no ancestry: the only frames that can lie beneath a store frame are the
// scheme's own, whose origin is the scheme, and the PDF viewer's, whose needs are Chromium's and keep the default.)
export function isStoreFramePermission(origins: readonly (string | null | undefined)[]): boolean {
  return origins.some(isStoreUrl);
}

type ConsoleDetails = { frame: { url: string } | null; level: string; message: string; lineNumber: number; sourceId: string };

// A console message's level, text, line and source as `artifacts.console` carries them (cut to its schema's bound),
// and the frame's URL; null for a level it does not carry or a frame that can no longer be read.
type ConsoleFields = Pick<ArtifactConsole, 'level' | 'message' | 'line' | 'source'>;
function consoleParts(details: ConsoleDetails): { url: string; fields: ConsoleFields } | null {
  const level = details.level;
  if (level !== 'error' && level !== 'warning') return null;
  let url: string | null;
  try {
    url = details.frame?.url ?? null;
  } catch {
    url = null;
  }
  if (url === null) return null;
  return {
    url,
    fields: {
      level,
      message: details.message.slice(0, ARTIFACT_CONSOLE_MESSAGE_MAX),
      line: Number.isInteger(details.lineNumber) ? details.lineNumber : null,
      source: details.sourceId ? details.sourceId.slice(0, ARTIFACT_CONSOLE_MESSAGE_MAX) : null,
    },
  };
}

// A console message of an artifact frame (`maws-artifact:`), as `artifacts.console` carries it; null for anything else.
export function artifactConsoleMessageOf(details: ConsoleDetails): ArtifactConsole | null {
  const parts = consoleParts(details);
  const target = parts && parseArtifactUrl(parts.url);
  return target ? { artifactId: target.artifactId, revision: target.revision === 'live' ? null : target.revision, ...parts!.fields } : null;
}

// The console's rate bound: at most CONSOLE_BURST messages per (artifactId, revision) in any CONSOLE_WINDOW_MS window;
// the rest of that window is dropped. 50 is what the renderer's ring buffer keeps per key, so
// a page logging in a loop costs at most one buffer's worth of IPC every ten seconds.
export const CONSOLE_BURST = 50;
export const CONSOLE_WINDOW_MS = 10_000;
const CONSOLE_KEYS_PRUNE_AT = 256;

export function consoleLimiter(now: () => number = Date.now): (message: ArtifactConsole) => boolean {
  const windows = new Map<string, { start: number; count: number }>();
  return (message) => {
    const at = now();
    const key = `${message.artifactId}/${message.revision ?? 'live'}`;
    let window = windows.get(key);
    if (!window || at - window.start >= CONSOLE_WINDOW_MS) {
      if (windows.size >= CONSOLE_KEYS_PRUNE_AT) for (const [k, w] of windows) if (at - w.start >= CONSOLE_WINDOW_MS) windows.delete(k);
      window = { start: at, count: 0 };
      windows.set(key, window);
    }
    window.count++;
    return window.count <= CONSOLE_BURST;
  };
}

// ---- installing them ------------------------------------------------------------------------------------------------

// `shownArtifact` of a frame read from an Electron event; `unreadable` answers for a frame that can no longer be read
// (by default undefined: the frame's own CSP holds).
function shownRead(read: () => FrameLike | null | undefined, unreadable: () => string | undefined = () => undefined): string | undefined {
  try {
    return shownArtifact(read());
  } catch {
    return unreadable();
  }
}

// `beneathStoreFrame` of a frame read from an Electron event, whose getter itself throws for a disposed frame.
function beneathRead(read: () => FrameLike | null | undefined): boolean | null {
  try {
    return beneathStoreFrame(read());
  } catch {
    return null;
  }
}

// `beneathSealedFrame` of a frame read from an Electron event, whose getter itself throws for a disposed frame. A request
// that names no frame at all is unknown too: it may have been a sealed frame's.
function sealedRead(read: () => FrameLike | null | undefined, sealedOf: SealedHost): boolean | null {
  try {
    const frame = read();
    return frame == null ? null : beneathSealedFrame(frame, sealedOf);
  } catch {
    return null;
  }
}

export type SeamEnv = NodeJS.ProcessEnv; // MAWS_E2E and MAWS_E2E_OPEN_LOG, the e2e's seam log (as the files service reads them)

// One write at a time, so the log keeps the order the policies ran in (two concurrent appends may land either way). UX wave
// U6b-2: exported, so the file frames' responder writes its `frame-entry` line through the same ordered writer as the
// request filter's `frame-decision` line.
let seamWrites: Promise<void> = Promise.resolve();
export function writeSeam(env: SeamEnv, line: string): void {
  const path = env.MAWS_E2E_OPEN_LOG;
  if (env.MAWS_E2E !== '1' || !path) return;
  seamWrites = seamWrites.then(() => appendFile(path, `${line}\n`)).catch((error: unknown) => console.warn('[artifacts] could not write the e2e seam log', error));
}

// One webContents' own request filter, consulted before the frame policies (P3-A M7 fix wave 1: the export's PDF
// printer, Decision Log 44b): `cancel` answers whether to cancel a request that webContents makes. A session has one
// `onBeforeRequest` listener, so a window that needs more than the frame policies registers here. Answers the removal.
const ownFilters = new Map<number, (url: string) => boolean>();
export function restrictRequests(webContentsId: number, cancel: (url: string) => boolean): () => void {
  ownFilters.set(webContentsId, cancel);
  return () => {
    if (ownFilters.get(webContentsId) === cancel) ownFilters.delete(webContentsId);
  };
}

// The app's renderer origin as Chromium reports it for a request the app page starts (fix wave 2): the dev server's
// origin in development; `file://` for the page loaded from the app's files (a file page's origin, which `URL` would call
// opaque).
export function appOriginOf(appUrl: string): string {
  return appUrl.startsWith('file:') ? 'file://' : new URL(appUrl).origin;
}

// The session's request filter (its only `onBeforeRequest` listener: nothing else in main installs one) and download
// filter. `appOrigin`: the app's renderer origin (`appOriginOf`), the one initiator trusted to reach every artifact.
// UX wave U6b-2: `ownerOf`, the file frames' tokens (main's two partitions; the render host passes none): the owner's check
// is the listener's first question, before a webContents' own filter, so the export's printer window is judged too. Under
// MAWS_E2E=1 every request for a host `ownerOf` answers for writes `frame-decision <pass|cancel> <id|none> <method> <url>`,
// the listener's whole answer, so the e2e can walk each one against the responder's entries. The Task Board's B7:
// `sealedOf`, the same tokens' (main's two partitions), which gives a sealed token's frame its passage to the public web.
// `codeScriptAt`, the same tokens' (the window's session alone), which lets a code frame's worker import its scripts.
export function installFramePolicies(session: Session, env: SeamEnv, appOrigin: string | null = null, ownerOf?: StoreHostOwner, sealedOf?: SealedHost, codeScriptAt?: CodeScriptAt): void {
  session.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
    const own = details.webContentsId === undefined ? undefined : ownFilters.get(details.webContentsId);
    const sealed = sealedOf === undefined ? undefined : sealedRead(() => details.frame, sealedOf);
    const cancel =
      (ownerOf !== undefined && shouldCancelForOwner({ url: details.url, webContentsId: details.webContentsId, ownerOf, worker: fromOpaqueWorker(details), codeScriptAt })) ||
      (own ? own(details.url) : shouldCancelRequest({ url: details.url, beneath: beneathRead(() => details.frame), initiatorOrigin: details.initiatorOrigin, shown: shownRead(() => details.frame), appOrigin, ...(sealed !== undefined && { sealed }) }));
    if (cancel && !own && unknownFrameToLocal({ url: details.url, initiatorOrigin: details.initiatorOrigin, sealed })) console.warn(unknownFrameLine(details.url, details.resourceType));
    if (ownerOf && isStoreUrl(details.url) && ownerOf(artifactIdOf(details.url)) !== undefined) writeSeam(env, `frame-decision ${cancel ? 'cancel' : 'pass'} ${details.webContentsId ?? 'none'} ${details.method} ${details.url}`);
    callback({ cancel });
  });
  session.on('will-download', (event, item) => {
    if (!shouldCancelDownload({ url: item.getURL(), urlChain: item.getURLChain() })) return;
    event.preventDefault();
    item.cancel();
    writeSeam(env, `blocked-download ${item.getURL()}`);
  });
}

// Permissions (the session's only handlers: nothing else in main installs one). `all`: the capture partition, which
// holds nothing but captures, denies every request and check. `store-frames`: the app's session denies a store frame's
// and keeps Electron's default (granted) for everything else, the app page and the PDF viewer included, but for
// the checks Electron itself denies to every origin: an installed check handler replaces that built-in denial.
const DENIED_EVERYWHERE = new Set(['deprecated-sync-clipboard-read']); // Electron 32+ denies it when no handler is set

export function guardPermissions(session: Session, scope: 'all' | 'store-frames'): void {
  if (scope === 'all') {
    session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.setPermissionCheckHandler(() => false);
    return;
  }
  session.setPermissionRequestHandler((_contents, _permission, callback, details) => {
    const { requestingUrl, securityOrigin } = details as { requestingUrl?: string; securityOrigin?: string };
    callback(!isStoreFramePermission([requestingUrl, securityOrigin]));
  });
  session.setPermissionCheckHandler(
    (_contents, permission, requestingOrigin, details) =>
      !DENIED_EVERYWHERE.has(permission) && !isStoreFramePermission([requestingOrigin, details.requestingUrl, details.securityOrigin]),
  );
}

// A window's guard on its frames' navigations, and its WebRTC policy.
export function guardFrames(contents: WebContents, env: SeamEnv): void {
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  contents.on('will-frame-navigate', (event) => {
    const frameBeneath = beneathRead(() => event.frame);
    const initiatorBeneath = beneathRead(() => event.initiator);
    // an initiator that can no longer be read is judged by the frame it navigates (Decision Log 44a)
    const initiatorShows = shownRead(() => event.initiator, () => shownRead(() => event.frame));
    if (!shouldBlockFrameNavigation({ url: event.url, frameBeneath, initiatorBeneath, initiatorShows })) return;
    event.preventDefault();
    writeSeam(env, `blocked-navigation ${event.url}`);
  });
}

// The app window's guard on its own navigations (`window.ts`): the page never navigates, so every one is refused, and
// written to the seam log as a frame's is (P4 W2-C, tracker 2026-10-06): a PDF's link reaches here, since Chromium's
// viewer navigates the window itself. `reloads` (development, the dev server's page): a navigation to the page's own URL
// is let through, since that is how a page's own `location.reload()` reaches `will-navigate` (Vite's full reload, and the
// transcript store's on a hot update: tracker 2026-09-28); a built app's page never reloads itself this way.
export function guardWindowNavigation(contents: WebContents, env: SeamEnv, { reloads = false }: { reloads?: boolean } = {}): void {
  contents.on('will-navigate', (event) => {
    if (reloads && event.url === contents.getURL()) return;
    event.preventDefault();
    writeSeam(env, `blocked-navigation ${event.url}`);
  });
}

// An app window's artifact frames' errors and warnings, as `artifacts.console` (the capture window's go into the
// screenshot's result instead: `capture.ts`), at most CONSOLE_BURST per artifact revision per window of time.
export function attributeConsole(contents: WebContents, emit: (name: 'artifacts.console', payload: ArtifactConsole) => unknown, now?: () => number): void {
  const admit = consoleLimiter(now);
  contents.on('console-message', (event) => {
    const artifact = artifactConsoleMessageOf(event);
    if (artifact && admit(artifact)) emit('artifacts.console', artifact);
  });
}
