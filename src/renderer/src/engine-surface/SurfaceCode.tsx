// A mod's `Code` where the transcript's fence cannot say what it asks (U1 of the mod client repair): numbered from
// `startLine`, as a diff, or cut at the edge. The transcript's highlighter colours it, loaded at the first such drawing.
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { SurfaceNode } from './tree';
import { parseDiff, type DiffLine } from './diff';

type CodeProps = Extract<SurfaceNode, { type: 'Code' }>['props'];
interface Token {
  content: string;
  htmlStyle?: Record<string, string>;
}

const LINES_MAX = 3000; // drawn; the rest is counted, and the copy has all
const COLOURED_MAX = 100_000; // characters

export const CODE_COPY = {
  copy: 'Copy code',
  copied: 'Copied',
  more: (count: number) => `… ${count.toLocaleString('en-US')} more lines`,
};

/** What a `Code` asks beyond a fence; null for one the transcript's own markdown draws. */
export function codeLines({ source, startLine, format, wrap }: CodeProps): DiffLine[] | null {
  const diff = format === 'diff' ? parseDiff(source) : null;
  if (diff) return diff;
  if ((startLine === undefined || format === 'diff') && wrap !== 'truncate-end') return null;
  const first = format === 'diff' ? undefined : startLine;
  return source.replace(/\n$/, '').split('\n').map((text, index) => ({ kind: 'same', number: first === undefined ? null : first + index, text }));
}

// Outside the component, which the compiler refuses with an import in it.
const highlighterOf = () => import('../transcript/view/markdown/plugins').then(({ code }) => code);

// The tokens of each line of `code`; null until they are there, or where they never will be.
function useTokens(code: string, language: string): Token[][] | null {
  const [answer, setAnswer] = useState<{ code: string; language: string; tokens: Token[][] } | null>(null);
  useEffect(() => {
    if (language === '' || code === '' || code.length > COLOURED_MAX) return;
    let stands = true;
    const take = (result: { tokens: unknown[][] } | null) => {
      if (stands && result) setAnswer({ code, language, tokens: result.tokens as Token[][] });
    };
    highlighterOf()
      .then((highlighter) => take(highlighter.highlight({ code, language: language as never, themes: highlighter.getThemes() }, take)))
      .catch((error: unknown) => console.warn('[engine-surface] code drawn without colours:', error));
    return () => {
      stands = false;
    };
  }, [code, language]);
  return answer?.code === code && answer.language === language ? answer.tokens : null;
}

const GROUND: Record<DiffLine['kind'], string> = { same: '', gap: 'text-fg-faint', add: 'bg-diff-add-bg shadow-[inset_3px_0_var(--success)]', del: 'bg-diff-del-bg shadow-[inset_3px_0_var(--danger)]' };
const MARK: Partial<Record<DiffLine['kind'], string>> = { add: 'bg-[color-mix(in_srgb,var(--success)_28%,transparent)]', del: 'bg-[color-mix(in_srgb,var(--danger)_26%,transparent)]' };
const SIGN: Partial<Record<DiffLine['kind'], string>> = { add: '+', del: '−' };

