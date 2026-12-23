# Deploying Fleet Web

Fleet Web is two Workers a deployment (`docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md`, M6): the
site, which serves the page on a host under the owner's domain behind the hub's own Access application and hands a
fixed list of routes to the hub's Worker, and the frame host, a `workers.dev` name on which a block of HTML from a task
runs. Each has a committed wrangler configuration with one environment a deployment:

| Deployment | The hub (desk-hub's configuration) | The site's Worker | The frame host's Worker |
| --- | --- | --- | --- |
| `staging` | `desk-hub-staging` (`staging.json`) | `fleet-web-staging` | `fleet-frames-staging` |
| `production` | `desk-hub` (`config.json`) | `fleet-web` | `fleet-frames` |

One command deploys a deployment's two Workers, from the MAWS worktree root:

    pnpm --filter fleet-web deployment <staging|production>

It takes the deployment's name and nothing else. Every target is derived from the hub's committed configuration for
that deployment (read by the tool itself; no path is taken) and from the site's host: the account, the hub's Worker and
origin, the two Workers' names, and the frame host, the frame Worker's name under the hub's own `workers.dev` subdomain.
Fleet Web keeps no configuration of its own, so nothing can name one deployment's hub beside another's site.

## What it reads

From the environment or as `NAME=value` lines on stdin, as the hub's commands read theirs (desk-hub's
`deploy/README.md`, "Credentials"):

| Name | What it is |
| --- | --- |
| `CF_ACCESS_SETUP_TOKEN` | The hub's setup token, with which the deploy reads Access (it writes nothing there) |
| `DESK_STORE_SITES` | The site's host, exactly one, as the hub's deploy reads it; never written into the repository |

Wrangler's own login (`wrangler login`) uploads the Workers and makes the site's custom domain: it needs leave to edit
the zone's DNS and Workers routes.

## What it does

1. **Checks, writing nothing.** The build of the page is there (`pnpm --filter fleet-web build`, `dist/`). Each
   Worker's configuration, read through the hub's own wrangler runner (`targetedWrangler`), names the target Worker in
   the deployment's environment, sets no other account, routes nothing of its own there or at its top (wrangler adds
   `--domain` to configured routes, never replaces them), takes no preview URLs, binds the site to the deployment's hub
   alone and gives it no `workers.dev` name, and binds the frame host to nothing. A configuration holding a carriage
   return is refused: wrangler ends a `//` comment there, and the runner's reader does not. Then the guard reads Access and refuses unless:
   - every target is the deployment's own, and on staging the hub's configuration is staging's (`checkTestTarget`);
   - the hub's `<worker>` application lists the site's exact host, after the hub's own;
   - its `<worker> public paths` application bypasses, on that host, `/manifest.webmanifest` and `/icons/*` and nothing
     else;
   - the other deployment's applications name the host nowhere.

   A refusal ends the run with nothing written: no wrangler call and no API write.
2. **The frame host**, first, so the site never names one that does not answer: `wrangler deploy --env <deployment>`,
   with the site's origin as `SITE_ORIGIN`.
3. **The site**, on its custom domain (`--domain <host>`), with `HUB_ORIGIN`, `FRAME_ORIGIN`, and Access's issuer,
   audience and certificates address as the hub's deploy reads them (`ACCESS_ISSUER`, `ACCESS_AUD`,
   `ACCESS_CERTS_URL`).
4. **Access in front.** It asks the site for `/` with no credentials and expects Access's redirect to the team's
   sign-in; anything else fails the run as a site Access does not guard. A custom domain made by this run can take
   minutes to answer: run the deploy again.

Every wrangler call is given `--env <deployment>` and never `--name` (wrangler's secret commands act on `<name>-<env>`
when given both), the configuration by path, no `.env`, an allow-listed environment and the account, and runs in this
directory; it prints the target it checked, `wrangler target <worker> (config worker <worker>, account <id>): …`.

## Staging

    zsh apps/fleet-web/deploy/staging-deploy.sh

