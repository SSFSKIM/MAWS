# fleet-web

Fleet Web: the hosted site the owner opens on a phone to serve every Mac's sessions, a sleeping Mac's among them, through the hub's store. Its design is the Fleet View composite's D9 to D11 (doperpowers' `docs/doperpowers/specs/2026-11-28-fleet-view-design.md`); its execution is `docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md`.

- `src/`: the page (React under the React Compiler, MAWS's tokens, light only). `fleet.ts` is its one state, from the start to the signed-in page. `src/session/` is the paired device, pairing, the sign-in and their screens; its `passkey.ts` holds the only two functions that touch `navigator.credentials` (`createPasskey`, `certifyWith`), handed to whatever needs a passkey, so a browser spec never has to replace the browser's own. `src/store/` is every call of the store's member routes, the copy kept in memory only, and the presses. `src/frames/` is the page's half of a frame's hand-off. `src/shell/` is the signed-in page: the places are entries of one list (`places.ts`), which a later place joins by adding one. `src/addresses.ts` is V2's addresses and imports nothing, since the service worker reads it. `src/sw/` is the service worker, built apart as one classic script at `/sw.js` (vite.config.ts); its graph is its own files and the addresses (`sw-imports.test.ts`). `src/push/` is the subscription, registered only by the store's route under a session. The page reaches its origin, its storage and its passkey only through what `FleetController` is handed, which is how `test/session.test.ts` runs the page's own modules against the real hub.
- `worker/`: two Workers. `site.ts` serves the built page and hands a fixed list of the hub's routes (`forwards`) to the hub's Worker through a service binding; `frames.ts` is the frame host, one document on another site in which a block of HTML from a task runs. `policy.ts` holds both header sets. The wrangler `main`s are `*.main.ts`, which export the handler alone: the runtime refuses any other named export of an entry module. At run time the page imports from `worker/` only `site-info.ts` (types may come from elsewhere in it), which imports nothing, so no Worker code reaches the page's bundle.
- `public/icons/icon.svg` is the app icon's one source; its PNGs are rendered from it by `scripts/icons.mjs`, run by hand after a change, and committed.
- `test/`: suites on workerd, the site's Worker in front of the hub's in the hub's own Miniflare (`test/support/site.ts`; desk-hub's `startLocalHub` `siblings`), over an owned fixture of assets, never `dist/`; `test/support/browser.ts` is a browser at the site's origin for the page's modules. A feed's close reaches a suite's or the rig's client about ten seconds after the hub sends it (workerd ends the connection late), so a wait for a `4403` is 20 seconds or more. `e2e/`: browser specs in Playwright's Chromium at the site's own `https` origin through `e2e/rig.ts`, against the built page; `e2e/admin.ts` is the org's admin Mac, the unmodified `deployment admin`, the org rooted once a rig (a hub roots one org once).

## What the origin may run (V6, binding)

Under R25 any code this origin runs can press as the owner, so this is the security boundary:

- Scripts only from the page's own build, named by path in the site's policy (`/assets/`, `/sw.js`), never `'self'`: the store's files are served on this origin under `/api/store/` with a machine's media type. Those two paths answer their file or a 404, never a redirect (a redirect drops a policy's path check).
- No text an agent wrote, and no file a machine stored, is run or drawn as HTML here; it goes to the frame host. Lint refuses HTML sinks and `eval` in `src/` (`test/lint.test.ts`).
- Nothing frames the site; the site frames only the frame host.
- A change to what the page bundles, a dependency or a component it mounts, is reviewed as a security change. `test/dependencies.test.ts` holds the list.
- Without an Access assertion the site verifies itself, it answers the manifest and the icons, as exact files, and nothing else: that rule is what holds if Access is ever not in front of the host.
- The site hands a request on untouched (the same `Request`). Widening `forwards` is a security change too: the hub's other member routes answer Access alone, so any script on this origin could reach them.

## Conventions

- `apps/desk-web/` is frozen: lift what is needed, with a line saying where from; never import it.
- No host, domain, account or local path in any file: a site's host reaches every tool as the deploy input `DESK_STORE_SITES`. Fixture hosts end in `.test`.
- On the Mac: one vitest file (`nice -n 19 pnpm vitest run apps/fleet-web/<file>`) or one browser spec (`pnpm --filter fleet-web build` first, then `nice -n 19 pnpm --filter fleet-web exec playwright test e2e/<spec>`) at a time. The gate's `e2e:fleet-web` runs them on Linux.
