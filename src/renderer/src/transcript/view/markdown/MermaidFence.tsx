// The renderer for `mermaid` fences once the mermaid module has loaded (plugins.ts): a fence whose closing fence is
// present renders as a diagram, any other renders as code, so a diagram never draws from partial source. Completeness
// comes from Streamdown's incomplete-block flag (the last block of a streaming answer) and from the fence's own parse
// (plugins.ts marks a fence that never closed, live or not, in its metastring). The fence is re-rendered through a
// nested Streamdown, with the mermaid plugin for a diagram and without it for code, so both keep Streamdown's own
// blocks and controls.
//
// A closed fence keeps showing as code until its diagram has drawn: Streamdown's diagram block is an empty frame while
// mermaid lays it out (about a third of a second, longer for the first diagram of a page load), so the diagram renders
// hidden beside the code and replaces it once its SVG is in place. A diagram mermaid cannot draw stays as its code, with
// a muted line saying so.
//
// Find's off-screen drawing of a row (the context's `offscreen`, view/find/words.ts) draws every fence as a fence whose
// diagram has not loaded, its code unhighlighted, and never loads mermaid: the container is skipped chrome for find
// (view/find/scope.ts), so no fence gives searched words, drawn or not.
//
// A Markdown handed `diagrams={false}` (the hosted store's H7, S19: a surface whose host draws no diagram, such as a page
// on Fleet Web's origin, where agent-written Markdown shows a diagram's fence as code) draws every fence as code, its
// lines highlighted as any code block's, and never loads mermaid for it, whatever another Markdown of the page has loaded.
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Streamdown, type CustomRendererProps } from 'streamdown';
import { DIAGRAM } from '../../model/copy';
import { useTranscriptContext } from '../context';
import { STREAMDOWN_OPTIONS } from './options';
import { code, openFenceOf, useMermaidLoader, useMermaidPlugin, usePaletteDirective } from './plugins';
import { useOwnLook } from '../../../ui/own-look'; // mod client repair, U6

const CODE_ONLY = { code };
const NO_PLUGINS = {};

// The fence's source as its own markdown, closed when the fence closed.
function fencedOf(source: string, isIncomplete: boolean, marked: string | undefined) {
  const { open, meta } = openFenceOf(marked);
  const complete = !isIncomplete && !open;
  const opening = `\`\`\`mermaid${meta ? ` ${meta}` : ''}`;
  return { complete, fenced: complete ? `${opening}\n${source}\n\`\`\`` : `${opening}\n${source}` };
}

/** Whether the Markdown a fence stands in draws diagrams (S19): its `diagrams` prop, on unless a surface turns it off. */
export const DiagramsContext = createContext(true);

export function MermaidFence(props: CustomRendererProps) {
  const offscreen = useTranscriptContext().offscreen;
  const diagrams = useContext(DiagramsContext);
  return offscreen ? <UnloadedFence {...props} plugins={NO_PLUGINS} /> : diagrams ? <DrawnFence {...props} /> : <UnloadedFence {...props} plugins={CODE_ONLY} />;
}

// The fence as code, never loading mermaid: unhighlighted off-screen, highlighted where diagrams are off
function UnloadedFence({ code: source, isIncomplete, meta: marked, plugins }: CustomRendererProps & { plugins: typeof NO_PLUGINS | typeof CODE_ONLY }) {
  const { fenced } = fencedOf(source, isIncomplete, marked);
  return (
    <div className="transcript-mermaid">
      <Streamdown {...STREAMDOWN_OPTIONS} mode="static" plugins={plugins}>
        {fenced}
      </Streamdown>
    </div>
  );
}

function DrawnFence({ code: source, isIncomplete, meta: marked }: CustomRendererProps) {
  const mermaid = useMermaidPlugin();
  const { complete, fenced } = fencedOf(source, isIncomplete, marked);
  useMermaidLoader(complete);
  const diagram = complete && mermaid !== null;
  // mod client repair, U6: a plan's diagram keeps MAWS's colours, as the plan does
  const palette = usePaletteDirective('data-own-look' in useOwnLook());
  const drawn = palette === '' ? fenced : fencedOf(`${source}${palette}`, isIncomplete, marked).fenced;
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const outcome = useOutcome(root, diagram ? source : null);
  useInlineDiagram(root);
  const withDiagrams = useMemo(() => (mermaid ? { code, mermaid } : CODE_ONLY), [mermaid]);
  return (
    <div className="transcript-mermaid" data-drawn={outcome === 'drawn' ? '' : undefined}>
      {diagram && (
        <div ref={setRoot} className="transcript-mermaid-diagram">
          <Streamdown {...STREAMDOWN_OPTIONS} mode="static" plugins={withDiagrams} mermaid={FAILURE_MARKER}>
            {drawn}
          </Streamdown>
        </div>
      )}
      {outcome !== 'drawn' && (
        <Streamdown {...STREAMDOWN_OPTIONS} mode="static" plugins={CODE_ONLY}>
          {fenced}
        </Streamdown>
      )}
      {outcome === 'failed' && <p className="transcript-mermaid-failed">{DIAGRAM.failed}</p>}
    </div>
  );
}

// Streamdown 2.6's panZoom flag hides controls but does not disable its wheel/pointer listeners, and also hides
// fullscreen controls. Keep those controls enabled for its body portal; shield only the inline diagram before the
// library's native listeners run. Never preventDefault: the wheel still scrolls the transcript. Toolbar clicks pass.
function useInlineDiagram(root: HTMLElement | null) {
  useEffect(() => {
    if (!root) return;
    const stopInlineGesture = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('[data-streamdown="mermaid"]')) event.stopPropagation();
    };
    root.addEventListener('wheel', stopInlineGesture, { capture: true, passive: true });
    root.addEventListener('pointerdown', stopInlineGesture, true);
    return () => {
      root.removeEventListener('wheel', stopInlineGesture, true);
      root.removeEventListener('pointerdown', stopInlineGesture, true);
    };
  }, [root]);
}

// Streamdown's error box for a diagram mermaid rejected, replaced by a marker the hidden diagram's observer reads: the
// fence stays as its code, with one muted line saying the diagram could not be drawn.
const FAILURE_MARKER = { errorComponent: () => <span data-mermaid-failed="" /> };

// What became of the diagram of `source` (null: none is drawing) in `root`, the diagram's element: its SVG is in
// place, mermaid rejected it, or neither yet.
function useOutcome(root: HTMLElement | null, source: string | null): 'drawing' | 'drawn' | 'failed' {
  const [settled, setSettled] = useState<{ source: string; outcome: 'drawn' | 'failed' } | null>(null);
  useEffect(() => {
    if (source === null || !root) return;
    const check = () => {
      if (root.querySelector('[data-streamdown="mermaid"] [role="img"] > svg')) setSettled({ source, outcome: 'drawn' });
      else if (root.querySelector('[data-mermaid-failed]')) setSettled({ source, outcome: 'failed' });
    };
    check();
    const observer = new MutationObserver(check);
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [root, source]);
  return source !== null && settled?.source === source ? settled.outcome : 'drawing';
}
