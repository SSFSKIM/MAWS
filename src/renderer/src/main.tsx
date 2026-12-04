import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { artifactHost } from './artifacts'; // P3-A M4
import { e2eRequested, installDocumentsSeam } from './artifacts/e2e-seam'; // P3-A M4
import { installDesignSystemFixture } from './artifacts/design-system/e2e-fixture'; // P3-D M7
import { installPresentationsSeam } from './tools/presentation/e2e-seam'; // P3-C M4
import { PresentRoute, presentParams } from './tools/presentation/PresentRoute'; // P3-C M6
import { installTerminalsSeam } from './terminal/e2e-seam'; // P5 O2 M7
import { terminals } from './terminal/registry'; // P5 O2 M7
import { installLoadProbe } from './perf/load-probe'; // perf-under-load M0 (board 951)
import { warmCodeAtIdle } from './transcript/view/markdown/warm-up'; // UX wave U3b, landing 2
import './styles/app.css';

// P3-A M4: the store's e2e seam, in a window main loaded for the e2e harness only
if (e2eRequested(location.search)) installDocumentsSeam(window, artifactHost);
// P3-D M7: the design-system document fixture, the same way
if (e2eRequested(location.search)) installDesignSystemFixture(window);
// P3-C M4: the presentations' seam (a deck seeded from files, timings), the same way
if (e2eRequested(location.search)) installPresentationsSeam(window, artifactHost);
// P5 O2 M7: the terminals' seam (what a terminal shows, read from its emulator's buffer), the same way
if (e2eRequested(location.search)) installTerminalsSeam(window, terminals);

// perf-under-load M0 (board 951): the page's load probe, only when the preload says a test launch switched it on
installLoadProbe(window);

// P3-C M6: a window main opened for `presentations.present` draws the show instead of the app
const present = presentParams(location.search);

// UX wave U3b, landing 2 (the ruling of 2026-12-04): the code highlighter warmed at idle after launch, so neither the
// first scroll into code nor find's first jump pays shiki's cold start; a show's window draws no transcript
if (!present) void warmCodeAtIdle();

createRoot(document.getElementById('root')!).render(<StrictMode>{present ? <PresentRoute params={present} /> : <App />}</StrictMode>);
