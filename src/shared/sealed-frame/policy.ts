// The sealed frame's policy (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §33, Y27;
// the owner's rulings of 2026-12-02 on a frame's network and links): the content policy every surface serves a sealed
// frame's document under, the local page's frame host and main's sealed token alike, so one block behaves the same on
// both. Neutral: it imports nothing, and names nothing of the board or of the question sheet, which both frame by it.
//
// `sandbox allow-scripts` with no other token: without `allow-same-origin` the document's origin is opaque, opened alone
// as well as framed (the policy, not the frame's attribute, makes it so); without `allow-top-navigation`, `allow-forms`
// and `allow-popups` it moves no page, submits nothing and opens no window (a frame's link is opened by its parent, on a
// live press, Y27). Its network is `https:` and `wss:` alone, with `data:`, `blob:` and inline script: a library from a
// CDN loads, and every plain `http:` or `ws:` request is refused before it is sent (the owner's https-only ruling). No
// nested frame, no plugin, no base and no form target.
// Known limits (the composite's D9); the first two are measured in lane-a's in-app cases, the third in spikes/viewer-frame/FINDINGS.md:
// - a page can reach a local https or wss service through a public name that points at this machine: every check judges the address as written, never what its name resolves to;
// - in the app WebTransport is not held to the public internet at all: Chromium 152 has no switch that removes it, its local network check does not treat a `maws-artifact:` document as public, and `--disable-quic` does not reach it;
// - a page can reach a TURN relay it names over TCP, a local one included: WebRTC is governed by neither CSP nor main's request filter (the tracker's E2 row).

export const SEALED_FRAME_POLICY = "sandbox allow-scripts; default-src https: wss: data: blob: 'unsafe-inline' 'unsafe-eval'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

/** The most bytes a sealed frame's document may hold, as UTF-8. */
export const SEALED_DOCUMENT_MAX = 256 * 1024;
