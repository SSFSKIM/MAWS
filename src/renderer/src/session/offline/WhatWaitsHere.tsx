// What waits in a session whose Mac is offline, in the main area (./what-waits.ts says what, and when): where there is no
// chat to show, a page that names the session, its Mac and since when it is offline, then what waits; over a chat, that
// alone. The question sheet comes first, a line for each blocking task, which opens it in Tasks, and a line for each
// thing only its Mac can take, with what it waits for.
import { useCallback, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId } from '@shared/graph/ids';
import { headingOf } from '@shared/attention/headings';
import { waitsOnAnswer } from '@shared/attention/kinds';
import { isSheetItem } from '@shared/attention/sheet-item';
import { machineOf } from '@shared/machine/address';
import { questionLine } from '@shared/sheet/store';
import { lastSeen, phaseWords, useMachineMark } from '../../app/machine-mark';
import { useNow } from '../../app/use-now';
import { TaskLine, useOtherBoard } from '../../attention/other-board';
import { useTitle } from '../../projects/session-words';
import { WAITING } from '../../request-card/copy';
import { SHEET_WORDS } from '../../sheet';
import { panelHost } from '../../panel/host';
import { useLayout } from '../../stores/layout';
import { useMachines } from '../../stores/machines';
import { sideInView } from '../../stores/spaces';
import { TASKS } from '../../task-board-app/copy';
import { otherMacs } from '../../task-board-app/other-macs';
import { dropAsk, useDrawnInMain, useSheetAsks } from '../../tools/sheet/in-main';
import { SheetInPlace } from '../../tools/sheet/SheetInPlace';
import { copiedOf } from '../../tools/sheet/stored';
import { useRegisteredActions } from '../../transcript/view/registry';
import { AttentionSymbol } from '../../ui/AttentionSymbol';
import { OFFLINE } from '../copy';
import type { WhatWaits } from './what-waits';

// Its sheet in full, with no card around it: on the chat's column, Send in reach where the sheet is longer than its room,
// and nothing in Send's place once no question takes an answer
const BARE = '-mx-3 [&_[data-sheet-foot]]:sticky [&_[data-sheet-foot]]:bottom-0 [&_[data-sheet-foot]]:border-t-0 [&_[data-sheet-foot]]:pt-1 [&_[data-sheet-foot=idle]]:hidden';
const FRAME = 'min-w-0 rounded-md border border-border bg-bg-raised p-3';

export function WhatWaitsHere({ appSessionId, waits, onAt }: { appSessionId: AppSessionId; waits: WhatWaits; onAt(at: boolean): void }) {
  const { page, full, offline, sheets, tasks, others, unseen } = waits;
  const { name } = useMachineMark(appSessionId);
  const actions = useRegisteredActions();
  const ask = useSheetAsks((s) => s.asks.get(appSessionId) ?? null);
  const onFocused = useCallback(() => dropAsk(appSessionId), [appSessionId]);
  useDrawnInMain(appSessionId, sheets.join('\n'));
  // An open whose question had no card to go to is over once the Mac is back: nothing takes the keyboard then
  useEffect(() => dropAsk(appSessionId), [appSessionId, offline]);

  const here = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    // the page gives its room to the chat: what the person is at stays in view, above Send (the box's scroll padding)
    const at = here.current?.contains(document.activeElement) === true ? document.activeElement : null;
    if (!page) at?.scrollIntoView?.({ block: 'nearest' });
  }, [page]);
  // The page is the sheet's place: one that stood beside the session gives way to it, its drafts the same
  const taken = page && sheets.length > 0;
  useEffect(() => {
    if (!taken) return;
    const beside = sideInView(useLayout.getState(), appSessionId).find((tab) => tab.kind === 'tool' && tab.toolId === 'sheet');
    if (beside !== undefined) void panelHost.closeTab(beside.id);
  }, [taken, appSessionId]);
  // The keyboard is here while an element of it is the page's active one, another window in front included
  const follow = () => onAt(here.current?.contains(document.activeElement) === true);
  useEffect(follow); // one that leaves the page takes the keyboard with it and says nothing

  return (
    <section
      ref={here}
      aria-label={WAITING.title}
      data-what-waits={page ? 'page' : 'over'}
      onFocus={follow}
      onBlur={(event) => event.relatedTarget !== null && !event.currentTarget.contains(event.relatedTarget) && onAt(false)}
      className={page ? 'h-full overflow-y-auto' : `max-h-1/2 shrink-0 overflow-y-auto border-b border-border ${full ? 'scroll-pb-14' : ''}`}
    >
      <div className={`thread-column flex flex-col ${page ? 'gap-5 py-8' : 'gap-3 py-3'}`}>
        {page && <Head appSessionId={appSessionId} sheets={sheets} />}
        {sheets.map((key) => (
          <SheetInPlace
            key={key}
            appSessionId={appSessionId}
            chosen={key}
            density={full ? 'full' : 'compact'}
            aged={false}
            className={full ? BARE : FRAME}
            focus={ask?.key === key ? ask : null}
            onFocused={onFocused}
            keep={!offline}
          />
        ))}
        {tasks.length > 0 && (
          <div className="flex min-w-0 flex-col gap-1.5">
            {page && <h3 className="m-0 text-ui-sm font-normal text-fg-muted">{TASKS.sessionCard}</h3>}
            {tasks.map((item) => <Task key={item.id} item={item} mac={name} actions={actions} />)}
          </div>
        )}
        {others.map((item) => <Other key={item.id} item={item} mac={name} />)}
        {unseen && <p className="m-0 text-ui text-fg-muted">{OFFLINE.unseen(name)}</p>}
      </div>
    </section>
  );
}

