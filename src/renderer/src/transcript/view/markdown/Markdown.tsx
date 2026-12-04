// The one Streamdown wrapper for every markdown surface (assistant text, user text, plan body, question descriptions):
// residue *Streamdown configuration*. `live` selects streaming mode for the block still arriving; a completed block is
// parsed once in static mode, and loses its caret. A surface with a link policy of its own (the question sheet's) draws
// its links itself through `link`; the transcript passes none and keeps TranscriptLink. A surface that draws images of
// its own (the Task Board's attached files, B7's J8) draws every image through `image`; the transcript passes none and
// keeps TranscriptImage. A surface that reads HTML of its own (the Task Board's blocks and tags in a sentence, B7's J8)
// passes `html: 'constructs'`, with which the parser keeps CommonMark's two HTML constructs, and a `decorate` pair that
// decides what each becomes; the transcript passes neither, and its parser is as it was (sanitize.ts, remarkLiteralHtml).
import { useMemo, type ComponentProps, type ComponentType } from 'react';
import { Streamdown, type ExtraProps } from 'streamdown';
import type { Root } from 'hast';
import type { Plugin } from 'unified';
import { MermaidFence } from './MermaidFence';
import { STREAMDOWN_OPTIONS } from './options';
import { remarkLiteralHtml } from './sanitize';
import { code, math } from './plugins';
import { holdBackTable } from './streaming';

// Every `mermaid` fence renders through MermaidFence: code until the mermaid module has loaded and its fence has
// closed, and the first closed fence loads the module.
const PLUGINS = { code, math, renderers: [{ language: 'mermaid', component: MermaidFence }] };

// The transcript's remark stages with CommonMark's HTML constructs left on (J8's `html: 'constructs'`)
const KEEPING_HTML = STREAMDOWN_OPTIONS.remarkPlugins.filter((plugin) => plugin !== remarkLiteralHtml);

export interface MarkdownProps {
  markdown: string;
  live: boolean;
  decorate?: { source: Plugin; decorate: Plugin<[], Root> }; // source recognition, then trusted decoration after the HTML/URL gates
  link?: ComponentType<ComponentProps<'a'> & ExtraProps>; // draws every link in place of TranscriptLink; the transcript passes none
  image?: ComponentType<ComponentProps<'img'> & ExtraProps>; // draws every image in place of TranscriptImage; the transcript passes none
  html?: 'constructs'; // the parser keeps CommonMark's HTML block and inline HTML for the caller's `decorate`; the transcript passes none
}

const wholeDocument = (text: string) => [text];

export function Markdown({ markdown: text, live, decorate, link, image, html }: MarkdownProps) {
  const markdown = useMemo(() => (live ? holdBackTable(text) : text), [text, live]);
  const remarkPlugins = useMemo(() => {
    const own = html === 'constructs' ? KEEPING_HTML : STREAMDOWN_OPTIONS.remarkPlugins;
    return decorate ? [decorate.source, ...own] : own;
  }, [decorate, html]);
  const rehypePlugins = useMemo(() => decorate ? [...STREAMDOWN_OPTIONS.rehypePlugins, decorate.decorate] : STREAMDOWN_OPTIONS.rehypePlugins, [decorate]);
  const components = useMemo(
    () => (link || image ? { ...STREAMDOWN_OPTIONS.components, ...(link && { a: link }), ...(image && { img: image }) } : STREAMDOWN_OPTIONS.components),
    [link, image],
  );
  // Streamdown's own memo compares `plugins` by identity and not the remark or rehype stages: a caller's new stages are
  // handed with a `plugins` of their own, so the pass runs again under the same text and nothing below it is remounted
  const plugins = useMemo(() => (decorate || html ? { ...PLUGINS } : PLUGINS), [decorate, html]);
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
      plugins={plugins}
      dir="auto"
      className={live ? 'transcript-prose transcript-prose-live' : 'transcript-prose'}
    >
      {markdown}
    </Streamdown>
  );
}
