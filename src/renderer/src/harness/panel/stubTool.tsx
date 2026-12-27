// The harness-only panel tool `harness-stub` (C8a, M1): a tool that registers nothing with the header. The body prints
// what the host hands it (`harness-stub · <instanceId> · <session> · pinned · visible · focus <n>`) and is taller than
// the panel, keeping its scroll offset in its state so it returns where it was after the host unmounts it.
import { useLayoutEffect, useRef } from 'react';
import { bareOf } from '@shared/machine/address';
import { Icon } from '../../app/IconButton';
import type { PanelTool, PanelToolContext } from '../../panel/tool';

interface StubState {
  instanceId: string;
  scrollTop: number;
}

export const stubTool: PanelTool<StubState, unknown> = {
  id: 'harness-stub',
  title: 'Stub',
  icon: StubIcon,
  pinnable: true,
  multiInstance: true,
  createState: (init) => ({ instanceId: init.instanceId, scrollTop: 0 }),
  beforeClose: async () => true,
  dispose() {},
  render: StubBody,
};

function StubBody({ state, ctx }: { state: StubState; ctx: PanelToolContext }) {
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = state.scrollTop;
  }, [state]);
  const line = [
    'harness-stub',
    state.instanceId,
    ctx.appSessionId === null ? 'no session' : bareOf(ctx.appSessionId), // P5 O6 M2: the fake session's name ('A'), not its address
    ctx.pinned ? 'pinned' : 'unpinned',
    ctx.visible ? 'visible' : 'hidden',
    `focus ${ctx.focusRequest}`,
  ].join(' · ');

  return (
    <div ref={scroller} onScroll={(e) => remember(state, e.currentTarget.scrollTop)} className="h-full overflow-auto p-3 text-ui text-fg">
      <p className="font-mono text-ui-sm text-fg-muted">{line}</p>
      {/* Taller than the panel at every width, so scroll restoration is observable. */}
      <div aria-hidden className="mt-3 h-[1600px] rounded-sm border border-dashed border-border" />
    </div>
  );
}

const remember = (state: StubState, scrollTop: number) => {
  state.scrollTop = scrollTop;
};

function StubIcon({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <rect x="3" y="3" width="10" height="10" rx="2" />
    </Icon>
  );
}
