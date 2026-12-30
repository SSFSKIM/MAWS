// A remote gws login (RW10 G11). gws picks its own loopback port and gives us Google's page, not the credentials.
// Leave its redirect URI alone: the browser opens where that port has been bound too, and the same relayed receiver
// as Notion's takes the answer. Only this live program's own path and state can reach it, once, over IPv4 loopback.
import { randomUUID } from 'node:crypto';
import { get } from 'node:http';
import { driveVisit } from '@shared/delivery/drive-consent';
import type { ClientRef } from '@shared/ipc/client';
import type { RelayedCallbacks, RelayedReceiver } from '../connectors/relayed-callback';

export function driveConsent(relayed: RelayedCallbacks, client: ClientRef, signal: AbortSignal, stop: (why: 'failed' | 'denied') => void) {
  let receiver: RelayedReceiver | null = null;
  const release = () => receiver?.release();
  return {
    release,
    async arm(url: string): Promise<string> {
      // Neither 0.22.5 login path supplies state. Google echoes one; an old tab's return must never reach this login.
      const page = new URL(url);
      if (!page.searchParams.has('state')) page.searchParams.set('state', randomUUID());
      const visit = driveVisit(page.href);
      if (!visit || signal.aborted || receiver) throw new Error('No Drive sign-in waiting');
      receiver = relayed.arm(client, visit.port);
      if (!receiver) throw new Error('The sign-in port is already in use');
      await receiver.listen(({ method, url: path }) => {
        const answer = visit.answer(path);
        if (signal.aborted || method !== 'GET' || !answer) return { status: 404, body: '' };
        release();
        // Some versions wait forever on a denial. End the program ourselves rather than keep the person waiting.
        if (answer === 'denied') stop('denied');
        else {
          const request = get({ hostname: '127.0.0.1', port: visit.port, path, timeout: 10_000, signal, agent: false }, (response) => response.resume());
          request.on('timeout', () => request.destroy()).on('error', () => { if (!signal.aborted) stop('failed'); });
        }
        return { status: 200, body: 'You can close this page. MAWS says whether the sign-in worked.' };
      }, { state: () => visit.state });
      return page.href;
    },
  };
}
