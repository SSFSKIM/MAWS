// The design's e2e seam (docs/doperpowers/plans/2026-10-16-p3-e1-design-workbench.md, M3): `window.__maws_design`,
// installed only in a window main loaded for the e2e harness (`e2e=1`, as the presentations' seam). It seeds a design
// from files in the product build: a replica of an existing design opened through the window's real ArtifactHost, the
// files published onto it by the kind's own publish (`publishCanvas`, forced, every board the files leave out removed),
// acknowledged by the host before it answers; the design is created by the human's `artifacts.create`, which writes
// the kind's first board (the agent's `artifact_create` with files is the live run's). It also writes through the
// model's writers on a replica of its own (what an agent's or another replica's edit looks like to the workbench),
// reads the design back, and reports each open tab's view (its zoom, pan, active board, selection, selected frame) and
// its open-to-drawn timings. M4: it adds a thread as the owner (a comment the e2e cannot send through a session) and
// reads the threads as C's model derives them. M6: a probe on a tab's own public parts (no provider patched, no timing
// API shared): `layoutProbe` arms a fresh `onLayout` listener on every canvas the tab's live world draws, so a re-layout
// of every board is counted from new observations, never from a resolved `whenLaidOut`.
import type { ArtifactHost, DocumentHandle } from '@artifacts/host';
import { boardIdOf, CANVAS_PATH, type BoardFrame } from '@artifacts/design/canvas';
import { boardFrame, boardOrder, designFiles } from '@artifacts/design/model';
import { publishCanvas } from '@artifacts/design/publish';
import { setBoardFrame } from '@artifacts/design/writers';
import type { Viewport } from '@artifacts/design/editor/viewport';
import type { SlideIR } from '@artifacts/slides/ir';
import { readFlat, setStyle, setText, slideFile } from '@artifacts/slides/model';
import { addThread, threadStates } from '@artifacts/slides/threads';
import { loadSlide } from '@artifacts/slides/parse';
import type { DeckTimings } from '@artifacts/slides/editor/session';
import * as Y from '@artifacts/yjs/slides';
import { openDesignTabs, type DesignTabState } from './tab-state';

export type DesignSeamEdit =
  | { op: 'setStyle'; boardId: string; elementId: string; props: Record<string, string | null> }
  // text put before an element's first line (a remote edit landing in a text box being edited)
  | { op: 'prependText'; boardId: string; elementId: string; text: string }
  | { op: 'setFrame'; boardId: string; frame: Partial<BoardFrame> }
  // M4: a thread on a board (`elementId` '') or an element, opened by the owner with its first message
  | { op: 'addThread'; threadId: string; boardId: string; elementId: string; body: string };

/** M4: a thread as C's model derives it, plain. */
export interface DesignSeamThread {
  id: string;
  slideId: string;
  elementId: string;
  quote: string;
  status: string;
  live: boolean;
  orphan: boolean;
  messages: { body: string; by: string }[];
}

export interface LayoutProbeResult {
  armedAt: number;
  /** DL39: when the requested token first stood in the world's scope style (performance.now()); null until it does, or without one asked. */
  scopeAt: number | null;
  /** Each board's layout passes since arming (performance.now()), by board. */
  layouts: Record<string, number[]>;
}
/**
 * DL39: what the layout probe adds for a trace's reader: with `mark`, a `performance.mark` at each canvas's layout
 * (`<mark>:layout:<board>:<n>`) and, with `scope`, one when the token's value first stands in the world's scope style
 * (`<mark>:scope`): the last declaration of `token` in the `<style>` of the scope the world's boards draw in, read as
 * text, so no style or layout is forced while the pass is pending.
 */
export interface LayoutProbeOptions {
  mark?: string;
  scope?: { token: string; value: string };
}

export interface DesignTabView {
  surface: string;
  viewport: Viewport | null;
  /** The room the view last fitted into (the world's size as measured). */
  room: { w: number; h: number } | null;
  frame: string | null;
  currentBoard: string | null;
  selection: readonly string[];
  timings: DeckTimings;
}

