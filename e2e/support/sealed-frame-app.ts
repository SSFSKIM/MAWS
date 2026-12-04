// A sealed frame in the app (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §34, M4's
// Proves, "Out of process, first" and "In the app"). The app's page stands in for the frame component B7's M6 builds:
// it asks main for a sealed token with `layout.sealedFrame` and frames the token's address as M6 will, at a fixed place,
// so a press can be aimed with no read of the page. What the page and its frames do is the shared support's
// (apps/sheet-page/e2e/sealed-frame.ts), so the page's witnesses and the app's read the same frame and the same listener.
import type { ElectronApplication } from '@playwright/test';
import type { Place } from '../../apps/sheet-page/e2e/sealed-frame';

/**
 * Run in the app's page: asks main for a sealed token for `document` and frames its address as M6's component will
 * (`sandbox="allow-scripts"`, no referrer), in a container at `place`. Answers the frame's address.
 */
export async function sealAndFrame({ document: html, place }: { document: string; place: Place }): Promise<string> {
  const answer = await window.maws.invoke('layout.sealedFrame', { document: html });
  if (!answer.ok) throw new Error(`layout.sealedFrame answered ${answer.error.code}: ${answer.error.message}`);
  const { url } = answer.value;
  const container = document.createElement('div');
  container.id = `${place.id}-place`;
  container.style.cssText = `position: fixed; left: ${place.left}px; top: ${place.top}px; padding: ${place.padding}px; background: #fff; z-index: 2147483647;`;
  const frame = document.createElement('iframe');
  frame.id = place.id;
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.referrerPolicy = 'no-referrer';
  frame.style.cssText = `display: block; border: 0; width: ${place.width}px; height: ${place.height}px;`;
  frame.src = url;
  container.append(frame);
  document.body.append(container);
  return url;
}

/** The processes of the app's page and of the frame at `url`, as main reads them; null where no such frame is held. */
export async function framePlacement(app: ElectronApplication, url: string): Promise<{ page: { pid: number; process: number }; frame: { pid: number; process: number } } | null> {
  return app.evaluate(({ BrowserWindow }, address) => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().startsWith('file:'));
    if (!win) return null;
    const top = win.webContents.mainFrame;
    const frame = top.framesInSubtree.find((f) => f.url === address);
    if (!frame) return null;
    return { page: { pid: top.osProcessId, process: top.processId }, frame: { pid: frame.osProcessId, process: frame.processId } };
  }, url);
}

/**
 * A frame's document that, when its parent posts `'spin'`, posts `{ spinning: true }` and then runs a busy loop for
 * `ms` on its own thread, then posts `{ spun: <its length> }`. A frame in the page's own process would hold the page's
 * interface for that long.
 */
export function spinningDocument(ms: number): string {
  return `<!doctype html>
<meta charset="utf-8">
<p>a sealed frame that spins</p>
<script>
addEventListener('message', (event) => {
  if (event.data !== 'spin') return;
  parent.postMessage({ spinning: true }, '*');
  const start = Date.now();
  while (Date.now() - start < ${ms}) {}
  parent.postMessage({ spun: Date.now() - start }, '*');
});
addEventListener('load', () => parent.postMessage({ loaded: true }, '*'));
</script>
`;
}
