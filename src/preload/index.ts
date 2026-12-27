// The only bridge between the sandboxed page and main: `window.maws` (X2 `MawsBridge`). Built with its dependencies
// bundled (`build.externalizeDeps: false`), because a sandboxed preload's `require` loads only `electron`, `events`,
// `timers` and `url`. The allowlist is X2's zod-free name lists (`@shared/ipc/names`), not the registries.
import { contextBridge, ipcRenderer, webUtils } from 'electron'; // C7: webUtils
import { localMachineFromArgv } from '@shared/machine/page-argument'; // P5 O6 M2
import { createBridge } from './bridge';
import { forwardDocPorts } from './doc-port'; // P3-A M4
import { exposeProcessMemory } from './process-memory'; // P3-E (E2 M6)
import { exposeLoadProbeSwitch } from './load-probe'; // perf-under-load M0
import { exposeEventFreeze } from './event-freeze'; // perf-under-load M3
import { exposeLightOpening } from './light-opening'; // RW5

// C7: webUtils for pathForFile; P5 O6 M2: the local machine's ref, which main passed in the window's arguments
contextBridge.exposeInMainWorld('maws', createBridge(ipcRenderer, localMachineFromArgv(process.argv), webUtils));
// P3-A M4: a document's MessagePort, re-posted to the page (`globalThis` is the preload's window; the node project has no DOM)
forwardDocPorts(ipcRenderer, globalThis as unknown as Parameters<typeof forwardDocPorts>[1]);
// P3-E (E2 M6): the renderer's own memory for the dashboard scale gate, an e2e launch only (./process-memory.ts)
exposeProcessMemory(process.env, contextBridge, () => process.getProcessMemoryInfo());
// perf-under-load M0: whether a test launch switched the load probe on; the page counts in its own world (./load-probe.ts)
exposeLoadProbeSwitch(process.env, contextBridge);
// perf-under-load M3: whether an e2e launch's page freezes the event values its client shares (./event-freeze.ts)
exposeEventFreeze(process.env, contextBridge);
// RW5: whether an e2e launch's page opens sessions light (./light-opening.ts)
exposeLightOpening(process.env, contextBridge);