From a clean checkout (no change to a tracked file, and no untracked file that is not ignored, which the build could
ship, nor any ignored file under `public/`, which the build copies whole), it builds the page and runs `deployment staging`, handing over `CF_ACCESS_SETUP_TOKEN` and the
site's host from the `STORE_SITES` file of staging's secrets directory: the directory `DESK_STAGING_SECRETS` names,
which the hub's `deploy/staging-deploy.sh` reads too, with the same default. It takes no option, and fails unless the
run made exactly two wrangler calls, the frame host's and then the site's, each naming staging's Worker. It checks
its checkout before it reads anything of the secrets directory, whose default it reads as data from the hub's
`deploy/staging-secrets-dir`. `DESK_STAGING_DIR` is where its log goes.

Before the first run, the hub's own staging deploy must have listed the site: put the site's host in that same
`STORE_SITES` file and deploy the staging hub (desk-hub's `deploy/README.md`, "Fleet Web's sites"). The first run makes
the site's DNS record and certificate and the frame host's name.

## The fleet's sitting (Fleet View FV4)

The owner's walk of the fleet and the inbox on staging, on a phone, with two Macs, one asleep
(`docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md`, Acceptance 9; the composite's acceptance
1 to 6 and 9). The browser specs walk the same lines against scripted machines; only the sitting meets real Macs, a
real sminos and a real phone.

**Before it.** Staging's hub and site deployed from the same master (the hub first, then `staging-deploy.sh`). On each
of the two Macs, its `mawsd` started with `MAWS_FLEET_STORE=1` and `MAWS_MESSAGE_STORE=1`, since both kinds are off by
default until after the sitting, and a sminos whose channel door is at set 3 or above (below it the page offers no act
on a thread and says the Mac's sminos is too old). At least one channel whose threads sit on both Macs, one of them
stopped on the Mac that will sleep, and one of them keeping a sheet with an open question. Fleet installed on the phone
from staging's site (Add to Home Screen) and notifications turned on in it.

**The walk.** Put Mac B to sleep and wait more than ten minutes; then:

1. Open Fleet cold on the phone. It lands on the channel list, over a foot bar reading Channels, Questions, Tasks,
   Messages. B's threads show with "B · copy from …" and nothing says that B sleeps.
2. On B's stopped thread: Drop it from the channel. It reads "Sent · waiting for B"; close Fleet and open it again, and
   it still does. Cancel it; drop it again; wake B, and it reads dropped. Add it back with "Add to a channel"; retire a
   stopped thread; pin a machine to the channel and unpin it; make a channel from the picker.
3. Have a thread on A send a message with a bold-italic ask. The notification arrives; tapping it opens that
   conversation. Read it to its end on the phone, then open Fleet in a browser on a computer: it reads as read there
   after a reload. Use "Mark all read" in Messages' menu.
4. Put B to sleep again and reply to its stopped thread: the reply waits. Wake B: the reply reads what B's door said
   (`running`, `waking` or `held`). After a `waking` with no answer from the thread for ten minutes, while B calls, it
   reads "No answer from ‹alias› yet".
5. A channel's "‹n› questions" opens Questions cut to that channel. Open a sheet from a thread's row in the channel;
   the way back returns to the channel. Open the same sheet's address cold: the way back returns to Questions.
6. Questions, Tasks and Messages carry their numbers and Channels none. The icon on the home screen shows the
   member's count; answer a question at a Mac and it follows while Fleet is open. Sign out: the icon clears.
7. On iOS: the icon shows only with notifications allowed, and the composer stays above the keyboard in the installed
   app.

Every line that does not hold is written down for the spec's writer. The switch-on is not part of the sitting: after
it, one change turns `FLEET_STORE_DEFAULT_ON` and `MESSAGE_STORE_DEFAULT_ON` true, once the store's holder has been
told and has no switch-on blocker open on either kind.

## Production

`pnpm --filter fleet-web deployment production`, run by the owner: it prints the targets and asks at the terminal
(`/dev/tty`) for the site's host, typed back, before it reads anything. A shell with no terminal cannot answer.

## Taking a site down

Withdraw the site Worker's custom domain first, then run the hub tool's
`withdraw-site <host> --deployment <staging|production>` (desk-hub's `deploy/README.md`; production asks at the terminal). In the other order the name would answer with no Access in front, and `withdraw-site` refuses
while it still resolves.
