// The harness entry: a hash router over development pages. `#transcript` (the default) is C6's transcript harness;
// C9 adds `#probe` (harness/terminal/) and C8a `#panel` (harness/panel/, into which C9's stand-in was folded). One page
// is mounted per load, and each assigns `window.__maws_harness` on mount.
import { StrictMode, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles/app.css';
import { Harness } from './Harness';
import { connectEditClaimants } from '../keymap/edit-claimants'; // P4-B2 K6
import { turnFileLinks } from '../transcript/view/context'; // UX wave U6b-4b
import { warmCodeAtIdle } from '../transcript/view/markdown/warm-up'; // UX wave U3b, landing 2
// C8a start
import { PanelHarness } from './panel/PanelHarness';
// C8a end
// C7 start
import { ComposerHarness } from './composer/ComposerHarness';
import { EditorHarness } from './composer/EditorHarness';
// C7 end
// C11 start
import { WidgetsHarness } from './widgets/WidgetsHarness';
// C11 end

const ROUTES: Record<string, () => ReactNode> = {
  transcript: () => <Harness />,
  // C8a start
  panel: () => <PanelHarness />, // the panel host over fake sessions (run under the harness scenario, ruling O1)
  // C8a end
  // C7 start: the composer and request card page; the editor page (M3)
  composer: () => <ComposerHarness />,
  editor: () => <EditorHarness />,
  // C7 end
  // C11 start: the widgets over the composer, on the fixture-backed backend or passively over C3's strict replay
  widgets: () => <WidgetsHarness />,
  // C11 end
};

// P3-B start: the document editor page (harness/document/), two editors over one in-memory host document
import { DocumentHarness } from './document/DocumentHarness';
ROUTES.document = () => <DocumentHarness />;
ROUTES['document-stack'] = () => <DocumentHarness stacked />; // P4-B1: the replicas stacked, each the window's width (the margin's cards tier)
// P3-B end

// C9 block begin: the terminal probe page (harness/terminal/), routed as `#probe`; its `#panel` stand-in was folded
// into C8a's page (ruling O2)
import { Probe } from './terminal/Probe';
ROUTES.probe = () => <Probe />;
// C9 block end

// Question sheet C3 start: the sheet's components over the pinned set (harness/sheet/)
import { SheetHarness } from './sheet/SheetHarness';
ROUTES.sheet = () => <SheetHarness />;
// Question sheet C3 end

void warmCodeAtIdle(); // UX wave U3b, landing 2 (the ruling of 2026-12-04): as the app's entry warms the code highlighter
turnFileLinks(true); // UX wave U6b-4b (decision 17): the harness pages are the window's, and draw a `file:` link as App does

const routeOf = () => location.hash.replace(/^#/, '') || 'transcript';

function Router() {
  const [route, setRoute] = useState(routeOf);
  useEffect(() => {
    const onHashChange = () => setRoute(routeOf());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  useEffect(() => connectEditClaimants(), []); // P4-B2 K6: the harness pages are app windows, so Edit ▸ Undo and Redo reach them
  const page = ROUTES[route] ?? ROUTES.transcript;
  return <div key={route} className="h-full">{page()}</div>;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Router />
  </StrictMode>,
);
