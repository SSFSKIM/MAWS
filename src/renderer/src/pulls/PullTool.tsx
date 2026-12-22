// The tab of one pull request in a session's space (`open.ts`): the same view the Pull requests page has beside its list,
// told by its number and title and marked by its state. A tab behind another has no body, so where the reader was, and
// the commit they were at, wait here: coming back shows no newer commits by itself.
import { useCallback, useEffect, useRef, type ComponentType } from 'react';
import { PullRefSchema, pullKey, type PullRef } from '@shared/graph/pull-request';
import { PullStateSchema, type PullState, type PullView as View } from '@shared/ipc/schema/pulls';
import { instanceOf, setName } from '../panel/host';
import type { PanelTool, PanelToolContext } from '../panel/tool';
import { useLayout } from '../stores/layout';
import { nameOf, PULLS, VIEW } from './copy';
import { PullIcon } from './icons';
import { PULL_TOOL, type PullParams } from './open';
import { PullView, type Reading } from './PullView';
import { forgetPart, showPart } from './store';

export interface PullTabState {
  tabId: string;
  pull: PullRef | null; // null: a stored tab that names none
  reading: Reading;
}

const tinted = (tone: string): ComponentType<{ className?: string }> => function StatePullIcon({ className = '' }) {
  return <PullIcon className={`${className} ${tone}`} />;
};
const ICONS: Record<PullState, ComponentType<{ className?: string }>> = { open: tinted('text-success!'), draft: PullIcon, merged: tinted('text-info!'), closed: tinted('text-danger!') };

function paramsOf(params: unknown): PullParams | null {
  const { repository, number, title, state } = (params ?? {}) as Partial<Record<keyof PullParams, unknown>>;
  const pull = PullRefSchema.safeParse({ repository, number });
  if (!pull.success) return null;
  const at = PullStateSchema.safeParse(state);
  return { ...pull.data, ...(typeof title === 'string' && title !== '' && { title }), ...(at.success && { state: at.data }) };
}

function nameTab(tabId: string, { title, state, ...pull }: PullParams): void {
  const where = state === undefined ? '' : `, ${PULLS.state[state].toLowerCase()}`;
  setName(tabId, title === undefined ? { title: nameOf(pull), by: `${VIEW.kind}${where}` } : { title: `#${pull.number} ${title}`, by: `${nameOf(pull)}${where}`, icon: state && ICONS[state] });
}

const focusSeen = new WeakMap<PullTabState, number>(); // the last focus request each tab's body acted on

function PullBody({ state, ctx }: { state: PullTabState; ctx: PanelToolContext }) {
  const { tabId, pull, reading } = state;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (pull === null) ctx.close(); // it can never show anything
  }, [pull, ctx]);
  useEffect(() => {
    if (ctx.focusRequest <= (focusSeen.get(state) ?? 0)) return;
    focusSeen.set(state, ctx.focusRequest);
    box.current?.focus({ preventScroll: true });
  }, [ctx.focusRequest, state]);
  const onRead = useCallback(({ repository, number, title, state: at }: Pick<View, 'repository' | 'number' | 'title' | 'state'>) => {
    const params = { repository, number, title, state: at };
    nameTab(tabId, params);
    useLayout.getState().setPanelParams(tabId, params);
  }, [tabId]);
  if (pull === null) return null;
  return (
    <div ref={box} tabIndex={-1} className="h-full min-h-0 outline-none">
      <PullView pull={pull} beside={ctx.appSessionId} reading={reading} onRead={onRead} />
    </div>
  );
}

export const pullTool: PanelTool<PullTabState, PullParams | undefined> = {
  id: PULL_TOOL,
  title: VIEW.kind,
  icon: PullIcon,
  pinnable: true,
  multiInstance: true,
  menu: false, // opened from a link or a session's card, never empty
  createState({ instanceId, params }) {
    const held = paramsOf(params);
    if (held !== null) nameTab(instanceId, held);
    if (params?.part) showPart(instanceId, params.part);
    return { tabId: instanceId, pull: held && { repository: held.repository, number: held.number }, reading: { place: instanceId, at: null, top: 0 } };
  },
  open({ tabId }, params) {
    if (params?.part) showPart(tabId, params.part);
  },
  reuse(refs, params) {
    const wanted = paramsOf(params);
    if (wanted === null) return null;
    const { panelParams } = useLayout.getState();
    return refs.find(({ id }) => {
      const pull = (instanceOf(id)?.state as PullTabState | undefined)?.pull ?? paramsOf(panelParams[id]);
      return pull !== null && pullKey(pull) === pullKey(wanted);
    })?.id ?? null;
  },
  beforeClose: async () => true, // words not yet sent are kept with the pull request (`store.ts`)
  dispose: ({ tabId }) => forgetPart(tabId),
  render: PullBody,
};
