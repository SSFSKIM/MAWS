// The one Streamdown wrapper for every markdown surface (assistant text, user text, plan body, question descriptions):
// residue *Streamdown configuration*. `live` selects streaming mode for the block still arriving; a completed block is
// parsed once in static mode, and loses its caret. A surface with a link policy of its own (the question sheet's) draws
// its links itself through `link`; the transcript passes none and keeps TranscriptLink. A completed block's parse is kept
// across mounts (perf-under-load M18, board 951: ./parse-cache.ts); a live block's never is.
import { useMemo, type ComponentProps, type ComponentType } from 'react';
import { Streamdown, type ExtraProps } from 'streamdown';
import type { Root } from 'hast';
import type { Plugin } from 'unified';
import { MermaidFence } from './MermaidFence';
import { STREAMDOWN_OPTIONS } from './options';
import { code, math } from './plugins';
import { remarkParseCache } from './parse-cache';
import { holdBackTable } from './streaming';

// Every `mermaid` fence renders through MermaidFence: code until the mermaid module has loaded and its fence has
// closed, and the first closed fence loads the module.
const PLUGINS = { code, math, renderers: [{ language: 'mermaid', component: MermaidFence }] };

export interface MarkdownProps {
  markdown: string;
  live: boolean;
  decorate?: { source: Plugin; decorate: Plugin<[], Root> }; // source recognition, then trusted decoration after the HTML/URL gates
  link?: ComponentType<ComponentProps<'a'> & ExtraProps>; // draws every link in place of TranscriptLink; the transcript passes none
}

const wholeDocument = (text: string) => [text];

// The parse cache wraps the parser and adds no transform, so where it stands changes no plugin's order; it stands after a
// decoration's source recognition, which extends that same parser. A live block's list leaves it out: a streaming text
// is never kept, and the two lists are two processors in Streamdown's processor cache, keyed by the plugins' names.
const STATIC_REMARK = [remarkParseCache, ...STREAMDOWN_OPTIONS.remarkPlugins];

export function Markdown({ markdown: text, live, decorate, link }: MarkdownProps) {
  const markdown = useMemo(() => (live ? holdBackTable(text) : text), [text, live]);
  const remarkPlugins = useMemo(() => {
    if (!decorate) return live ? STREAMDOWN_OPTIONS.remarkPlugins : STATIC_REMARK;
    return live ? [decorate.source, ...STREAMDOWN_OPTIONS.remarkPlugins] : [decorate.source, ...STATIC_REMARK];
  }, [decorate, live]);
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
      plugins={PLUGINS}
      dir="auto"
      className={live ? 'transcript-prose transcript-prose-live' : 'transcript-prose'}
    >
      {markdown}
    </Streamdown>
  );
}
