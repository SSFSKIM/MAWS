// The tab a conversation is read in where no session holds it (RW10 P6; ./open.ts): a far window with no present under it,
// so with nothing to go back to, and no composer. What it is called and when it ended come with the answer. The tab keeps
// where the conversation is for the next start, when it is asked for anew; not its title or the words looked for in it,
// which are the conversation's own and for a reader who may read it now.
import { useEffect, useRef } from 'react';
import { useStore } from 'zustand';
import { PlaceSchema } from '@shared/graph/history-place';
import { setName } from '../../panel/host';
import type { PanelTool, PanelToolContext } from '../../panel/tool';
import { useLayout } from '../../stores/layout';
import { useSessions } from '../../stores/sessions';
import { ArchiveIcon } from '../../ui/icons';
import { FarView } from '../lazy';
import { FAR, noPlaceWords } from './copy';
import { PlaceBar } from './FarLayer';
import { listedTitleOf, nameOfMachine, readPlace, sessionReading, stopGoing } from './go';
import { openPlace, READ_TOOL, type ToRead } from './open';
import { endFar, NO_FAR, useFar } from './store';
import type { FarWindow } from './window';

/** `at`: null for a stored tab that names no conversation. */
export interface ReadTab { id: string; at: ToRead | null; off: () => void }

const BUTTON = 'shrink-0 rounded-sm border border-border px-2 py-0.5 text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2';

function toReadOf(params: unknown): ToRead | null {
  const { machine, place } = (params ?? {}) as Partial<Record<keyof ToRead, unknown>>;
  const read = PlaceSchema.safeParse(place);
  return read.success && typeof machine === 'string' && machine !== '' ? { machine, place: read.data } : null;
}

/** What finds the conversation again, and nothing said in it. */
const kept = ({ machine, place: { conversation, message, block } }: ToRead): ToRead => ({ machine, place: { conversation, message, ...(block !== undefined && { block }) } });

/** The title is the tab's only while what was read under it is there. */
function nameTab({ id, at }: ReadTab): void {
  if (at === null) return;
  const window = useFar.getState().tabs[id]?.open?.window;
  const read = window?.state.getState();
  const session = window === undefined ? null : sessionReading(window);
  const title = read === undefined || read.lost === 'unavailable' ? null : session !== null ? listedTitleOf(session) : read.session.is === 'ended' ? read.session.title : null;
  setName(id, { title: FAR.headingEnded(title), by: `${FAR.tab} ${FAR.on(nameOfMachine(at.machine))}` });
}

function keep(state: ReadTab): void {
  if (state.at !== null) useLayout.getState().setPanelParams(state.id, kept(state.at));
}

function Named({ state, window }: { state: ReadTab; window: FarWindow }) {
  const { session, lost } = useStore(window.state);
  useEffect(() => nameTab(state), [state, session, lost]);
  return null;
}

function readIn({ id, at }: ReadTab): void {
  if (at !== null) void readPlace(id, at, (machine) => openPlace({ machine, place: at.place }));
}

function ReadBody({ state, ctx }: { state: ReadTab; ctx: PanelToolContext }) {
  const { open: shown, going, said } = useFar((far) => far.tabs[state.id] ?? NO_FAR);
  const root = useRef<HTMLDivElement>(null);
  const idle = shown === null && going === null && said === null;
  useEffect(() => {
    if (state.at === null) ctx.close(); // it can never show anything
    else if (idle) readIn(state);
  }, [state, ctx, idle]);
  const open = said?.open ?? null;
  const { focusRequest } = ctx;
  useEffect(() => {
    if (focusRequest > 0 && !root.current?.contains(document.activeElement)) (root.current?.querySelector<HTMLElement>('.far') ?? root.current)?.focus({ preventScroll: true });
  }, [focusRequest]);
  const words = said !== null ? noPlaceWords(said.why, nameOfMachine(said.machine)) : going?.is === 'waiting' ? FAR.findingAway(nameOfMachine(going.machine)) : going?.is === 'finding' ? FAR.finding(going.share) : null;
  return (
    <div ref={root} tabIndex={-1} data-reading={shown !== null ? 'window' : said !== null ? said.why : (going?.is ?? 'finding')} className="relative h-full min-h-0 bg-bg outline-none">
      {shown !== null ? (
        <>
          <Named state={state} window={shown.window} />
          <FarView tab={state.id} session={null} />
          <PlaceBar tab={state.id} going={going} said={said} />
        </>
      ) : words !== null && (
        <div role="status" className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-ui text-fg-muted">
          <p>{words}</p>
          <div className="flex gap-2">
            {open !== null && <button type="button" className={BUTTON} onClick={() => (ctx.close(), open())}>{FAR.open}</button>}
            <button type="button" className={BUTTON} onClick={() => ctx.close()}>{going !== null ? FAR.cancel : FAR.close}</button>
          </div>
        </div>
      )}
    </div>
  );
}

export const readTool: PanelTool<ReadTab, ToRead | undefined> = {
  id: READ_TOOL,
  title: FAR.tab,
  icon: ArchiveIcon,
  pinnable: true,
  multiInstance: true,
  menu: false, // opened at a place, never empty
  createState({ instanceId, params }) {
    const state: ReadTab = { id: instanceId, at: toReadOf(params), off: () => {} };
    // its name follows what is read in it, drawn or not: the reading goes with the right to it (../../lane-b/access-forget.ts)
    const offFar = useFar.subscribe(({ tabs }, before) => {
      const [now, was] = [tabs[instanceId], before.tabs[instanceId]];
      if (now === was) return;
      if (state.at !== null && (now === undefined || now.open !== null)) state.at = kept(state.at); // the words were for that once
      if (now?.open === was?.open) return;
      nameTab(state);
    });
    // and what the session in it is called, which goes with that one's listing
    let called: string | null = null;
    const offSessions = useSessions.subscribe(() => {
      const window = useFar.getState().tabs[instanceId]?.open?.window;
      const session = window === undefined ? null : sessionReading(window);
      const now = session === null ? null : listedTitleOf(session);
      if (now === called) return;
      called = now;
      nameTab(state);
    });
    state.off = () => (offFar(), offSessions());
    nameTab(state);
    keep(state);
    return state;
  },
  open(state, params) {
    const at = toReadOf(params);
    if (at === null) return;
    state.at = at;
    nameTab(state);
    keep(state);
    readIn(state);
  },
  reuse(refs, params) {
    const wanted = toReadOf(params);
    const { panelParams } = useLayout.getState();
    return refs.find(({ id }) => {
      const at = toReadOf(panelParams[id]);
      return at !== null && at.machine === wanted?.machine && at.place.conversation === wanted.place.conversation;
    })?.id ?? null;
  },
  beforeClose: async () => true,
  dispose({ id, off }) {
    off();
    stopGoing(id);
    endFar(id);
  },
  render: ReadBody,
};
