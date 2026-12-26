// The one Streamdown wrapper for every markdown surface (assistant text, user text, plan body, question descriptions):
// residue *Streamdown configuration*. `live` selects streaming mode for the block still arriving; a completed block is
// parsed once in static mode, and loses its caret. A surface with a link policy of its own (the question sheet's) draws
// its links itself through `link`; the transcript passes none and keeps TranscriptLink. A surface that draws images of
// its own (the Task Board's attached files, B7's J8) draws every image through `image`; the transcript passes none and
// keeps TranscriptImage. A surface that draws what it did not write (the Task Board's linked copies, B9) passes `fences:
// 'code'`, and every fence is its code, a `mermaid` one never a diagram. A surface that reads HTML of its own (the Task Board's blocks and tags in a sentence, B7's J8)
// passes `html: 'constructs'`, with which the parser keeps CommonMark's two HTML constructs, and a `decorate` pair that
// decides what each becomes; the transcript passes neither, and its parser is as it was (sanitize.ts, remarkLiteralHtml).
// perf-under-load M18 (board 951, ./parse-cache.ts): a caller that knows its text is finished passes `cache`, and that
// text's parse is kept across mounts. `live={false}` alone is not enough: some callers draw a streaming row's latest text
// in static mode (an attached renderer's Markdown node), and every prefix of it would land in the cache. A parse with the
// HTML constructs kept is never cached: `cache` applies only where `html` is absent, so no text's parse in one mode is
// served for, or stored from, the other.
// The hosted store's H7 (S19; docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md): a surface whose host says
// no diagram is drawn passes `diagrams={false}`, and every `mermaid` fence is then its code (MermaidFence), the diagram's
// module never requested; the transcript passes none and draws diagrams as before.
import { useMemo, type ComponentProps, type ComponentType } from 'react';
import { Streamdown, type ExtraProps } from 'streamdown';
import type { Root } from 'hast';
import type { Plugin } from 'unified';
import { useTranscriptContext } from '../context';
import { DiagramsContext, MermaidFence } from './MermaidFence';
import { STREAMDOWN_OPTIONS } from './options';
import { remarkLiteralHtml } from './sanitize';
import { code, math } from './plugins';
import { remarkParseCache } from './parse-cache';
import { holdBackTable } from './streaming';
import { MESSAGE_PICTURES, MessagePictures, rehypeMessagePictures } from './pictures';
import { rehypeTaskMentions, TASK_MENTION, TaskMention, useTaskMentions } from './task-mentions';

// Every `mermaid` fence renders through MermaidFence: code until the mermaid module has loaded and its fence has
// closed, and the first closed fence loads the module.
const RENDERERS = [{ language: 'mermaid', component: MermaidFence }];
const PLUGINS = { code, math, renderers: RENDERERS };
// Find's off-screen drawing (the context's `offscreen`) has no highlighter: Streamdown then draws each block's plain
// lines, as it does before highlighting arrives, with the same text
const OFFSCREEN_PLUGINS = { math, renderers: RENDERERS };
// A surface that draws every fence as code (`fences: 'code'`, the Task Board's linked copies, B9's K66): no renderer, so
// a `mermaid` fence is its source, highlighted as any, and nothing of it becomes a diagram's markup
const CODE_PLUGINS = { code, math };
const OFFSCREEN_CODE_PLUGINS = { math };

// The transcript's remark stages with CommonMark's HTML constructs left on (J8's `html: 'constructs'`)
const KEEPING_HTML = STREAMDOWN_OPTIONS.remarkPlugins.filter((plugin) => plugin !== remarkLiteralHtml);

