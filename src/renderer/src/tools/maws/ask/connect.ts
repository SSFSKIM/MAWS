// E1 (M4): the Question sheet's connection to the engine host, mounted once from App.tsx's E1 block. Every `maws.ask.*`
// event a session tells updates that session's store, those missed while its link was lost among them (RW5). The sheet a
// reload restores reads the host's table instead (`ensureLoaded`). When the engine host is back at `ready`, or a launch is
// to be read again, every session read before is read again.
//
// UX wave U1b (M6; O-17): an ask opens, activates and closes nothing. Its form is drawn in its capsule's row; the sheet
// opens only when the person opens it (the capsule's "Open beside" or "View answers", a card's button, the tool's icon).
import type { MawsBridge } from '@shared/ipc/schema';
import { ipc } from '../../../ipc/client';
import { listenToLaunch } from '../../../lane-b/open-launch'; // RW5
import { applyAskEvents, askSheet, reloadAsks, reloadAsksOf } from './store';

export function connectAsks(client: MawsBridge = ipc): () => void {
  const offs = [
    listenToLaunch(client, { kinds: ['maws.ask.opened', 'maws.ask.answered', 'maws.ask.cancelled'] }, {
      events({ how, appSessionId, events }) {
        const { asks } = askSheet(appSessionId).getState();
        // a whole launch opens again what is held, which stands as it is until its answer
        applyAskEvents(appSessionId, how === 'whole' ? events.filter((event) => event.kind !== 'maws.ask.opened' || !asks.has(event.askId)) : events);
      },
      readAgain: (appSessionId) => reloadAsksOf(appSessionId, client),
    }),
    client.on('engine.hostState', (host, from) => {
      if (host.state === 'ready') reloadAsks(client, from.machine);
    }),
  ];
  return () => offs.forEach((off) => off());
}
