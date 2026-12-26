// The composer's plugin sites (R2; the waves plan's R2 rulings, charter D-9 as amended 2026-10-01): what a plugin draws
// through the engine's remote surface around the composer, present only while a plugin hooks the site and nothing in
// its place otherwise (MAWS draws none of these itself). AbovePrompt: a band in the column above the composer frame,
// the tree scrolling past twelve rows (the props Claude Desktop sends, c95e4d2cf-BLkI1oZK.js:9934-9941), each mod's row
// of it laid out by the band (band-shape.ts). SessionMode: a
// chip after the permission mode in the toolbar, the tree on one line, or the mode labels a hook added. PromptHint: a dim
// line under the frame, the tree or the hint a hook wrote and what it put after it (`tail`).
import { useCallback, useRef } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { BandNothingDrawn, drawnTree, SurfaceSite } from '../../engine-surface';
import { useCells } from '../../engine-surface/cells';
import { useSavedDrawings } from '../../engine-surface/saved-drawings';
import type { SiteAnswer } from '../../engine-surface';
import { BandMenu } from './BandMenu';
import { shownBand, useHiddenRows } from './band-rows';
import { shapedBand } from './band-shape';

export const PLUGIN_SITES = { band: 'From plugins', mode: 'Plugin modes', hint: 'Plugin hint' };
const BAND_ROWS = 12;
const NO_MODES: readonly string[] = [];
// Wrap intact when possible, but never let a plugin drawing exceed its toolbar's own width.
const MODE_CLASS = 'inline-flex h-6 max-w-[min(16rem,100%)] min-w-0 shrink-0 items-center overflow-hidden px-1.5 text-ui-sm whitespace-nowrap text-fg-muted';
// A mod's framed Button there is drawn as the toolbar's own: no frame, and its fill on hover alone.
const MODE_BUTTONS = '[&_button.border]:border-transparent [&_button.border]:bg-transparent [&_button.border]:hover:bg-bg-hover';

const HINT_CLASS = 'min-w-0 truncate px-3 text-ui-sm text-fg-faint';

export function PluginBand({ appSessionId, working }: { appSessionId: AppSessionId; working: boolean }) {
  useSavedDrawings(appSessionId);
  const ref = useRef<HTMLDivElement>(null);
  const hidden = useHiddenRows((s) => s.mods);
  const shown = useCallback((answer: SiteAnswer) => shapedBand(answer, shownBand(answer, hidden)), [hidden]);
  const { columns } = useCells(ref, { columns: 100, rows: BAND_ROWS });
  const props = { hasSurvey: false, isWorking: working, maxRows: BAND_ROWS, bodyColumns: columns, scroll: { offset: 0, bodyRows: BAND_ROWS }, view: {} };
  return (
    <div ref={ref} className="min-w-0">
      <SurfaceSite
        appSessionId={appSessionId}
        component="AbovePrompt"
        instanceId="above-prompt"
        props={props}
        engine={(answer) => <BandNothingDrawn appSessionId={appSessionId} answer={answer} />}
        shown={shown}
        frame={(tree, answer) => (
          <div data-hover-scope="" className="relative min-w-0">
            <section aria-label={PLUGIN_SITES.band} data-plugin-band="" className="flex max-h-[calc(12lh+1rem)] min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-bg-raised px-3 py-2 text-ui text-fg">
              {tree}
            </section>
            {/* over the band's top edge, as far in as the band's own padding: a mod's controls stand at the right edge */}
            <div className="pointer-events-none absolute -top-5 right-2 size-8 [&>button]:pointer-events-auto [&>button]:border [&>button]:border-border">
              <BandMenu answer={answer} />
            </div>
          </div>
        )}
      />
    </div>
  );
}

// A hook that drew nothing of its own but rewrote the props: the words it gave MAWS's own drawing of the site (which is
// otherwise nothing: MAWS shows no mode labels or hint of its own here).
export const rewrittenModes = (answer: SiteAnswer): string => (answer.rewritten && Array.isArray(answer.props.modes) ? answer.props.modes.filter((m): m is string => typeof m === 'string').join(' & ') : '');
const HINT_MAX = 512; // Desktop's
export const rewrittenHint = ({ rewritten, props: { hint, tail } }: SiteAnswer): string =>
  rewritten ? [hint, tail].filter((words) => typeof words === 'string').join(' ').replace(/\s+/g, ' ').trim().slice(0, HINT_MAX) : '';

export function PluginModeSlot({ appSessionId }: { appSessionId: AppSessionId }) {
  return (
    <SurfaceSite
      appSessionId={appSessionId}
      component="SessionMode"
      instanceId="session-mode"
      props={{ modes: NO_MODES }}
      frame={(tree) => (
        <span aria-label={PLUGIN_SITES.mode} data-plugin-mode="" className={`${MODE_CLASS} ${MODE_BUTTONS}`}>
          {tree}
        </span>
      )}
      engine={(answer) => {
        const words = answer?.hooked ? rewrittenModes(answer) : '';
        return words ? (
          <span aria-label={PLUGIN_SITES.mode} data-plugin-mode="" className={MODE_CLASS}>
            {words}
          </span>
        ) : null;
      }}
    />
  );
}

export function PluginHint({ appSessionId, isDraft, isWorking }: { appSessionId: AppSessionId; isDraft: boolean; isWorking: boolean }) {
  return (
    <SurfaceSite
      appSessionId={appSessionId}
      component="PromptHint"
      instanceId="prompt-hint"
      props={{ isDraft, isWorking, hint: '' }}
      frame={(tree) => <div aria-label={PLUGIN_SITES.hint} data-plugin-hint="" className={HINT_CLASS}>{tree}</div>}
      engine={(answer) => {
        const words = answer?.hooked ? rewrittenHint(answer) : '';
        if (words === '') return null;
        // inside a drawing that keeps MAWS's own place in it, the words alone
        return drawnTree(answer) ? words : <div aria-label={PLUGIN_SITES.hint} data-plugin-hint="" className={HINT_CLASS}>{words}</div>;
      }}
    />
  );
}
