// One peer's row in the Peers tool (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §6, §10; R8): two lines,
// the peer's alias, with its machine's name where that is not the panel's session's machine (at every depth: main's
// `sameMachine` is against the session each ask names, a nested level's parent), and sminos's works-on line
// for it; its state as a word only where the word says something (Working, a waiting word, Stopped; nothing for idle);
// a request of the peer's waiting on the person carries the Agents rows' waiting disc. A row whose peer has spawned
// sessions of its own that have not ended has a second control, its disclosure, as an Agents row has: `(+N)` while
// closed, then an arrow. The row and its disclosure are two controls, neither inside the other.
//
// `onOpen` is the drill-in's hook (M3): a button laid over the whole row opens the peer in the panel, as an Agents
// row's does; absent, the row opens nothing and is not a control.
import { useId } from 'react';
import type { MachineRef } from '@shared/machine/ref';
import type { Peer } from '@shared/peers/model';
import { WAITING_TONE_CLASS } from '../../attention/derive';
import { ipc } from '../../ipc/client';
import { selectPendingOf, useAttention } from '../../stores/attention';
import { useMachines } from '../../stores/machines';
import { machineName } from '../../stores/org-projects';
import { useSessions } from '../../stores/sessions';
import { Chevron, indent } from '../agents/subagents/AgentRow';
import { PEERS_COPY } from './copy';
import { PeersIcon } from './PeersIcon';
import { rowStateOf } from './row-state';

const DISC = { calm: 'bg-info', warning: 'bg-warning' } as const; // the waiting mark's tone, as an Agents row's

export function PeerRow({
  peer, depth, shownMachine, under, onOpen,
}: {
  peer: Peer;
  depth: number;
  shownMachine: MachineRef; // the panel's session's machine
  under: { open: boolean; onToggle: () => void } | null; // the disclosure, while the peer has spawned sessions that have not ended
  onOpen?: (peer: Peer) => void;
}) {
  const id = useId();
  const digest = useSessions((s) => s.digests.get(peer.target));
  const listed = useSessions((s) => s.listed.get(peer.target));
  const pending = useAttention((s) => selectPendingOf(s, peer.target));
  const machine = useMachines((s) => (peer.machine === shownMachine ? null : machineName(s.machines, peer.machine, ipc.localMachine)));
  const { state, word, waiting } = rowStateOf(peer, digest, listed, pending);
  const alias = peer.alias === '' ? PEERS_COPY.unnamed : peer.alias;
  return (
    <div
      data-peer-row={peer.target}
      data-depth={depth}
      data-state={state}
      data-waiting={waiting !== null || undefined}
      style={indent(depth)}
      className={`relative flex min-h-12 items-stretch ${depth > 0 ? 'border-l border-border-strong' : ''}`}
    >
      {onOpen && (
        <button
          type="button"
          data-part="open"
          aria-labelledby={`${id}-text ${id}-state`}
          onClick={() => onOpen(peer)}
          className="absolute inset-0 outline-accent hover:bg-bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2"
        />
      )}
      <span className="pointer-events-none relative flex min-w-0 flex-1 items-center gap-2.5 py-2 pl-3.5">
        {/* the glyph's slot holds the waiting disc at its right, out of the flow, so the mark never moves the text */}
        <span data-part="glyph" className="relative flex shrink-0 text-fg-muted">
          <PeersIcon className="size-4" />
          {waiting !== null && <span data-part="waiting" data-tone={waiting.tone} aria-hidden="true" className={`absolute top-1/2 -right-1.5 size-1.5 -translate-y-1/2 rounded-full ${DISC[waiting.tone]}`} />}
        </span>
        <span id={`${id}-text`} className="min-w-0 flex-1 text-left">
          <span className="flex min-w-0 items-baseline gap-1.5">
            <span data-part="alias" className="min-w-0 truncate font-medium">
              {alias}
            </span>
            {machine !== null && (
              <span data-part="machine" className="shrink-0 text-ui-sm text-fg-muted">
                {machine}
              </span>
            )}
          </span>
          {peer.worksOn !== '' && (
            <span data-part="works-on" title={peer.worksOn} className="block min-w-0 truncate text-ui-sm text-fg-muted">
              {peer.worksOn}
            </span>
          )}
        </span>
      </span>
      {under && <Disclosure alias={alias} count={peer.spawned} open={under.open} onToggle={under.onToggle} />}
      <span id={`${id}-state`} data-part="state" className={`pointer-events-none relative flex shrink-0 items-center pr-3.5 pl-2 text-ui-sm whitespace-nowrap ${waiting === null ? 'text-fg-muted' : WAITING_TONE_CLASS[waiting.tone]}`}>
        {word}
      </span>
    </div>
  );
}

// `(+N)` and its arrow: N the peer's spawned sessions that have not ended and that the reader may see, while closed.
function Disclosure({ alias, count, open, onToggle }: { alias: string; count: number; open: boolean; onToggle: () => void }) {
  const n = open ? 0 : count;
  return (
    <button
      type="button"
      data-part="under"
      aria-expanded={open}
      aria-label={PEERS_COPY.underLabel(n, alias)}
      onClick={onToggle}
      className="relative flex shrink-0 items-center gap-0.5 px-1.5 text-ui-sm text-fg-faint tabular-nums outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 focus-visible:-outline-offset-2"
    >
      {n > 0 && <span data-part="under-count">{PEERS_COPY.under(n)}</span>}
      <Chevron open={open} />
    </button>
  );
}