export interface MarkdownProps {
  markdown: string;
  live: boolean;
  decorate?: { source: Plugin; decorate: Plugin<[], Root> }; // source recognition, then trusted decoration after the HTML/URL gates
  link?: ComponentType<ComponentProps<'a'> & ExtraProps>; // draws every link in place of TranscriptLink; the transcript passes none
  image?: ComponentType<ComponentProps<'img'> & ExtraProps>; // draws every image in place of TranscriptImage; the transcript passes none
  html?: 'constructs'; // the parser keeps CommonMark's HTML block and inline HTML for the caller's `decorate`; the transcript passes none
  cache?: boolean; // the text is finished and will not change: keep its parse (ignored while live, and where `html` is passed)
  diagrams?: boolean; // false: a closed `mermaid` fence is drawn as code and mermaid is never loaded for it (S19); default on
  pictures?: boolean; // the text is a message to the person: the local pictures each block links are drawn under it (./pictures.tsx)
  fences?: 'code'; // every fence drawn as code, a `mermaid` one among them, never as a diagram; the transcript passes none
}

const wholeDocument = (text: string) => [text];

// The parse cache wraps the parser and adds no transform, so where it stands changes no plugin's order; it stands after a
// decoration's source recognition, which extends that same parser. Only a finished text's list holds it; the lists are
// different processors in Streamdown's processor cache, which is keyed by the plugins' names.
const STATIC_REMARK = [remarkParseCache, ...STREAMDOWN_OPTIONS.remarkPlugins];

// Under `TaskMentions` (the assistant's words), the last stage finds the task numbers and one component draws them
const MENTIONING_REHYPE = [...STREAMDOWN_OPTIONS.rehypePlugins, rehypeTaskMentions];
const COMPONENTS = { ...STREAMDOWN_OPTIONS.components, [MESSAGE_PICTURES]: MessagePictures };
const MENTIONING_COMPONENTS = { ...COMPONENTS, [TASK_MENTION]: TaskMention };
const PICTURING_REHYPE = [...STREAMDOWN_OPTIONS.rehypePlugins, rehypeMessagePictures];
const PICTURING_MENTIONING_REHYPE = [...PICTURING_REHYPE, rehypeTaskMentions];

export function Markdown({ markdown: text, live, decorate, link, image, html, cache = false, diagrams = true, fences, pictures = false }: MarkdownProps) {
  const { offscreen } = useTranscriptContext();
  const mentions = useTaskMentions();
  const markdown = useMemo(() => (live ? holdBackTable(text) : text), [text, live]);
  // find's off-screen drawing keeps the words it reads itself: it leaves the shared cache alone; and a parse that keeps the
  // HTML constructs is never cached
  const kept = cache && !live && !offscreen && html === undefined;
  const remarkPlugins = useMemo(() => {
    const base = html === 'constructs' ? KEEPING_HTML : kept ? STATIC_REMARK : STREAMDOWN_OPTIONS.remarkPlugins;
    return decorate ? [decorate.source, ...base] : base;
  }, [decorate, html, kept]);
  const rehypePlugins = useMemo(() => {
    if (!decorate) return pictures ? (mentions ? PICTURING_MENTIONING_REHYPE : PICTURING_REHYPE) : mentions ? MENTIONING_REHYPE : STREAMDOWN_OPTIONS.rehypePlugins;
    return [...STREAMDOWN_OPTIONS.rehypePlugins, decorate.decorate, ...(pictures ? [rehypeMessagePictures] : []), ...(mentions ? [rehypeTaskMentions] : [])];
  }, [decorate, mentions, pictures]);
  const components = useMemo(() => {
    const base = mentions ? MENTIONING_COMPONENTS : COMPONENTS;
    return link || image ? { ...base, ...(link && { a: link }), ...(image && { img: image }) } : base;
  }, [link, image, mentions]);
  // Streamdown's own memo compares `plugins` by identity and not the remark or rehype stages: a caller that reads HTML of
  // its own hands each new `decorate` pair with a `plugins` of its own, so the pass runs again under the same text and
  // nothing below it is remounted. The transcript (no `html`) keeps the shared objects, as it always has.
  const shown = fences === 'code' ? (offscreen ? OFFSCREEN_CODE_PLUGINS : CODE_PLUGINS) : offscreen ? OFFSCREEN_PLUGINS : PLUGINS;
  const plugins = useMemo(() => (html === 'constructs' && decorate ? { ...shown } : shown), [shown, html, decorate]);
  return (
    <DiagramsContext.Provider value={diagrams}>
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
    </DiagramsContext.Provider>
  );
}