export interface DesignSeam {
  /** Publishes `files` onto the design (forced), removing its other boards; answers once the host has them. */
  seed(artifactId: string, files: Record<string, string>): Promise<{ changed: string[]; held: string[] }>;
  edit(artifactId: string, edit: DesignSeamEdit): Promise<void>;
  files(artifactId: string): Promise<Record<string, string>>;
  /** The boards in order with their frames and titles, as the model holds them. */
  boards(artifactId: string): Promise<{ id: string; frame: BoardFrame | null; title: string | null }[]>;
  /** A board as the loader reads its file now (throws when the file is held). */
  board(artifactId: string, boardId: string): Promise<SlideIR>;
  /** The open tabs showing the design, with their views. */
  tabs(artifactId: string): DesignTabView[];
  /** M4: every thread with its derived state. */
  threads(artifactId: string): Promise<DesignSeamThread[]>;
  /** M6: fresh layout observations on every canvas of the tab on `surface`. */
  layoutProbe: {
    arm(artifactId: string, surface: string, options?: LayoutProbeOptions): string;
    result(probe: string): LayoutProbeResult;
    disarm(probe: string): void;
  };
}

declare global {
  interface Window {
    __maws_design?: DesignSeam;
  }
}

/** Resolves once the host holds every edit the replica made. */
function acknowledged(handle: DocumentHandle): Promise<void> {
  return new Promise((resolve) => {
    if (handle.state().unsaved === 0) return resolve();
    const off = handle.subscribe((state) => {
      if (state.unsaved > 0) return;
      off();
      resolve();
    });
  });
}

function tabOn(artifactId: string, surface: string): DesignTabState {
  const tab = openDesignTabs().find((t) => t.artifactId === artifactId && t.surface === surface);
  if (!tab) throw new Error(`no ${surface} tab shows ${artifactId}`);
  return tab;
}

/** M6: fresh `onLayout` observations on every canvas the tab's live world draws. */
/** DL39: the value a stylesheet's last declaration of the custom property `token` gives it (an override block comes last), else null. */
function lastDeclaration(css: string, token: string): string | null {
  const escaped = token.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
  const found = [...css.matchAll(new RegExp(`(?:^|[;{\\s])${escaped}\\s*:\\s*([^;}]+)`, 'g'))].at(-1);
  return found ? found[1]!.trim() : null;
}

function armLayoutProbe(win: Window, artifactId: string, surface: string, options: LayoutProbeOptions = {}): { result(): LayoutProbeResult; disarm(): void } {
  const tab = tabOn(artifactId, surface);
  if (tab.canvases.size === 0) throw new Error(`the ${surface} tab of ${artifactId} draws no canvas`);
  const { mark, scope } = options;
  const armedAt = win.performance.now();
  const layouts: Record<string, number[]> = {};
  const offs = [...tab.canvases].map(([boardId, canvas]) => {
    layouts[boardId] = [];
    return canvas.onLayout(() => {
      layouts[boardId]!.push(win.performance.now());
      if (mark) win.performance.mark(`${mark}:layout:${boardId}:${layouts[boardId]!.length}`);
    });
  });
  let scopeAt: number | null = null;
  let observer: MutationObserver | null = null;
  if (scope) {
    const root = win.document.querySelector<HTMLElement>(`[data-design-artifact="${artifactId}"][data-design-surface="${surface}"]`);
    if (!root) throw new Error(`no ${surface} body shows ${artifactId}`);
    const stands = () => {
      const id = root.querySelector<HTMLElement>('[data-design-world] .deck-ds-scope[data-ds-scope]')?.dataset.dsScope;
      const style = id ? [...win.document.head.querySelectorAll<HTMLStyleElement>('style[data-ds-scope-style]')].find((el) => el.dataset.dsScopeStyle === id) : undefined;
      const declared = lastDeclaration(style?.textContent ?? '', scope.token);
      return declared !== null && declared.toLowerCase() === scope.value.toLowerCase();
    };
    if (stands()) {
      offs.forEach((off) => off());
      throw new Error(`the ${surface} scope already declares ${scope.token}: ${scope.value}`);
    }
    observer = new (win as Window & typeof globalThis).MutationObserver(() => {
      if (scopeAt !== null || !stands()) return;
      scopeAt = win.performance.now();
      if (mark) win.performance.mark(`${mark}:scope`);
    });
    observer.observe(win.document.head, { childList: true, subtree: true, characterData: true });
    observer.observe(root, { attributes: true, attributeFilter: ['data-ds-scope'], subtree: true });
  }
  return {
    result: () => ({ armedAt, scopeAt, layouts: Object.fromEntries(Object.entries(layouts).map(([b, at]) => [b, [...at]])) }),
    disarm: () => {
      observer?.disconnect();
      offs.forEach((off) => off());
    },
  };
}