function Head({ appSessionId, sheets }: { appSessionId: AppSessionId; sheets: readonly string[] }) {
  const { name, phase, since } = useMachineMark(appSessionId);
  const machine = machineOf(appSessionId);
  const linked = useMachines((s) => (s.machines.get(machine)?.generation ?? 0) > 0); // its link stood in this run, so the roster knows when it went
  const heard = useSyncExternalStore(otherMacs.subscribe, () => otherMacs.machines().find((entry) => entry.ref === machine)?.heard ?? null);
  const given = useTitle(appSessionId);
  // A session nothing lists goes by its question, which stands below
  const ownless = useSyncExternalStore(otherMacs.subscribe, () => sheets.some((key) => copiedOf(key)?.sheet.model.open.some((question) => questionLine(question) === given) === true));
  const now = useNow();
  return (
    <header className="flex min-w-0 flex-col gap-1">
      <h2 className="m-0 text-[16px] leading-[22px] font-semibold text-fg [overflow-wrap:anywhere]">{ownless ? OFFLINE.session(name) : given}</h2>
      <p role="status" data-link-phase={phase} data-link-words="page" className="m-0 text-ui text-fg-muted">
        {[phaseWords(phase, name), lastSeen(linked ? since : heard, now)].filter(Boolean).join(' · ')}
      </p>
    </header>
  );
}

function Task({ item, mac, actions }: { item: AttentionItem; mac: string; actions: ReturnType<typeof useRegisteredActions> }) {
  const opens = useOtherBoard(item.id);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <TaskLine item={item} actions={actions} />
      {!opens && <p className="m-0 text-ui-sm text-fg-muted">{OFFLINE.task(mac)}</p>}
    </div>
  );
}

function Other({ item, mac }: { item: AttentionItem; mac: string }) {
  const { char, text } = headingOf(item);
  const why = isSheetItem(item.id) ? SHEET_WORDS.store.beside(mac) : waitsOnAnswer(item) || item.kind === 'async_input' ? OFFLINE.request(mac) : OFFLINE.other(mac);
  return (
    <div role="group" aria-label={text} data-waits-on-mac={item.id} className="flex min-w-0 gap-2 text-ui">
      <span className="flex w-3.5 shrink-0 justify-center self-start text-fg-faint"><AttentionSymbol char={char} /></span>
      <div className="min-w-0">
        <p className="m-0 text-fg [overflow-wrap:anywhere]">{item.summary}</p>
        <p className="m-0 mt-0.5 text-ui-sm text-fg-muted">{why}</p>
      </div>
    </div>
  );
}
