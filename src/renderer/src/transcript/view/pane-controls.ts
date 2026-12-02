// What a mounted session transcript offers the transcript keys, and the one registry the app's side finds it in by the
// pane that holds it (UX wave U3b, landing 2, M7; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md,
// Interfaces §I). The transcript's side: it imports nothing of the app's, so the desk's mounts register too, and nothing
// there ever asks.

export interface PaneControls {
  readonly root: HTMLElement; // the mounted transcript's root
  /** The previous (-1) or next (1) prompt brought to the pane's top; `from` says where the keyboard was (decision 24). */
  prompt(direction: -1 | 1, from: 'transcript' | 'elsewhere'): void;
  find: { open(): void; step(direction: -1 | 1): void } | null; // M10: the mount's lazy find host (view/find-host.tsx)
}

const registered: PaneControls[] = [];

export function registerPaneControls(controls: PaneControls): () => void {
  registered.push(controls);
  return () => {
    const at = registered.indexOf(controls);
    if (at !== -1) registered.splice(at, 1);
  };
}

/** The registered transcript inside that pane, the latest registered when two are; null when none is in the document. */
export function paneControlsIn(pane: HTMLElement): PaneControls | null {
  return registered.findLast((controls) => controls.root.isConnected && pane.contains(controls.root)) ?? null;
}