export function installDesignSeam(win: Window, host: () => ArtifactHost): void {
  if (win.__maws_design) return;
  const probes = new Map<string, { result(): unknown; disarm(): void }>();
  let probeSeq = 0;
  const keep = (probe: { result(): unknown; disarm(): void }) => {
    const id = `probe-${++probeSeq}`;
    probes.set(id, probe);
    return id;
  };
  const probe = (id: string) => {
    const p = probes.get(id);
    if (!p) throw new Error(`no probe ${id}`);
    return p;
  };
  const drop = (id: string) => {
    probe(id).disarm();
    probes.delete(id);
  };
  const withReplica = async <T>(artifactId: string, write: (handle: DocumentHandle) => T): Promise<T> => {
    const handle = await host().open(artifactId);
    try {
      const result = write(handle);
      await acknowledged(handle);
      return result;
    } finally {
      handle.close();
    }
  };
  win.__maws_design = {
    seed: (artifactId, files) =>
      withReplica(artifactId, ({ doc }) => {
        const base = designFiles(doc);
        const sent: Record<string, string | null> = { ...files };
        for (const path of Object.keys(base)) if (path !== CANVAS_PATH && boardIdOf(path) !== null && !(path in files)) sent[path] = null;
        const outcome = publishCanvas(doc, base, sent, true);
        return { changed: outcome.changed, held: outcome.held.map((h) => h.path) };
      }),
    edit: (artifactId, edit) =>
      withReplica(artifactId, ({ doc }) => {
        if (edit.op === 'setStyle') setStyle(doc, edit.boardId, edit.elementId, edit.props, 'e2e');
        else if (edit.op === 'setFrame') setBoardFrame(doc, edit.boardId, edit.frame, 'e2e');
        else if (edit.op === 'addThread') addThread(doc, { threadId: edit.threadId, slideId: edit.boardId, elementId: edit.elementId, quote: '', by: { kind: 'human' }, at: Date.now(), body: edit.body }, 'deck-comments');
        else {
          const blocks = readFlat(doc, edit.boardId).find((e) => e.id === edit.elementId)?.text ?? [{ type: 'p' as const, inline: [] }];
          const [first, ...rest] = blocks;
          setText(doc, edit.boardId, edit.elementId, [{ ...first!, inline: [{ text: edit.text, marks: {} }, ...first!.inline] }, ...rest], 'e2e');
        }
      }),
    files: (artifactId) => withReplica(artifactId, ({ doc }) => designFiles(doc)),
    boards: (artifactId) =>
      withReplica(artifactId, ({ doc }) =>
        boardOrder(doc).map((id) => {
          const title = Y.slideScalars(doc, id).title;
          return { id, frame: boardFrame(doc, id), title: typeof title === 'string' ? title : null };
        }),
      ),
    board: (artifactId, boardId) =>
      withReplica(artifactId, ({ doc }) => {
        const loaded = loadSlide(slideFile(doc, boardId), { fileId: boardId });
        if (!loaded.ok) throw new Error(`board ${boardId} is held: ${loaded.held.reasons.join('; ')}`);
        return loaded.slide;
      }),
    threads: (artifactId) =>
      withReplica(artifactId, ({ doc }) =>
        threadStates(doc).map((t) => ({ id: t.id, slideId: t.slideId, elementId: t.elementId, quote: t.quote, status: t.status, live: t.live, orphan: t.orphan, messages: t.messages.map((m) => ({ body: m.body, by: m.by.kind === 'session' ? `session:${m.by.appSessionId}` : m.by.kind })) })),
      ),
    tabs: (artifactId) =>
      openDesignTabs()
        .filter((tab) => tab.artifactId === artifactId)
        .flatMap((tab) => {
          const session = tab.snapshot().session;
          if (!session) return [];
          const { viewport, room, frame } = tab.view.snapshot();
          const { currentSlide, selection } = session.snapshot();
          return [{ surface: tab.surface, viewport, room, frame, currentBoard: currentSlide, selection, timings: { ...session.timings } }];
        }),
    layoutProbe: {
      arm: (artifactId, surface, options) => keep(armLayoutProbe(win, artifactId, surface, options)),
      result: (id) => probe(id).result() as LayoutProbeResult,
      disarm: drop,
    },
  };
}
