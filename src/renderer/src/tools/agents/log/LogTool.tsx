// A transient tab per file reference, or an independent snapshot of inline output. Local files go through fs.readSpill. On another machine only
// the reference can be read: the path, if reported, is for the person. Pages follow the bytes actually answered
// (log-model.ts), pinned to one version even when paging backwards; a jump to the end takes the version it finds. The host drops every Log tab at restart.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { Icon } from '../../../app/IconButton';
import { Mark } from '../../../ui/Mark';
import { NamedGlyph } from '../../../ui/glyph';
import { Standing, STANDING_COPY } from '../../../ui/standing';
import { instanceOf, panelHost } from '../../../panel/host';
import type { PanelTool, PanelToolContext } from '../../../panel/tool';
import { hunkText } from '../../code/review/review-model';
import { agentWorkClient } from '../client';
import { LOG_COPY } from '../copy';
import { AGENT_TOOL_IDS } from '../tool-ids';
import { atEnd, earlierRead, formatBytes, INLINE_STEP, inlinePage, LOG_PAGE_BYTES, nextRead, NO_PAGES, onCharacter, refreshRead, withPage, type LogPages, type PageRead } from './log-model';
import { machineFor } from '../../../ipc/machine';
import type { MachineRef } from '@shared/machine/ref';
import type { ResultRef } from '@shared/ipc/schema/history';
import { ipc } from '../../../ipc/client';
import { readResult, ResultError } from '../../../transcript/source/result';
import type { Cell } from '../../../transcript/model/rows';

// A remote job may have a reference before it has a path.
export interface LogParams {
  path: string | null;
  title: string;
  ref?: ResultRef;
  machine?: MachineRef;
  inline?: string;
}

// The snapshot the body renders. `restored`: a tab from before a restart (the host's
// `PanelToolInit.restored`; an open that gave no params is not one, E11 W-D).
export interface LogState extends LogPages {
  appSessionId: AppSessionId | null;
  path: string | null;
  title: string;
  restored: boolean;
  loading: boolean;
  error: string | null;
  retry: PageRead | 'end' | null;
  ends: number; // how often the end was gone to: each time it is what is shown
  byRef: boolean;
  inline: boolean;
  scrollTop: number;
}

const FOOT = 1e9; // a scroll place below any: also of a tab that wasn't drawn when the end came
const openTabs = new Map<string, string>();
const keyOf = (session: AppSessionId | null, machine: MachineRef, path: string | null, ref?: ResultRef) =>
  session === null || (!ref && path === null) ? null : JSON.stringify([session, machine, ref ?? path]);

