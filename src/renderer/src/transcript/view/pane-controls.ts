// UX wave U3b, landing 2 (M7), red: the registry, stubbed until the implementation.
export interface PaneControls {
  readonly root: HTMLElement;
  prompt(direction: -1 | 1, from: 'transcript' | 'elsewhere'): void;
  find: { open(): void; step(direction: -1 | 1): void } | null;
}
export function registerPaneControls(_controls: PaneControls): () => void {
  return () => {};
}
export function paneControlsIn(_pane: HTMLElement): PaneControls | null {
  return null;
}
