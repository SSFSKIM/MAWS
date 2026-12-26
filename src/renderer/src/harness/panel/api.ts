// The `#panel` harness's automation surface, `window.__maws_harness.panel` (C8a execution document, Interfaces
// *Harness API*). Types only, so the e2e project can import them. M1 carries the host's half; M2 adds the summary's
// seams (setSession, setStatus, loadTranscript, transcript) and M4 the width control. The fake sessions are named 'A'
// and 'B', main's ids for them; the page holds them as the local machine's addresses (P5 O6 M2), which is what
// `sessions` and a tab's `home` answer.
import type { EngineSessionStatus } from '@shared/engine/status';
import type { SessionRecord } from '@shared/graph/session';

export type FakeSessionId = 'A' | 'B';

// P3-G (M3): the `harness-editor` tool's X32 registration, as `editor.set` changes it, and what the header invoked
// (`history`, `open-in-tab`, `comments`, `export:pdf`, `export:docx`, in call order).
export interface PanelHarnessEditorView {
  registered: boolean; // false: the body withdraws its registration (a null scope), so the header shows the tool's plain title
  saved: 'saved' | 'saving' | 'unsaved' | 'reconnecting' | 'readonly' | null;
  unresolved: number;
  allowClose: boolean; // the registration's closeGuard answer
}
export interface PanelHarnessEditorProbe {
  set(patch: Partial<PanelHarnessEditorView>): void;
  invoked(): string[];
}

export interface PanelHarnessTab {
  id: string;
  toolId: string;
  pinned: boolean;
  active: boolean; // selected in the shown session's list (or the no-session selection)
  title: string;
  // C9 start: the fields C9's page reported (e2e/terminal.spec.ts reads them)
  selected: boolean; // the same as `active`
  home: string | null; // the session whose own list holds the tab; for a pin, the shown session
  terminalId: string | null; // a Terminal tab's registry terminal
  // C9 end
}

export interface PanelHarnessApi {
  addTool(toolId: string, opts?: { appSessionId?: FakeSessionId | null; params?: unknown; pin?: boolean; activate?: boolean }): string; // appSessionId defaults to the shown fake session
  selectTab(tabId: string | null): void; // null (and C9's 'review') shows the summary
  closeTab(tabId: string): Promise<boolean>;
  tabs(): PanelHarnessTab[];
  maximize(on: boolean): void;
  hydrated(): Promise<void>; // resolved once the layout store has read layout.json
  // M2: the summary's seams. The e2e points A at a scratch repository through setSession; setStatus(id, null) makes a
  // session disk-only. loadTranscript plays one of C6's fixtures and attaches it under the fake session's own key too,
  // so the summary reads entries[id] as the product does; it releases everything, or the events below `releaseTo` (a
  // seq: C6's seek releases strictly below it), the rest through transcript(id).release(n).
  setSession(id: FakeSessionId, patch: Partial<SessionRecord>): void;
  setStatus(id: FakeSessionId, status: EngineSessionStatus | null): void;
  loadTranscript(id: FakeSessionId, fixture: string, opts?: { releaseTo?: number }): Promise<void>;
  transcript(id: FakeSessionId): { release(n: number): number }; // release answers how many events it released
  editor: PanelHarnessEditorProbe; // P3-G (M3): the harness-editor tool's registration
  setWidth(px: 280 | 380 | 640): void; // the panel restored and shown, and the width of the class in view through setPanelWidth (UX wave U8b); C5's clamp applies
  // C9 start: C9's page API, kept by the stand-in fold
  ready(): Promise<string[]>; // hydrated, the host's ptys re-adopted first; resolves with the re-adopted terminal ids
  sessions: { A: string; B: string };
  inputGuard: { arm(): void; disarm(): number }; // physical wheel, key and touch events cancelled and counted while armed
  // C9 end
}
