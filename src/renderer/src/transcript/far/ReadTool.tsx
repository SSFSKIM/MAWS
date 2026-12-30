// The tab a conversation is read in where no session holds it (RW10 P6; ./open.ts): a far window with no present under it,
// so with nothing to go back to, and no composer. What it is called and when it ended come with the answer, and the tab
// keeps its name for the next start, when it is asked for anew.
import { useEffect, useRef } from 'react';
import { useStore } from 'zustand';
import { PlaceSchema } from '@shared/graph/history-place';
import { setName } from '../../panel/host';
import type { PanelTool, PanelToolContext } from '../../panel/tool';
import { useLayout } from '../../stores/layout';
import { ArchiveIcon } from '../../ui/icons';
import { FarView } from '../lazy';
import { FAR, noPlaceWords } from './copy';
import { PlaceBar } from './FarLayer';
import { nameOfMachine, readPlace, stopGoing } from './go';
import { READ_TOOL, type ToRead } from './open';
import { leaveFar, NO_FAR, setFar, useFar } from './store';
import type { FarWindow } from './window';

export interface ReadTab { id: string; at: ToRead | null } // null: a stored tab that names no conversation

const BUTTON = 'shrink-0 rounded-sm border border-border px-2 py-0.5 text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2';

function toReadOf(params: unknown): ToRead | null {
  const { machine, place } = (params ?? {}) as Partial<Record<keyof ToRead, unknown>>;
  const read = PlaceSchema.safeParse(place);
  return read.success && typeof machine === 'string' && machine !== '' ? { machine, place: read.data } : null;
}

function titleOf(params: unknown): string | null {
  const { title } = (params ?? {}) as { title?: unknown };
  return typeof title === 'string' && title !== '' ? title : null;
}

function nameTab(state: ReadTab, title = titleOf(useLayout.getState().panelParams[state.id])): void {
  if (state.at === null) return;
  setName(state.id, { title: FAR.headingEnded(title), by: `${FAR.tab} ${FAR.on(nameOfMachine(state.at.machine))}` });
  useLayout.getState().setPanelParams(state.id, { ...state.at, ...(title !== null && { title }) });
}

function Named({ state, window }: { state: ReadTab; window: FarWindow }) {
  const { session } = useStore(window.state);
  const title = session.is === 'ended' ? session.title : null;
  useEffect(() => {
    if (title !== null) nameTab(state, title);
  }, [state, title]);
  return null;
}

function ReadBody({ state, ctx }: { state: ReadTab; ctx: PanelToolContext }) {
  const { open, going, said } = useFar((far) => far.tabs[state.id] ?? NO_FAR);
  const root = useRef<HTMLDivElement>(null);
  const idle = open === null && going === null && said === null;
  useEffect(() => {
    if (state.at === null) ctx.close(); // it can never show anything
    else if (idle) void readPlace(state.id, state.at);
  }, [state, ctx, idle]);
  const { focusRequest } = ctx;
  useEffect(() => {
    if (focusRequest > 0 && !root.current?.contains(document.activeElement)) (root.current?.querySelector<HTMLElement>('.far') ?? root.current)?.focus({ preventScroll: true });
  }, [focusRequest]);
  const words = said !== null ? noPlaceWords(said.why, nameOfMachine(said.machine)) : going?.is === 'waiting' ? FAR.findingAway(nameOfMachine(going.machine)) : going?.is === 'finding' ? FAR.finding(going.share) : null;
  return (
    <div ref={root} tabIndex={-1} data-reading={open !== null ? 'window' : said !== null ? said.why : (going?.is ?? 'finding')} className="relative h-full min-h-0 bg-bg outline-none">
      {open !== null ? (
        <>
          <Named state={state} window={open.window} />
          <FarView tab={state.id} session={null} />
          <PlaceBar tab={state.id} going={going} said={said} />
        </>
      ) : words !== null && (
        <div role="status" className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-ui text-fg-muted">
          <p>{words}</p>
          <button type="button" className={BUTTON} onClick={() => ctx.close()}>{going !== null ? FAR.cancel : FAR.close}</button>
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
    const state: ReadTab = { id: instanceId, at: toReadOf(params) };
    nameTab(state, titleOf(params));
    return state;
  },
  open(state, params) {
    const at = toReadOf(params);
    if (at === null) return;
    state.at = at;
    nameTab(state);
    void readPlace(state.id, at);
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
  dispose({ id }) {
    stopGoing(id);
    leaveFar(id);
    setFar(id, { said: null, going: null });
  },
  render: ReadBody,
};
