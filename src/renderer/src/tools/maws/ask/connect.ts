// E1 (M4): the Question sheet's connection to the engine host, mounted once from App.tsx's E1 block. Every `maws.ask.*`
// event a session tells updates that session's store, those missed while its link was lost among them (RW5). The sheet a
// reload restores reads the host's table instead (`ensureLoaded`). When the engine host is back at `ready`, or a launch is
// to be read again, every session read before is read again.
//
// UX wave U1b (M6; O-17): an ask opens, activates and closes nothing. Its form is drawn in its capsule's row; the sheet
// opens only when the person opens it (the capsule's "Open beside" or "View answers", a card's button, the tool's icon).
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import { isLight } from '@shared/graph/light-event';
import type { MawsBridge } from '@shared/ipc/schema';
import { ipc } from '../../../ipc/client';
import { listenToLaunch } from '../../../lane-b/open-launch'; // RW5
import { applyAskEvents, applyAsksOf, loadAsks, reloadAsks, reloadAsksOf } from './store';

export function connectAsks(client: MawsBridge = ipc): () => void {
  // RW10 G13: a question that came cut takes no answer as it is: the host's table has it whole
  const hear = (apply: typeof applyAsksOf, appSessionId: AppSessionId, events: readonly SessionEvent[]) => {
    const isCut = (event: SessionEvent) => event.kind === 'maws.ask.opened' && isLight(event);
    apply(appSessionId, events.filter((event) => !isCut(event)));
    const over = new Set(events.flatMap((event) => (event.kind === 'maws.ask.answered' || event.kind === 'maws.ask.cancelled' ? [event.askId] : [])));
    if (events.some((event) => event.kind === 'maws.ask.opened' && isCut(event) && !over.has(event.askId))) void loadAsks(appSessionId, client);
  };
  const offs = [
    listenToLaunch(client, { kinds: ['maws.ask.opened', 'maws.ask.answered', 'maws.ask.cancelled'] }, {
      events: ({ how, appSessionId, events }) => hear(how === 'whole' ? applyAsksOf : applyAskEvents, appSessionId, events),
      part: ({ appSessionId, launch }) => hear(applyAsksOf, appSessionId, launch.events), // those that wait are all in it, or the sheet's own read has them
      readAgain: (appSessionId) => reloadAsksOf(appSessionId, client),
    }),
    client.on('engine.hostState', (host, from) => {
      if (host.state === 'ready') reloadAsks(client, from.machine);
    }),
  ];
  return () => offs.forEach((off) => off());
}
