# Container spike: a sandboxed iframe on a per-app origin, or a `WebContentsView` per app?

Spike for third-party apps in MAWS: web bundles shown full-pane, with a small host-drawn thread (bubble, composer
bar, card) floating over them. Run 2026-11-20 on the MacBook (arm64, 120 Hz display), on the repository's Electron
44.4.5 (Chromium 152.0.7977.130); the yes/no checks repeated on Electron 45.4.1 (Chromium 156.0.8078.100). Harness:
`main.mjs` (suites), `lib.mjs` (schemes, handler, footprint reader), `pages.mjs` (host page and app pages),
`run.mjs`, `show.mjs`, `compare.mjs`; results under `runs/`.

**Load.** The brief expected a 1-minute load near 60. During the runs of record it was 4.6 to 11.8, below the
project's 20, but the Mac was in use by other work throughout, so every timing here is **indicative**. Each row of
`runs/*/results.json` carries the load at that row; the tables give it per group.

## Recommendation

**(a) A small inline view: an iframe, `sandbox="allow-scripts allow-same-origin"`, on the app's own origin
`ext-app://<appid>/` of a privileged scheme.** It gets its own renderer process (one per app, shared by every frame of
that app), the full capability set except cross-origin isolation, per-app IndexedDB and OPFS, costs about 21 to 25 MB
per extra app, reveals in 15 to 25 ms when prewarmed, and host DOM draws over it with no extra machinery. The opaque
origin (`allow-scripts` alone) adds no process isolation (it is already out of process) and takes away storage and
same-origin workers, so use it only for content that must have no storage. Never show third-party content in a frame
on MAWS's own origin: that frame shares the host's process, and a 2 s busy loop in it froze the host for 2 s
(rAF max 1992 ms, timer lag 1991 ms, main-to-host round trip 1993 ms).

**(b) A full-pane heavy app: a `WebContentsView` per app on its own partition**, with the host's floating thread as
small overlay views. Performance, isolation and memory are the same in both shapes (tables below). What decides it is
cross-origin isolation, which heavy WASM apps (threads, SharedArrayBuffer) need: a view gets it from its own COOP/COEP
headers; an iframe gets it only if MAWS's own page is cross-origin isolated too (today it is `file://`, which cannot
send headers), or under the app-wide `SharedArrayBuffer` feature switch, which gives every renderer, browser tabs
included, SharedArrayBuffer without the isolation that protects it. The view also has a crash event (an iframe's
process death fires nothing in main), reveals in 5 to 8 ms, and needs no change to the host. Its cost is the overlay:
a transparent second view over the app composited correctly (the bubble's pixels came out magenta and the app showed
through the transparent area), the app kept 120 fps under it, and it costs 16.4 MB and 89 ms to first paint cold, so
keep it prewarmed.

**What would change (b).** If MAWS's renderer can be served from a privileged scheme with COOP `same-origin` and COEP
`require-corp` without breaking its own subresources, artifact frames and the PDF viewer (not tested here), the iframe
gets isolation as well (measured: `crossOriginIsolated` true, SharedArrayBuffer shared with a worker), and one shape
with free host overlays serves both (a) and (b). Also, if overlay views turn out to be unworkable for the composer
(click-through over transparent areas, IME and focus handoff between overlay and app view were not measured), the
iframe with an isolated host is the fallback.

**What neither shape protects against: the GPU.** All renderers share one GPU process and one GPU. A runaway WebGL
loop or an accelerated 2D canvas with shadow blur dropped the host page from 120 fps to between 0.5 and 3.5 fps in
both shapes, while the host's main thread stayed free (timer lag and round trip unchanged). With
`--disable-accelerated-2d-canvas` the canvas cases left the host at 120 fps (and the app itself got faster, 11 fps
instead of 2), but that switch is app-wide and does not cover WebGL. A WebGPU loop that waits on
`onSubmittedWorkDone` did not hurt the host.

## Yes/no, per container shape (Electron 44.4.5; 45.4.1 identical)