export const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1) || path;
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export class LogHandle {
  private state: LogState;
  private readonly listeners = new Set<() => void>();
  private readonly key: string | null;
  private disposed = false;
  private readonly machine: MachineRef;
  private readonly ref: ResultRef | undefined;
  private readonly inline: string | undefined;
  private version?: string;

  constructor(
    appSessionId: AppSessionId | null,
    private readonly instanceId: string,
    params: LogParams | undefined,
    restored = false,
  ) {
    const path = params?.path ?? null;
    this.machine = params?.machine ?? machineFor(appSessionId);
    this.ref = params?.ref;
    this.inline = params?.inline;
    this.state = { ...NO_PAGES, appSessionId, path, title: params?.title ?? LOG_COPY.title, restored, loading: false, error: null, retry: null, ends: 0, byRef: !!this.ref, inline: this.inline !== undefined, scrollTop: 0 };
    this.key = restored ? null : keyOf(appSessionId, this.machine, path, this.ref);
    if (this.key !== null) openTabs.set(this.key, instanceId);
    if (!restored && (path !== null || this.ref || this.inline !== undefined)) void this.read(nextRead(this.state));
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  snapshot = () => this.state;

  private update(patch: Partial<LogState>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  // One read at a time; a refusal is shown with the path and never retried on its own.
  private async read(target: PageRead | 'end' | null): Promise<void> {
    if (target === null || this.state.loading || this.disposed) return;
    const end = target === 'end';
    const shown = (answer: Parameters<typeof withPage>[2]) => (end ? { ...withPage(NO_PAGES, 0, answer), ends: this.state.ends + 1, scrollTop: FOOT } : withPage(this.state, target.index, answer));
    if (this.inline !== undefined) {
      this.update(shown(end ? inlinePage(this.inline, Math.max(0, this.inline.length - INLINE_STEP)) : inlinePage(this.inline, target.offset, target.length)));
      return;
    }
    this.update({ loading: true });
    try {
      const answer = end ? await this.last() : await this.page(target);
      if (this.disposed) return;
      if ('version' in answer && typeof answer.version === 'string') this.version = answer.version;
      this.update({ ...shown(end || target.index < 0 ? onCharacter(answer) : answer), loading: false, error: null, retry: null });
    } catch (error) {
      if (this.disposed) return;
      const retry = error instanceof ResultError ? error.retry : this.machine === ipc.localMachine;
      this.update({ loading: false, error: messageOf(error), retry: retry ? target : null });
    }
  }

  private page({ offset, length = LOG_PAGE_BYTES }: Omit<PageRead, 'index'>) {
    const { path } = this.state;
    if (this.ref) return readResult(ipc, this.machine, { ...this.ref, offset, length, ...(this.version && { version: this.version }) });
    if (!path || this.machine !== ipc.localMachine) throw new ResultError('This result isn’t available.');
    return agentWorkClient().readSpill(this.machine, { path, offset, length });
  }

  /** The file's last piece, and nothing before it. */
  private async last() {
    if (this.ref) return readResult(ipc, this.machine, { ...this.ref, offset: 0, length: LOG_PAGE_BYTES, tail: true });
    // with room for what is written meanwhile, so that it is the end that is read
    const from = (bytes: number) => ({ offset: Math.max(0, bytes - LOG_PAGE_BYTES), length: LOG_PAGE_BYTES * 2 });
    const answer = await this.page(from(this.state.bytes ?? 0));
    return answer.truncated || answer.offset > answer.bytes ? this.page(from(answer.bytes)) : answer;
  }

  retry = () => this.read(this.state.retry);

  // “Open it again” must start a new version, not just reselect the failed tab.
  reopen() {
    if (!this.ref || this.state.loading || this.state.error === null || this.state.retry) return;
    this.version = undefined;
    this.update({ ...NO_PAGES, error: null, scrollTop: 0 });
    void this.loadMore();
  }

  loadMore = () => this.read(nextRead(this.state));
  showEarlier = () => this.read(earlierRead(this.state, this.inline === undefined ? LOG_PAGE_BYTES : INLINE_STEP));
  goToEnd = () => this.read('end');
  refresh = () => this.read(refreshRead(this.state));

  setScrollTop = (scrollTop: number) => {
    this.state = { ...this.state, scrollTop }; // kept for the next mount; nothing renders from it meanwhile
  };

  dispose = () => {
    this.disposed = true;
    if (this.key !== null && openTabs.get(this.key) === this.instanceId) openTabs.delete(this.key);
  };
}

// A snapshot of the result that was opened. No path, no later lookup by tool id (a replay or
// another conversation may have reused it), and independent of whether the source still has the row.
export function openInlineLog(appSessionId: AppSessionId | null, { detail, label }: Cell): void {
  let inline: string;
  switch (detail.kind) {
    case 'shell': inline = [detail.stdout, detail.stderr].filter(Boolean).join('\n'); break;
    case 'edit': inline = detail.hunks.map(hunkText).join('\n'); break;
    case 'read': inline = detail.preview ?? ''; break;
    case 'web':
    case 'search': inline = detail.output; break;
    case 'generic':
    case 'mcp':
      inline = typeof detail.result === 'string' ? detail.result : detail.result.map(block =>
        block.type === 'text' && typeof block.text === 'string' ? block.text : JSON.stringify(block, null, 2)
      ).join('\n');
      break;
    default: return;
  }
  panelHost.addTool<LogParams>(AGENT_TOOL_IDS.log, { appSessionId, params: { title: label, path: null, inline } });
}

export function openLog(appSessionId: AppSessionId | null, path: string | null, title: string, ref?: ResultRef, machine = machineFor(appSessionId)): string {
  const key = keyOf(appSessionId, machine, path, ref);
  const open = key === null ? undefined : openTabs.get(key);
  const tab = open === undefined ? undefined : instanceOf(open);
  if (open !== undefined && tab) {
    (tab.state as LogHandle).reopen();
    panelHost.selectTab(open);
    return open;
  }
  return panelHost.addTool<LogParams>(AGENT_TOOL_IDS.log, { appSessionId, params: { path, title, machine, ...(ref && { ref }) } });
}

const ACTION = 'shrink-0 rounded-sm border border-border px-2 py-0.5 text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2 disabled:text-fg-faint disabled:hover:bg-transparent';

function LogBody({ state, ctx }: { state: LogHandle; ctx: PanelToolContext }) {
  const s = useSyncExternalStore(state.subscribe, state.snapshot);
  const { setTitle } = ctx;
  const suffix = s.restored ? null : s.path !== null ? basename(s.path) : s.title;
  useEffect(() => setTitle(suffix), [setTitle, suffix]);

  if (s.restored) return <Standing state={{ kind: 'nothing', title: LOG_COPY.notRestored }} />;
  if (s.path === null && !s.byRef && !s.inline) return <Standing state={{ kind: 'nothing', title: LOG_COPY.noFile }} />;
  const refused = s.error !== null && s.window === null;
  return (
    <div data-log className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 flex-col gap-1 border-b border-border px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <h2 className="min-w-0 flex-1 truncate text-ui font-semibold">{s.title}</h2>
          {s.bytes !== null && (
            <span data-part="size" className="shrink-0 text-ui-sm text-fg-muted tabular-nums">
              {formatBytes(s.bytes)}
            </span>
          )}
          {/* the word cut (T241): Refresh is the circular arrow, its word its name and tooltip; a press while a read is out
              does nothing (a named glyph is never `disabled`, which would take it out of the keyboard) */}
          {/* the foot, where the same stands in words, is a page of the file away */}
          {s.window !== null && !atEnd(s) && (!s.byRef || s.error === null) && (
            <NamedGlyph label={LOG_COPY.toEnd} aria-busy={s.loading || undefined} onClick={() => !s.loading && void state.goToEnd()}>
              <Icon className="size-3.5">
                <path d="M8 2.5v11M3.5 9 8 13.5 12.5 9" />
              </Icon>
            </NamedGlyph>
          )}
          {!s.inline && !refused && (!s.byRef || s.error === null) && (
            <NamedGlyph label={LOG_COPY.refresh} aria-busy={s.loading || undefined} onClick={() => !s.loading && void state.refresh()}>
              <Icon className="size-3.5">
                <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3h-3" />
              </Icon>
            </NamedGlyph>
          )}
        </div>
        {s.path !== null && <PathLine path={s.path} />}
      </header>
      {s.window !== null ? (
        <Pages state={state} snapshot={s} />
      ) : (
        <Standing state={refused && !s.loading ? { kind: 'failed', title: LOG_COPY.failed, reason: s.error, retry: s.retry && (() => void state.retry()) } : { kind: 'reading', what: LOG_COPY.reading }} className="flex-1" />
      )}
    </div>
  );
}

// The copy button's tooltip says what the last copy did, then returns to `Copy path` after a moment. A clipboard that
// refuses (or is absent) says so rather than failing silently.
const COPY_FEEDBACK_MS = 1500;
function PathLine({ path }: { path: string }) {
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (copied === 'idle') return;
    const timer = setTimeout(() => setCopied('idle'), COPY_FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = () => {
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(path))
      .then(
        () => setCopied('copied'),
        () => setCopied('failed'),
      );
  };
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <code data-part="path" title={path} className="min-w-0 flex-1 truncate font-mono text-ui-sm text-fg-muted">
        {path}
      </code>
      {/* board ticket 815: its word, then how the copy went, a tip the keyboard reaches */}
      <NamedGlyph label={LOG_COPY.copyPath} tip={copied === 'copied' ? LOG_COPY.copied : copied === 'failed' ? LOG_COPY.copyFailed : LOG_COPY.copyPath} onClick={copy} className="shrink-0 rounded-sm p-0.5 text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2">
        <Icon className="size-3.5">
          <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
          <path d="M10.5 5.5V3.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2" />
        </Icon>
      </NamedGlyph>
    </div>
  );
}

// The window's pages as one inline `<pre>` each, so a line cut by a page boundary reads as one line.
function Pages({ state, snapshot: s }: { state: LogHandle; snapshot: LogState }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [restoreTo] = useState(s.scrollTop);
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = restoreTo;
  }, [restoreTo]);
  const mountedAt = useRef(s.ends);
  useLayoutEffect(() => {
    if (mountedAt.current !== s.ends && scroller.current) scroller.current.scrollTop = FOOT;
    mountedAt.current = s.ends;
  }, [s.ends]);
  // what was read stays where it is as the page before it comes: the reader goes up from there
  const held = useRef<{ page: Element; top: number } | null>(null);
  useLayoutEffect(() => {
    if (s.loading || held.current === null) return;
    const { page, top } = held.current;
    held.current = null;
    if (page.isConnected && scroller.current) scroller.current.scrollTop += page.getBoundingClientRect().top - top;
  }, [s]);
  const scrolled = (scrollTop: number) => {
    state.setScrollTop(scrollTop);
    if (held.current) held.current.top = held.current.page.getBoundingClientRect().top;
  };
  const showEarlier = () => {
    const page = scroller.current?.querySelector('[data-log-page]');
    if (page) held.current = { page, top: page.getBoundingClientRect().top };
    void state.showEarlier();
  };
  const shown = s.window === null ? [] : Array.from({ length: s.window.to - s.window.from + 1 }, (_, i) => s.pages.get(s.window!.from + i)).filter((p) => p !== undefined);
  const end = atEnd(s);
  const blocked = s.byRef && s.error !== null;
  return (
    <div ref={scroller} onScroll={(e) => scrolled(e.currentTarget.scrollTop)} className="flex min-h-0 flex-1 flex-col overflow-auto">
      {!blocked && earlierRead(s) !== null && (
        <button type="button" disabled={s.loading} onClick={showEarlier} className={`${ACTION} m-2 self-start`}>
          {LOG_COPY.showEarlier}
        </button>
      )}
      <div className="px-3.5 py-2 font-mono text-ui-sm">
        {shown.map((page) => (
          <pre key={page.offset} data-log-page data-offset={page.offset} className="m-0 inline font-mono text-ui-sm break-words whitespace-pre-wrap text-fg">
            {page.text}
          </pre>
        ))}
      </div>
      {s.error !== null && <p role="alert" className="px-3.5 text-ui-sm text-danger">{s.byRef ? s.error : LOG_COPY.refused(s.error)}</p>}
      {blocked && s.retry && <button type="button" disabled={s.loading} className={`${ACTION} m-2 self-start`} onClick={() => void state.retry()}>{STANDING_COPY.retry}</button>}
      {!blocked && s.window !== null && (
        <div className="flex items-center gap-2 px-3.5 pb-3">
          <button type="button" disabled={end || s.loading} onClick={() => void state.loadMore()} className={ACTION}>
            {LOG_COPY.loadMore}
          </button>
          {!end && (
            <button type="button" disabled={s.loading} onClick={() => void state.goToEnd()} className={ACTION}>
              {LOG_COPY.toEnd}
            </button>
          )}
          {end && !s.inline && <span className="text-ui-sm text-fg-muted">{LOG_COPY.endOfFile}</span>}
        </div>
      )}
    </div>
  );
}

export function LogIcon({ className }: { className?: string }) {
  return (
    <Mark className={className}>
      <rect x="3.25" y="2" width="13.5" height="16" rx="2.5" />
      <path d="M6.8 6.3h6.4M6.8 10h6.4m-6.4 3.7h3.65" />
    </Mark>
  );
}

export const logTool: PanelTool<LogHandle, LogParams> = {
  id: AGENT_TOOL_IDS.log,
  title: LOG_COPY.title,
  icon: LogIcon,
  pinnable: false,
  multiInstance: true,
  menu: false,
  createState: (init) => new LogHandle(init.appSessionId, init.instanceId, init.params, init.restored === true),
  beforeClose: () => Promise.resolve(true),
  dispose: (state) => state.dispose(),
  render: LogBody,
};
