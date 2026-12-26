// The context popover (§5.5; mockup 04 vignette 5; W2: the toolbar's context ring opens it, `ContextRing.tsx`, since the
// status line is gone): `session.getContextUsage { detail: 'full' }` read on open (fresh for 10 s), the digest's
// percentage while it loads; `<used> of <max> · compacts at <threshold>` on one line, whose percentage and tokens left
// until compaction wait on that line for the pointer or focus (the word cut, C46; under it where nothing points, the
// touch rule, ticket 830), a segmented bar of what occupies the window with the threshold marked, the categories, and
// `Compact` (C49), which sends `/compact` when the session's catalogue lists it as a headless command.
// P2-A (X17): with no live process, the last reading the engine host kept for the session, labelled with when ("Last
// reading, 3 hours ago"), else the digest's, else "Not observed yet"; nothing is read from the engine and nothing starts
// on open; its Refresh (M3) is the owner's gesture that starts the session.
import type { SessionRecord } from '@shared/graph/session';
import type { GetContextUsageResponse } from '@shared/wire/control';
import { compactSession, useSessionControls } from '../session/controls/controls-for'; // P5 O9 M4
import { useCommand } from '../ipc/query';
import { FRESHNESS, useDrivenContext, useRestingContext } from '../sessions/observed'; // P2-A
import { useSessionCatalog } from '../stores/catalog';
import { toast } from '../stores/notices';
import { useSessions } from '../stores/sessions';
import { FRAME } from '../widgets/copy'; // P2-A
import { DormantGesture } from '../widgets/DormantGesture'; // P2-A
import { Tip } from '../ui/tip';
import { TouchFact } from '../ui/touch-fact';
import { CONTEXT_POPOVER } from './copy';
import { tokens } from './format';

const SEGMENT = ['bg-fg', 'bg-fg-muted', 'bg-accent', 'bg-fg-faint', 'bg-info'];

function Breakdown({ usage }: { usage: GetContextUsageResponse }) {
  const threshold = usage.isAutoCompactEnabled ? (usage.autoCompactThreshold ?? null) : null;
  const used = usage.categories.filter((c) => c.kind === 'used');
  const share = (n: number) => (usage.maxTokens > 0 ? (n / usage.maxTokens) * 100 : 0);
  const label = used.map((c) => `${c.name} ${tokens(c.tokens)}`).join(', ');
  const onPointing = CONTEXT_POPOVER.usedOnPointing(usage.percentage.toFixed(1), threshold === null ? null : tokens(Math.max(0, threshold - usage.totalTokens)));
  return (
    <>
      <Tip content={onPointing} description={onPointing}>
        <p tabIndex={0} className="self-start rounded-sm outline-accent focus-visible:outline-2">
          {CONTEXT_POPOVER.figures(tokens(usage.totalTokens), tokens(usage.maxTokens), threshold === null ? null : tokens(threshold))}
        </p>
      </Tip>
      <TouchFact block className="-mt-2 text-ui-sm">
        {onPointing}
      </TouchFact>
      <div role="img" aria-label={`Context breakdown: ${label}${threshold !== null ? `. Autocompact at ${tokens(threshold)}` : ''}`} className="relative flex h-2 overflow-hidden rounded-sm bg-bg-active">
        {used.map((c, i) => (
          <span key={c.name} title={`${c.name}: ${tokens(c.tokens)}`} className={`h-full shrink-0 border-r border-bg-overlay ${SEGMENT[i % SEGMENT.length]}`} style={{ width: `${share(c.tokens)}%` }} />
        ))}
        {threshold !== null && <span aria-hidden className="absolute inset-y-0 w-px bg-warning" style={{ left: `${share(threshold)}%` }} />}
      </div>
      <table aria-label="Context token breakdown" className="w-full text-ui-sm">
        <tbody>
          {usage.categories.map((c) => (
            <tr key={c.name}>
              <td className="py-0.5">
                {c.name}
                {c.kind === 'deferred' && <span className="text-fg-faint"> · not in the window</span>}
              </td>
              <td className="py-0.5 text-right text-fg-muted tabular-nums">{tokens(c.tokens)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export function ContextPopoverBody({ record, close }: { record: SessionRecord; close: () => void }) {
  const id = record.appId;
  const live = useSessions((s) => s.engine.get(id)?.process === 'ready');
  const held = useSessions((s) => s.records.has(id)); // not a terminal's on another machine, which nothing here starts
  const digest = useSessions((s) => s.digests.get(id)?.context ?? null);
  const usage = useCommand('session.getContextUsage', { appSessionId: id, detail: 'full' }, { enabled: live, staleTime: 10_000 });
  const resting = useRestingContext(id, { enabled: !live, sampled: digest }); // P2-A
  const catalog = useSessionCatalog(live ? id : null);
  // P5 O9 M5: a terminal session driven through its bridge: the bridge's latest usage, and its compact control
  const controls = useSessionControls(id);
  const driven = controls !== null && controls.turn() !== null;
  const drivenContext = useDrivenContext(id);
  const drivenReading = drivenContext?.answer ?? null; // the engine's own breakdown, through the bridge
  const compactable = driven ? controls.capability('compact').available : live && catalog.commands.some((c) => c.name === 'compact') && !catalog.terminalOnly.includes('compact');

  const compact = async () => {
    close();
    const result = await compactSession(id); // P5 O9 M4: the session's controls port (lane B: today's `/compact` send)
    if (result.state === 'refused') toast({ level: 'warning', text: `Compact did not start: ${result.message}`, actions: [], dismissible: true });
  };

  const reading = (context: { percent: number; maxTokens: number }) => `${Math.round(context.percent)}% of ${tokens(context.maxTokens)} used`;
  let body;
  if (driven && drivenReading) body = <Breakdown usage={drivenReading} />; // P5 O9 M5
  else if (driven && drivenContext) body = <p className="text-fg-muted">{drivenContext.window ? reading(drivenContext.window) : CONTEXT_POPOVER.used(tokens(drivenContext.totalTokens))}</p>;
  else if (live && usage.data) body = <Breakdown usage={usage.data} />; // P2-A: a cached full read is a live view; dormant, the dated reading below
  else if (!live && resting)
    body = (
      <>
        <p className="text-fg-muted">{resting.window ? reading(resting.window) : CONTEXT_POPOVER.used(tokens(resting.totalTokens))}</p>
        {resting.at !== null && <p className="text-ui-sm text-fg-muted">{FRESHNESS.lastReading(resting.at)}</p>}
      </>
    );
  else if (live && digest) body = <p className="text-fg-muted">{reading(digest)}</p>;
  else body = <p className="text-fg-muted">{live ? 'Reading the context window…' : FRESHNESS.notObserved}</p>;

  return (
    <div className="flex flex-col gap-2.5 p-3.5">
      <h3 className="font-semibold">Context window</h3>
      {body}
      {live && usage.isError && digest === null && <p className="text-ui-sm text-fg-muted">{usage.error.message}</p>}
      {/* P2-A M3: not live, the owner's Refresh starts the session; the host samples the context at ready and the full read follows */}
      {!live && !driven && held && <DormantGesture appSessionId={id} label={FRAME.refresh} />}{/* P2-A */}
      {compactable && (
        <button type="button" onClick={() => void compact()} className="self-start rounded-sm border border-border-strong px-2 py-0.5 outline-accent hover:bg-bg-hover focus-visible:outline-2">
          {CONTEXT_POPOVER.compact}
        </button>
      )}
    </div>
  );
}
