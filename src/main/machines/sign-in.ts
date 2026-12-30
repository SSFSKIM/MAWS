// This Mac's end of a connector's sign-in on another machine (RW10 G11, P3; src/engine-host/customization/login.ts has the
// machine's). The page opens in the browser here, and it comes back to an address of this Mac's own loopback, where the
// sign-in would be waiting were it done here. So the same port is listened on here for that time, and what comes to it is
// handed to the machine, as often as it takes: the link may be gone just then.
//
// - The page is opened by itself once, for a press of this run of the app. Afterwards, or where the port was taken, it is
//   opened on the person's word.
// - Only a request that names this sign-in's own path and state is taken; everything else is answered that nothing is here.
// - The addresses are in memory alone, and in no log.
import { createServer, type RequestListener, type Server } from 'node:http';
import { backOf, visitOf, type Visit } from '@shared/customized/act-connectors';

const EVERY_MS = 1_000;
export const VISIT_MS = 7 * 60_000; // longer than the machine waits, which says how it ended
const PAGE = '<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>MAWS</title><p style="font:15px system-ui;margin:20vh auto;max-width:26em;text-align:center">You can close this page. MAWS says whether the sign-in worked.';

/** `ready`: it waits to be opened by the person. `port`: another program here listens where the page comes back to. */
export type VisitIs = 'open' | 'ready' | 'port' | 'back';
export interface Visiting { is(): VisitIs | null; open(): Promise<void>; stop(): void }
export interface VisitDeps {
  /** How far it is there, with what came back; null: it didn't answer, or isn't at work on this. */
  ask(came: string | undefined): Promise<{ visit: Visit | null } | null>;
  /** Opens a page in the person's browser; false: it isn't one to open. */
  openUrl(url: string): boolean;
  /** Where to listen for a port of the machine's. */
  port?(at: number): number;
  over(): boolean;
  sleep?(ms: number): Promise<void>;
}

// gws picks a port in the same way. Either both loopback addresses are ours, or the page stays closed.
export async function listenOn(port: number, handle: RequestListener): Promise<Server[] | null> {
  const servers: Server[] = [];
  for (const host of ['127.0.0.1', '::1']) {
    const server = createServer(handle);
    server.headersTimeout = server.requestTimeout = 10_000;
    const up = await new Promise<true | string>((resolve) => server.once('error', (error: NodeJS.ErrnoException) => resolve(error.code ?? 'failed')).listen({ port, host, ipv6Only: host === '::1' }, () => resolve(true)));
    if (up === true) servers.push(server);
    else if (host === '127.0.0.1' || up === 'EADDRINUSE') { // `localhost` may lead to either
      servers.forEach((each) => each.close());
      return null;
    }
  }
  return servers;
}

/** `itself`: the page is opened as soon as there is one. */
export function accompany(deps: VisitDeps, itself: boolean): Visiting {
  const { ask, openUrl, over, port = (at) => at, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = deps;
  let visit: Visit | null = null;
  let is: VisitIs | null = null;
  let came: string | undefined;
  let listening: { at: string; servers: Server[] } | null = null;
  let stopped = false;
  const quiet = () => {
    listening?.servers.forEach((server) => { server.close(); server.closeAllConnections(); });
    listening = null;
  };
  const open = async (): Promise<void> => {
    if (visit === null || came !== undefined || stopped) return;
    const { url, back } = visit;
    if (listening?.at !== back) {
      quiet();
      const state = new URL(url).searchParams.get('state');
      const hear = (path: string) => {
        const whole = `${new URL(back).origin}${path}`;
        if (!path.startsWith('/') || backOf(whole) !== back || new URL(whole).searchParams.get('state') !== state) return false;
        came ??= whole;
        is = 'back';
        return true;
      };
      const servers = await listenOn(port(Number(new URL(back).port)), (request, response) => {
        const ours = request.method === 'GET' && hear(request.url ?? '');
        response.writeHead(ours ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', connection: 'close' }).end(ours ? PAGE : '');
      });
      if (stopped || visit?.url !== url) return void servers?.forEach((server) => server.close());
      if (servers === null) return void (is = 'port');
      listening = { at: back, servers };
    }
    is = openUrl(url) ? 'open' : 'ready';
  };
  void (async () => {
    for (let left = VISIT_MS; left > 0 && !over() && !stopped; left -= EVERY_MS) {
      const far = await ask(came).catch(() => null);
      if (over() || stopped) break;
      const now = far?.visit ?? null;
      if (far !== null && now === null && visit !== null) { quiet(); [visit, is, came] = [null, came === undefined ? null : 'back', undefined]; } // it is past that
      if (now !== null && now.url !== visit?.url && visitOf(now.url)?.back === now.back) {
        [visit, came, is] = [now, undefined, 'ready'];
        if (itself) await open();
      }
      await sleep(EVERY_MS);
    }
    stopped = true;
    quiet();
    is = null;
  })();
  return { is: () => is, open, stop() { stopped = true; quiet(); is = null; } };
}
