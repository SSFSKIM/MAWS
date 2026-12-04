// The one Streamdown wrapper for every markdown surface (assistant text, user text, plan body, question descriptions):
// residue *Streamdown configuration*. `live` selects streaming mode for the block still arriving; a completed block is
// parsed once in static mode, and loses its caret. A surface with a link policy of its own (the question sheet's) draws
// its links itself through `link`; the transcript passes none and keeps TranscriptLink. perf-under-load M18 (board 951,
// ./parse-cache.ts): a caller that knows its text is finished passes `cache`, and that text's parse is kept across
// mounts. `live={false}` alone is not enough: some callers draw a streaming row's latest text in static mode (an
// attached renderer's Markdown node), and every prefix of it would land in the cache.
import { useMemo, type ComponentProps, type ComponentType } from 'react';
import { Streamdown, type ExtraProps } from 'streamdown';
import type { Root } from 'hast';
import type { Plugin } from 'unified';
import { useTranscriptContext } from '../context';
import { MermaidFence } from './MermaidFence';
import { STREAMDOWN_OPTIONS } from './options';
import { code, math } from './plugins';
import { remarkParseCache } from './parse-cache';
import { holdBackTable } from './streaming';

// Every `mermaid` fence renders through MermaidFence: code until the mermaid module has loaded and its fence has
// closed, and the first closed fence loads the module.
const RENDERERS = [{ language: 'mermaid', component: MermaidFence }];
const PLUGINS = { code, math, renderers: RENDERERS };
// Find's off-screen drawing (the context's `offscreen`) has no highlighter: Streamdown then draws each block's plain
// lines, as it does before highlighting arrives, with the same text
const OFFSCREEN_PLUGINS = { math, renderers: RENDERERS };

export interface MarkdownProps {
  markdown: string;
  live: boolean;
  decorate?: { source: Plugin; decorate: Plugin<[], Root> }; // source recognition, then trusted decoration after the HTML/URL gates
  link?: ComponentType<ComponentProps<'a'> & ExtraProps>; // draws every link in place of TranscriptLink; the transcript passes none
  cache?: boolean; // the text is finished and will not change: keep its parse (ignored while live)
}

const wholeDocument = (text: string) => [text];

// The parse cache wraps the parser and adds no transform, so where it stands changes no plugin's order; it stands after a
// decoration's source recognition, which extends that same parser. Only a finished text's list holds it; the lists are
// different processors in Streamdown's processor cache, which is keyed by the plugins' names.
const STATIC_REMARK = [remarkParseCache, ...STREAMDOWN_OPTIONS.remarkPlugins];

export function Markdown({ markdown: text, live, decorate, link, cache = false }: MarkdownProps) {
  const { offscreen } = useTranscriptContext();
  const markdown = useMemo(() => (live ? holdBackTable(text) : text), [text, live]);
  const kept = cache && !live && !offscreen; // find's off-screen drawing keeps the words it reads itself: it leaves the shared cache alone
  const remarkPlugins = useMemo(() => {
    const base = kept ? STATIC_REMARK : STREAMDOWN_OPTIONS.remarkPlugins;
    return decorate ? [decorate.source, ...base] : base;
  }, [decorate, kept]);
  const rehypePlugins = useMemo(() => decorate ? [...STREAMDOWN_OPTIONS.rehypePlugins, decorate.decorate] : STREAMDOWN_OPTIONS.rehypePlugins, [decorate]);
  const components = useMemo(() => (link ? { ...STREAMDOWN_OPTIONS.components, a: link } : STREAMDOWN_OPTIONS.components), [link]);
  return (
    <Streamdown
      {...STREAMDOWN_OPTIONS}
      remarkPlugins={remarkPlugins}
      rehypePlugins={rehypePlugins}
      components={components}
      parseMarkdownIntoBlocksFn={decorate ? wholeDocument : undefined}
      mode={live ? 'streaming' : 'static'}
      isAnimating={live}
      caret={live ? 'block' : undefined}
      parseIncompleteMarkdown={live}
      plugins={offscreen ? OFFSCREEN_PLUGINS : PLUGINS}
      dir="auto"
      className={live ? 'transcript-prose transcript-prose-live' : 'transcript-prose'}
    >
      {markdown}
    </Streamdown>
  );
}
