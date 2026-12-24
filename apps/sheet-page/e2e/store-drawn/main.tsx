// The harness of the hosted store's H7 (docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md): the real board
// over fixtures, which store-drawn.spec.ts builds, opens and presses on; its hosts answer, and the scene's steps move a
// press on as the hub does (./live.ts). `data-harness="ready"` on the root once the scene is rendered.
import { createRoot } from 'react-dom/client';
import { boardScene } from './board';
import './harness.css';

document.documentElement.dataset.theme = 'light';

const root = document.getElementById('root')!;
createRoot(root).render(boardScene());
root.dataset.harness = 'ready';
