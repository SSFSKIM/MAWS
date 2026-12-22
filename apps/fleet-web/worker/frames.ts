// The frame host's Worker (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M2; the composite's D9): one
// document, made for one deployment, in which a block of HTML from a task runs on a site that is not Fleet Web's. The
// host reads nothing and logs nothing: a frame's address is `<frame origin>/#<ticket>`, and a fragment never leaves the
// browser, so the page hands the block over in the browser and no request here differs from another. `GET /` answers
// the document, whatever its query; any other path or method is a 404.
import { frameHeaders } from './policy';

type FramesEnv = { SITE_ORIGIN: string };

/** A frame's first message, to its parent at the site's origin: the ticket from its own fragment. */
export type FrameReady = { fleetFrame: 1; ready: string };
/** The page's one answer, to the iframe it made for that ticket, with '*' (the frame's origin is opaque). */
export type FrameDocument = { fleetFrame: 1; ticket: string; document: string };

/** What the frame's script reaches of its window: typed here, since the Workers' types hold no DOM. */
export type FrameWindow = {
  readonly parent: unknown;
  readonly location: { readonly hash: string };
  readonly document: { open(): unknown; write(html: string): void; close(): void };
  addEventListener(type: 'message', listener: (event: { source: unknown; origin: string; data: unknown }) => void): void;
};

/**
 * The frame's half of the hand-off, run as the document's one script over its own window. Where it is its own top
 * window it does nothing. Otherwise it tells its parent it is ready, addressed to the site's origin so that no other
 * parent is told, and takes one message: from its parent, at the site's origin, carrying its own ticket. It writes that
 * document in its own place, where the response's policy and its opaque origin still hold. Inlined by its source text,
 * so it reaches nothing but its two arguments.
 */
export function frameScript(siteOrigin: string, frame: FrameWindow): void {
  const parent = frame.parent as FrameWindow & { postMessage(message: FrameReady, targetOrigin: string): void };
  if (parent === frame) return;
  const ticket = frame.location.hash.slice(1);
  if (ticket === '') return;
  let written = false;
  frame.addEventListener('message', (event) => {
    if (written || event.source !== parent || event.origin !== siteOrigin) return;
    const data = event.data as Partial<FrameDocument> | null;
    if (data === null || typeof data !== 'object' || data.fleetFrame !== 1 || data.ticket !== ticket || typeof data.document !== 'string') return;
    written = true;
    frame.document.open();
    frame.document.write(data.document);
    frame.document.close();
  });
  parent.postMessage({ fleetFrame: 1, ready: ticket }, siteOrigin);
}

/** The one document of a deployment, its script inline (the frame's policy allows inline script; the site's does not). */
export function frameDocument(siteOrigin: string): string {
  // An origin holds no `<`, but the script is in HTML: escaped all the same, so no value can close the element.
  const origin = JSON.stringify(siteOrigin).replace(/</g, '\\u003c');
  return `<!doctype html><html><head><meta charset="utf-8"><title></title></head><body><script>(${frameScript.toString()})(${origin}, window);</script></body></html>`;
}

// Typed with the Fetch API alone, so the page's and the suites' programs read this module as the Workers' does.
export default {
  async fetch(request: Request, env: FramesEnv): Promise<Response> {
    if (!env.SITE_ORIGIN) return new Response(null, { status: 503 });
    const { pathname } = new URL(request.url);
    if (request.method !== 'GET' || pathname !== '/') return new Response(null, { status: 404 });
    return new Response(frameDocument(env.SITE_ORIGIN), { headers: frameHeaders(env.SITE_ORIGIN) });
  },
};