| Check | iframe, `allow-scripts` (opaque) | iframe, `+ allow-same-origin` | `WebContentsView` |
|---|---|---|---|
| Own renderer process, not the host's | yes | yes | yes |
| Two apps, two processes | yes | yes | yes |
| One app shown twice (same page, or two windows) | shares one process | shares one process | a process per view, even in one partition |
| Opaque and same-origin frames of the same app | separate processes from each other | | |
| WebGL2 (draw and readback) | yes | yes | yes |
| WebGPU adapter, one draw read back, canvas context | yes (`apple metal-3`) | yes | yes |
| OffscreenCanvas in a worker, WebGL2 in it | yes (blob worker only) | yes | yes |
| Worker from the app's own URL | no (SecurityError, origin `null`) | yes | yes |
| WASM instantiate | yes | yes | yes |
| `crossOriginIsolated` with COOP/COEP/CORP on the app only | no | no | **yes** |
| ... with the host page also COOP/COEP (host on `maws-host://`) | yes | yes | n/a |
| SharedArrayBuffer to a worker (when isolated) | yes | yes | yes |
| SharedArrayBuffer under `--enable-features=SharedArrayBuffer`, no isolation | yes | yes | (not run) |
| IndexedDB, OPFS, localStorage | no (SecurityError) | yes, per app origin | yes, per partition |
| App A's storage invisible to app B; app A's persists across remount | n/a | yes | yes |
| `<video>` over a 3.1 GB H.264 file, 206 ranges, seeks to 92 %, 30 %, 75 % | yes | yes | yes |
| Fullscreen: request reaches main's permission handler | yes (as a subframe) | yes | yes |
| Fullscreen granted: element fills the page, window untouched (`disableHtmlFullscreenWindowResize`) | yes | yes | yes |
| Fullscreen denied: the page's promise | never settles (5 s) | never settles | never settles |
| Pointer lock | refused every time (no focused window); the request reached the handler in some runs | the same | refused before the handler |
| Clipboard read: request reaches the handler | yes when the frame had focus (focus varied by run) | the same | yes |
| Clipboard write | not tried (the owner's clipboard held more than text) | | |
| File drop from Finder | not measured (needs a real drag); a synthetic drop event reaches the page | | |
| Host can end only the app's process and reload it | yes (`process.kill(frame.osProcessId)`, 0.9 s to a working frame) | yes | yes (`forcefullyCrashRenderer`, `reload`, 0.9 s) |
| Main is told when the app's process dies | **no event** (neither `render-process-gone` nor `child-process-gone`) | no event | yes, `render-process-gone` |
| A hung app recovers by navigating its frame | no (same app, same hung process) | no | (not needed: reload replaces the process) |

Focus: these windows are never focusable; `webContents.focus()` still gave the page focus for a view every time and
for a frame most times (the frame's focus varied between runs). Pointer lock was refused in every case for want of a
focused window; only whether the request reaches the handler is known.

## Blast radius (Q2, Q9): host frame rate while one app misbehaves

Host page: a 120 Hz rAF loop and a 10 ms timer, sampled 4 s, with main pinging the host page every 100 ms. App frame or
view beside it, 600 x 500. Loads 4.6 to 9.9 (runs `e44-record` and `e44-record2`).

| App doing | Host fps, iframe | Host fps, view | Host rAF p95 ms (iframe / view) | Host timer lag p95, round trip p95 |
|---|---|---|---|---|
| nothing | 120.3 | 120.3 | 9.2 / 9.3 | 0.8 ms, 0.6 ms |
| busy loop `for(;;)` | 120.3 | 120.8 | 9.2 / 9.2 | unchanged |
| allocating 2 GB (reached; footprint 2069 MB) | 120.5 | 120.3 | 9.2 / 9.2 | unchanged; no crash |
| three.js, 300 torus knots (2.3 M triangles), app at 121 fps | 120.5 | 120.5 | 9.2 / 9.2 | unchanged |
| 2D canvas, 3000 arcs a frame | 120.3 | 120.3 | 9.1 / 9.2 | unchanged |
| 2D canvas, the same with shadow blur | **1.0** | **1.0** | 1050 / 1067 | unchanged |
| 2D canvas, shadow blur and a readback | **3.3** | **3.3** | 1046 / 992 | unchanged |
| WebGL, heavy fragment shader, 20 draws a frame in rAF (app 56 fps) | **62** | **62** | 24 / 23 | unchanged |
| WebGL, the same submitted from `setTimeout(0)` | **1.5** | **1.3** | 2155 / 1641 | unchanged |
| WebGPU compute loop, 8 dispatches then `onSubmittedWorkDone` | 120.3 | 120.3 | 10.2 / 9.9 | unchanged |
| the two canvas-blur cases under `--disable-accelerated-2d-canvas` | 120.3 to 120.5 | (not run) | 10.0 | unchanged |
| a 2 s busy loop in a frame on the host's own origin (same process) | 60.8 (**rAF max 1992 ms**) | n/a | | lag max 1991 ms, round trip 1993 ms |
| the same frame with `sandbox="allow-scripts"` (opaque, same site) | 119.3 (own process) | n/a | 10.0 | unchanged |

So a CPU or memory runaway never reaches the host in either shape, and a same-process frame always does. A GPU
runaway reaches the host in both: the host's thread stays free, but its frames wait on the shared GPU.

## Cost (Q5)

Memory: three apps added one by one, 4 s settle each, physical footprint (`ri_phys_footprint`, the reader in
`test/support/daemon-idle.ts`) summed over every process of the app; "first" is the first app's delta, "marginal" the
mean of the second and third. Loads 5.9 to 10.1.

| Kind | iframe first / marginal (MB) | view first / marginal (MB) | Where it goes |
|---|---|---|---|
| trivial page | 35.6 / 21.4 | 33.6 / 22.6 | renderer 18 to 22 MB each |
| three.js scene | 344.8 / 96.1 | 353.2 / 90.0 | GPU process +290 MB for the first, +40 each after; renderer 50 MB each |
| playing 360p H.264 | 24.0 / 32.1 | 33.9 / 35.2 | renderer |
| playing the 415 Mbit/s 720p file | 368.9 / 377.6 | 370.8 / 385.6 | renderer media buffers, about 370 MB each |
| overlay view for host chrome | n/a | 16.4 | one more renderer |

`getAppMetrics()` working set runs 2 to 4 times the footprint (it counts shared pages); every row is in the JSON.

Mount to first paint (double rAF after load), trivial app, four tries each:

| | iframe p50 / max ms | view p50 / max ms |
|---|---|---|
| cold (new origin, new process) | 85 / 89 | 91 / 101 |
| prewarmed (loaded hidden, then shown) | 23 / 25 | 8 / 9 |
| parked (shown, hidden 8 s, shown) | 15 / 20 | 5 / 7 |
| unloaded then restored, three.js to its scene | 96 first paint, 167 scene | 86, 158 |

Unloading frees the app's whole footprint (274 MB iframe, 294 MB view, three.js) in about 35 ms of call time.

Hidden app, three.js scene (app CPU from `proc_pid_rusage`; the GPU process's 9 to 10 % is the host page's own
120 fps):

| How hidden | rAF per s | 10 ms timer per s | app CPU % |
|---|---|---|---|
| visible (both shapes) | 120 | 100 | 12.7 to 13 |
| iframe `display:none` | 0 | 1 | 0 |
| iframe `visibility:hidden` | 1 | **100** | 0.5 |
| iframe moved off-screen | 0 | 1 | 0 |
| iframe covered by a host element | 120 | 100 | 11.9 |
| view `setVisible(false)`, removed from the window, or bounds off-screen | 0 | 1 | 0 |
| view covered by another view | 120 | 100 | 12.6 |

`document.visibilityState` stays `visible` in a hidden iframe; a view reports `hidden`. A covered app is never
throttled in either shape, so a tab strip must hide, not cover.

## Bridge (Q6)

Round trip host to app to host, the payload echoed back; MB/s counts both directions. Loads 6.2 to 6.4.

| Path | 1 KB p50 ms | 1 MB p50 ms (MB/s) | 100 MB p50 ms (MB/s) |
|---|---|---|---|
| iframe `postMessage`, copied | 0.1 | 4.6 (456) | 440 (476) |
| iframe `postMessage`, ArrayBuffer transferred | 0.2 | 0.8 (2621) | 72 (2917) |
| iframe transferred `MessagePort`, copied | 0.1 | 1.2 (1748) | 124 (1697) |
| iframe `MessagePort`, transferred | 0.1 | 0.6 (3495) | 64 (3287) |
| view, `MessageChannelMain` port, copied | 0.1 | 2.3 (912) | 295 (711) |
| view, port, transferred | 0.1 | 1.7 (1234) | 162 (1294) |
| `fetch` from the handler, in an iframe (one way) | 0.2 | 1.7 (617) | 121 (866) |
| `fetch` from the handler, in a view | 0.5 | 3.4 (308) | 356 (295) |

Latency, 300 empty round trips: iframe 0.1 ms p50 (window or port), view port 0.1 ms p50, 0.7 ms p95. The opaque
sandbox makes no difference. A fetch needs `supportFetchAPI: true` on the app scheme (MAWS's store scheme has it off).

## Shape-specific (Q4) and drag smoothness

- Host chrome over a view: a transparent `WebContentsView` (`setBackgroundColor('#00000000')`) composites as wanted
  (checked by `screencapture -l` of the window). The still-capture trick costs 9 ms p50 for a 1800 x 1072 still, but
  it freezes a live app, so it fits a modal sheet, not the floating thread.
- Divider drag, three.js app resized every frame for 3 s: host and app both stayed at 120 fps in both shapes; the
  app's `resize` event trailed the width set by 7 ms p50 (iframe, set from the host's rAF) and 4 ms p50 (view,
  `setBounds` from main, 0.18 ms a call). The pixels during the drag (gutters, stretch) were not inspected.

## Reserved chords while an app has the keyboard (Q8)

Keys were dispatched with the DevTools protocol's `Input.dispatchKeyEvent`, which reaches the focused frame or view as
typing does (`sendInputEvent` cannot: sent to the host's webContents it went to the host's document even with the
frame focused). ⌘K, ⌘1 and `x`, with the app's input focused:

- Without help, the app got all three keys in both shapes.
- **A guard script the handler puts first in the app document's `<head>`** (a capture-phase `keydown` listener on
  `window` that calls `preventDefault` and `stopImmediatePropagation` on reserved chords and posts them to the host)
  took ⌘K and ⌘1 before the app's own listener in both shapes; the app saw only `x`, and the host received both chords
  over `postMessage`. This works in a cross-origin frame because the guard is the app's own document's first script.
- `before-input-event` fired on no webContents for these protocol-dispatched keys, host or app, so whether it fires
  for real keys inside a focused out-of-process frame, and whether its `preventDefault` keeps the key from the frame,
  is **not measured here**. `spikes/viewer-frame/FINDINGS.md` (real input on Linux) found that the host's
  `before-input-event` does see keys typed inside such a frame and that app menu accelerators fire from inside it.
  For a view, the listener has to be on the view's own webContents; the host's never sees its keys.

The guard covers documents MAWS serves; a nested frame of another origin inside the app, or a document the app
navigates to off the scheme, escapes it. Real-key behaviour of `before-input-event` needs one sitting with a focused
window.

## Against the listed hazards

- **Electron #50242 (no `crossOriginIsolated` since 41): not reproduced.** On 44.4.5 and 45.4.1, COOP/COEP/CORP from
  the protocol handler gave `crossOriginIsolated === true` and a working SharedArrayBuffer, top-level in a view and in
  an iframe under an isolated host. The issue was closed as fixed upstream (#50789, 2026-04-30). What stays true: a
  `file://` host cannot be isolated, so neither can an iframe in it.
- **Electron #38749 (range requests on custom schemes): not reproduced** with a standard, secure, streamed scheme and a
  handler that answers `Range` with 206: six requests, all 206, the farthest at 2.9 GB, every seek landed and decoded,
  in an opaque-origin frame as well.
- `<webview>` was left out. Claude Desktop's cap (three native views, parked ones closed after 60 s idle) fits the
  numbers: a hidden app costs no CPU, so a cap is about memory (20 to 100 MB a parked app, plus media buffers).

## Electron 45.4.1

`compare.mjs runs/…e44-record runs/…e45-record`: the process pattern (iframes and views) and every capability row are
the same. Two differences, neither material: the `automatic-fullscreen` permission check reports the frame's origin
(or none) where 44 reports the host's `file:///`, and frame focus in the unfocusable window held on 45 in the run
where it did not on 44.

## Running

```
cd spikes/ext-container
mkdir -p scratch/media && cd scratch/media
ffmpeg -f lavfi -i "testsrc2=s=1280x720:r=30,noise=alls=60:allf=t" -t 10 -c:v libx264 -preset ultrafast -qp 4 -pix_fmt yuv420p clip.mp4
ffmpeg -stream_loop 5 -i clip.mp4 -c copy big.mp4 && rm clip.mp4      # 3.1 GB, 60 s, moov at the end
ffmpeg -f lavfi -i "testsrc2=s=640x360:r=30" -t 20 -c:v libx264 -preset ultrafast -pix_fmt yuv420p small.mp4
cd ../..
(mkdir -p scratch/deps && cd scratch/deps && echo '{"private":true}' > package.json && npm i three@0.187.0 electron@45.4.1 && node node_modules/electron/install.js)
node run.mjs                                   # every suite on Electron 44 (the main checkout's node_modules)
node run.mjs --only=iso,caps --electron=45     # the yes/no suites on 45
node run.mjs --only=blast:iframe --switches=disable-accelerated-2d-canvas
node run.mjs --only=caps:iframe --features=SharedArrayBuffer
node show.mjs [<run dir>] [<row prefix>]
```

Windows are hidden, or shown inactive in the bottom-left corner ignoring the mouse (the timing, throttling and
compositing suites need a visible window); none takes focus. The media and profiles go under the ignored `scratch/`;
the media was deleted after the runs. Runs of record: `e44-record` (its `cost:wcv` and `bridge` rows dropped: a page
script error during that run broke them), `e44-record2` (`cost:wcv`, `bridge`, `keys`, `gpu`, `sameproc`),
`e44-sw2d-record`, `e44-sabfeature`, `e45-record`.
