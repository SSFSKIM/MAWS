// sanitize.ts: three gates in pipeline order (residue *Streamdown configuration*). Raw HTML never reaches rehype as
// HTML; URLs are allowlisted twice (harden coarse, urlTransform exact). Streamdown's own `skipHtml` is inert behind
// its default rehype-raw and its `defaultUrlTransform` is the identity, so the posture is built from its exported
// parts. The renderer loads nothing by path (§4.1); C1's CSP stands behind these gates.
import { harden } from 'rehype-harden';
import { defaultRehypePlugins, defaultRemarkPlugins, type UrlTransform } from 'streamdown';
import type { Pluggable, Plugin, Processor } from 'unified';
import type { Node, Parent } from 'unist';
import { visit } from 'unist-util-visit';
import { fileUrlRest } from '@shared/files/file-url';
import { fileLinksTurned } from '../context';

const SCHEME = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;

type MdNode = Node & { url?: string; title?: string | null; alt?: string | null; value?: string };

// UX wave U6b-4b (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4b-links.md, R1): the path a `file:` link with an empty
// host (or `localhost`) names, when the link is an inline one; null for any other link. An autolink (`<file:///a>`) stays text, as the rule
// of a file the transcript names reads it as no link: its node spans the URL and its two brackets exactly (Markdown does
// not decode an autolink), where an inline link's spans at least four more characters (`[`, `](`, `)`; a destination as
// written is never shorter than its decoded form). Told by the node's own offsets, never by an index into the text: the
// parser drops a leading byte order mark before it counts. A node that lacks either offset stays text.
function inlineFileLinkPath(node: MdNode, url: string): string | null {
  const rest = fileUrlRest(url);
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (rest === null || typeof start !== 'number' || typeof end !== 'number' || end - start === url.length + 2) return null;
  return rest;
}

// Raw HTML is shown as written and never deleted (W1, A3; the owner's ruling of 2026-10-01: tags such as an output
// style's `<to-human>` read literally until an extension handles them). CommonMark's HTML constructs are switched off
// in the parser, so a tag is text and what follows it parses as markdown: with them on, a tag alone on a line opened an
// HTML block (rule 7) that swallowed the lines up to the next blank one, and this gate then deleted the whole block.
// Autolinks (`<https://…>`) are a construct of their own and stay.
export const remarkLiteralHtml: Plugin = function (this: Processor) {
  const data = this.data() as { micromarkExtensions?: unknown[] };
  data.micromarkExtensions = [...(data.micromarkExtensions ?? []), { disable: { null: ['htmlFlow', 'htmlText'] } }];
};

const FLOW_PARENTS = new Set(['root', 'blockquote', 'listItem', 'footnoteDefinition']);

export const remarkTranscriptSources: Plugin = () => (tree) =>
  visit(tree, (node: MdNode, index, parent: Parent | undefined) => {
    if (!parent || typeof index !== 'number') return;
    if (node.type === 'html') {
      // Never deleted: an `html` node another plugin made is its literal text, escaped when rendered (in a paragraph
      // where it stood as a block).
      const text = { type: 'text', value: node.value ?? '' } as Node;
      parent.children[index] = FLOW_PARENTS.has(parent.type) ? ({ type: 'paragraph', children: [text] } as Node) : text;
      return;
    }
    if (node.type === 'link') {
      if (!SCHEME.test(node.url!)) node.url = `maws-path:${node.url}`; // a scheme-less href is a path chip, never a navigable link
      else if (fileLinksTurned()) {
        const rest = inlineFileLinkPath(node, node.url!); // U6b-4b: a `file:` link with an empty host is the path chip of its rest
        if (rest !== null) node.url = `maws-path:${rest}`;
      }
    }
    if (node.type === 'image' && !/^data:image\//i.test(node.url!)) {
      // a markdown image that is not inline data becomes a chip naming its source, which Link.tsx opens as the path link of
      // the same source; a `file:` source naming this machine is its rest there, as a link's is (U6b-4b)
      const rest = fileLinksTurned() ? fileUrlRest(node.url!) : null;
      parent.children[index] = { type: 'link', url: `maws-image:${rest ?? node.url}`, title: node.title, children: [{ type: 'text', value: node.alt ?? '' }] } as Node;
    }
  });

// The chip schemes (Link.tsx draws each as a chip that loads nothing): a path, an image's source, and (P3-F wave S, F14:
// the owner's obs 2) an artifact the agent names, `maws-artifact:<artifactId>`, whose chip only calls an open action;
// it is never an element's href, so main's content protocol of the same name is never reached from a transcript.
const CHIP_SCHEMES = ['maws-path', 'maws-image', 'maws-artifact'];

type Schema = { protocols?: Record<string, string[]> } & Record<string, unknown>;
const [sanitize, schema] = defaultRehypePlugins.sanitize as [Plugin, Schema]; // Streamdown's rehype-sanitize and schema, extended for the chip schemes and data images
const protocols = schema.protocols ?? {};
export const transcriptSchema: Schema = {
  ...schema,
  protocols: { ...protocols, href: [...(protocols.href ?? []), ...CHIP_SCHEMES], src: [...(protocols.src ?? []), 'data'] },
};
export const hardenOptions = {
  allowedLinkPrefixes: ['*'],
  allowedProtocols: CHIP_SCHEMES.map((scheme) => `${scheme}:`),
  allowedImagePrefixes: [],
  allowDataImages: true,
  linkBlockPolicy: 'text-only',
  imageBlockPolicy: 'text-only',
} as const;
export const rehypePlugins: Pluggable[] = [
  [sanitize, transcriptSchema],
  [harden, { ...hardenOptions, allowedLinkPrefixes: [...hardenOptions.allowedLinkPrefixes], allowedProtocols: [...hardenOptions.allowedProtocols], allowedImagePrefixes: [] }],
]; // no rehype-raw: the default that makes skipHtml inert
export const remarkPlugins: Pluggable[] = [remarkLiteralHtml, ...Object.values(defaultRemarkPlugins), remarkTranscriptSources];

export const transcriptUrlTransform: UrlTransform = (url, key) => {
  // the exact gate; Streamdown applies it to every URL attribute after rehype
  const scheme = SCHEME.exec(url)?.[1].toLowerCase() ?? null;
  if (key === 'src') return /^data:image\//i.test(url) ? url : null; // images: inline data only
  return scheme !== null && ['https', 'http', 'mailto', ...CHIP_SCHEMES].includes(scheme) ? url : null; // links: https, http, mailto and the chips; javascript:, file:, data:, vbscript: and anything else lose the href
};