export function SurfaceCode({ node, lines }: { node: CodeProps; lines: readonly DiffLine[] }) {
  const { source, language, path, format, wrap } = node;
  const diff = format === 'diff' && lines.some((line) => line.number !== null);
  const lang = language ?? path?.split('.').pop() ?? '';
  // a diff's two texts are coloured each as a whole, so that a string or a comment over several lines is one
  const [before, after] = useMemo(() => [lines.filter((line) => line.kind === 'del' || line.kind === 'same'), lines.filter((line) => line.kind !== 'del' && line.kind !== 'gap')].map((side) => side.map((line) => line.text).join('\n')) as [string, string], [lines]);
  const removed = useTokens(diff ? before : '', lang);
  const kept = useTokens(after, lang);
  const digits = lines.reduce((most, line) => Math.max(most, String(line.number ?? '').length), 0);
  const shown = lines.slice(0, LINES_MAX);
  const rows = coloured(shown, removed, kept);
  return (
    <div data-surface="code" dir="ltr" className="group/code relative min-w-0 max-w-full overflow-hidden rounded-md border border-border bg-bg-raised py-2 font-mono text-code leading-[1.55] text-fg">
      <CopyCode source={source} />
      <pre className="m-0 min-w-0">
        <code>
          {rows.map(({ line, tokens }, index) => (
            <span key={index} data-line={line.kind} className={`flex min-w-0 px-3 ${GROUND[line.kind]}`}>
              {digits > 0 && <span aria-hidden="true" className="mr-3 shrink-0 text-right text-fg-faint select-none" style={{ width: `${digits}ch` }}>{line.kind === 'gap' ? '⋯' : line.number}</span>}
              {diff && <span className="mr-2 w-[1ch] shrink-0 select-none">{SIGN[line.kind]}</span>}
              <span className={`min-w-0 flex-1 ${wrap === 'truncate-end' ? 'truncate' : 'whitespace-pre-wrap [overflow-wrap:anywhere]'}`}>
                {pieces(tokens, line.changed).map((piece, at) => (
                  <span key={at} style={piece.style} className={`text-[var(--sdm-c,inherit)] dark:text-[var(--shiki-dark,var(--sdm-c,inherit))]${piece.changed ? ` rounded-[2px] ${MARK[line.kind] ?? ''}` : ''}`}>{piece.text}</span>
                ))}
                {line.text === '' ? '\u200b' : null}
              </span>
            </span>
          ))}
        </code>
      </pre>
      {lines.length > shown.length && <p className="m-0 px-3 pt-1 font-ui text-ui-sm text-fg-muted">{CODE_COPY.more(lines.length - shown.length)}</p>}
    </div>
  );
}

// Each line with its tokens, from the old text's or the new one's.
function coloured(lines: readonly DiffLine[], removed: Token[][] | null, kept: Token[][] | null): { line: DiffLine; tokens: readonly Token[] }[] {
  const at = { old: 0, new: 0 };
  return lines.map((line) => {
    const tokens = line.kind === 'gap' ? null : line.kind === 'del' ? removed?.[at.old] : kept?.[at.new];
    if (line.kind === 'del' || line.kind === 'same') at.old += 1;
    if (line.kind === 'add' || line.kind === 'same') at.new += 1;
    return { line, tokens: tokens ?? [{ content: line.text }] };
  });
}

// A line's tokens, cut where the changed words begin and end.
function pieces(tokens: readonly Token[], changed: DiffLine['changed']): { text: string; style?: CSSProperties; changed: boolean }[] {
  let at = 0;
  return tokens.flatMap(({ content, htmlStyle }) => {
    const { color, ...rest } = htmlStyle ?? {};
    const style = { ...rest, ...(color !== undefined && { '--sdm-c': color }) } as CSSProperties;
    const start = at;
    at += content.length;
    const cuts = changed ? [changed.from, changed.to].map((cut) => Math.min(content.length, Math.max(0, cut - start))) : [0, 0];
    return [[0, cuts[0]!, false], [cuts[0]!, cuts[1]!, true], [cuts[1]!, content.length, false]].flatMap(([from, to, isChanged]) => ((to as number) > (from as number) ? [{ text: content.slice(from as number, to as number), style, changed: isChanged as boolean }] : []));
  });
}

function CopyCode({ source }: { source: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = () => void navigator.clipboard.writeText(source).then(() => setCopied(true), (error: unknown) => console.warn('[engine-surface] code not copied:', error));
  return (
    <button type="button" onClick={copy} className="absolute top-1.5 right-1.5 rounded-sm border border-border bg-bg-raised px-1.5 font-ui text-ui-sm text-fg-muted opacity-0 outline-focus group-hover/code:opacity-100 hover:text-fg focus-visible:opacity-100 focus-visible:outline-2">
      <span aria-live="polite">{copied ? CODE_COPY.copied : CODE_COPY.copy}</span>
    </button>
  );
}
