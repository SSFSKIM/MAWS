// The service worker's three jobs (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5), written against
// the few parts of its global scope they touch so the suites can stand in for it: a push becomes one notification, drawn
// from its payload alone where the page granted the subscription it came to (./grant.ts), else the plain prompt; a tap
// brings an open window to the notification's address, or opens one there; and a page asking which kinds this worker
// draws is told, over the message channel it sends. Lifted from apps/desk-web/src/sw/handlers.ts and cut to Fleet's: no
// badge (FV1 shows no count).
import { describeStorePush, KINDS_DRAWN, parseStorePush } from './notice';

/** A window of the page, as `clients.matchAll` gives it. */
export type WindowLike = {
  url: string;
  visibilityState: DocumentVisibilityState;
  focused: boolean;
  focus(): Promise<unknown>;
  postMessage(message: unknown): void;
};

export type WorkerScope = {
  registration: { showNotification(title: string, options?: NotificationOptions): Promise<void> };
  /** Whether a push may be drawn with its content now (`authorizedNow`, read afresh at each ask). */
  authorized(): Promise<boolean>;
  /** Runs `work` holding the draw lock (`DRAW_LOCK`); rejects where it cannot be had. */
  drawing<T>(work: () => Promise<T>): Promise<T>;
  clients: {
    matchAll(options: { type: 'window'; includeUncontrolled: boolean }): Promise<readonly WindowLike[]>;
    openWindow(url: string): Promise<unknown>;
  };
};

/** What the worker posts to an open window to send it to an address; the page moves there in place. */
export const OPEN_MESSAGE = 'fleet-open';
export type OpenMessage = { type: typeof OPEN_MESSAGE; url: string };

/** A page's question, over a `MessageChannel` whose port it sends along, and the worker's answer on that port. */
export const KINDS_MESSAGE = 'fleet-kinds';
export type KindsAsked = { type: typeof KINDS_MESSAGE };
export type KindsAnswer = { type: typeof KINDS_MESSAGE; kinds: string[] };

/** A push's data, as `PushEvent.data` gives it (null for a push with no payload). */
export type PushData = { json(): unknown } | null;

/**
 * Every push shows a notification, one it cannot read included: a push left silent counts against the subscription
 * (iOS revokes it after a few). Its content only on the page's grant for the subscription held, read and drawn under
 * the draw lock, which a retirement holds to revoke the grant and close what is shown: a draw is wholly before a
 * revocation (and closed by it) or wholly after (and reads no grant). Where the grant cannot be told, or the lock had,
 * the plain prompt.
 */
export async function onPush(scope: WorkerScope, data: PushData): Promise<void> {
  const plain = describeStorePush(null);
  let shown = false;
  try {
    await scope.drawing(async () => {
      const granted = await scope.authorized().catch(() => false);
      const { title, options } = granted ? describeStorePush(parseStorePush(payloadOf(data))) : plain;
      shown = true;
      await scope.registration.showNotification(title, options);
    });
  } catch {
    if (!shown) await scope.registration.showNotification(plain.title, plain.options);
  }
}

function payloadOf(data: PushData): unknown {
  try {
    return data?.json() ?? null;
  } catch {
    return null;
  }
}

/** Only a path of the page's own origin is opened; anything else opens Fleet at its start. */
function pagePath(url: unknown): string {
  return typeof url === 'string' && url.startsWith('/') && !url.startsWith('//') ? url : '/';
}

/**
 * A tap opens Fleet at the notification's address: an open window is brought forward and told where to go (so it keeps
 * its session, its copy and its feed), preferring one the owner can see; with none, or one that will not come forward,
 * a new one.
 */
export async function onNotificationClick(scope: WorkerScope, notification: { data: unknown; close(): void }): Promise<void> {
  notification.close();
  const url = pagePath((notification.data as { url?: unknown } | null)?.url);
  const windows = await scope.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const target = windows.find((w) => w.focused) ?? windows.find((w) => w.visibilityState === 'visible') ?? windows[0];
  if (target) {
    try {
      await target.focus();
      target.postMessage({ type: OPEN_MESSAGE, url } satisfies OpenMessage);
      return;
    } catch {
      // Focus refused: open a window instead.
    }
  }
  await scope.clients.openWindow(url);
}

/** Answers a page's question of which kinds this worker draws, on the port it sent; any other message is let be. */
export function onMessage(data: unknown, ports: readonly { postMessage(message: unknown): void }[]): void {
  if ((data as Partial<KindsAsked> | null)?.type !== KINDS_MESSAGE || ports.length === 0) return;
  ports[0].postMessage({ type: KINDS_MESSAGE, kinds: [...KINDS_DRAWN] } satisfies KindsAnswer);
}
