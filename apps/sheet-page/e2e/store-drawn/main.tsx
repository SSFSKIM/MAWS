// The harness of the hosted store's H7 pictures (docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, M2 and
// M5): the real board and sheet over fixtures, one scene at a time, which store-drawn.spec.ts builds, opens, presses on
// and pictures; its hosts answer, and a scene's steps move a press on as the hub does (./live.ts).
// `?scene=<name>` names the scene (./board.tsx, ./sheet.tsx); `theme=dark` sets the root's theme before anything is drawn,
// as a surface does; `pane=list` starts a board's scene on its list with no card chosen, where a narrow board shows
// either. Rendered once its scene is ready, then `data-harness="ready"` on the root.
import { createRoot } from 'react-dom/client';
import { boardScene, BOARD_SCENES } from './board';
import { sheetScene, SHEET_SCENES } from './sheet';
import './harness.css';

const params = new URLSearchParams(location.search);
const scene = params.get('scene') ?? '';
document.documentElement.dataset.theme = params.get('theme') === 'dark' ? 'dark' : 'light';

async function drawn() {
  if (BOARD_SCENES.includes(scene)) return boardScene(scene, params.get('pane') === 'list');
  if (SHEET_SCENES.includes(scene)) return sheetScene(scene);
  throw new Error(`no scene ${scene}`);
}

const root = document.getElementById('root')!;
void drawn().then((element) => {
  createRoot(root).render(element);
  root.dataset.harness = 'ready';
});
