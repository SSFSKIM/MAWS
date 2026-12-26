// The composer and card harness's automation surface, `window.__maws_cards` (C7 execution document, M2 and M4):
// Playwright drives the page through it. Types only, so the e2e project can import them. P5 O6 M2: every session id it
// takes or answers is bare, as the raw bridge (`window.maws`) speaks; the page addresses them with the local machine.
export type HarnessPlacement = 'docked' | 'card' | 'hover' | 'inline';

// What a pane shows: a session's waiting request in one placement, or (M4) a session's composer.
// M4b: a composer pane may show the session's transcript above it (C6's slot, whose bubbles offer Edit).
// M6: or sit in C5's own session pane (`shell`), which centres an unstarted session's frame under its heading; such a
// pane spans the page.
export type HarnessPane = { appSessionId: string; placement: HarnessPlacement } | { composer: string; transcript?: boolean; stacked?: boolean; shell?: boolean } | null;

// M4: the stub of C10's setup intent the page registers (the fields the composer reads).
export interface HarnessIntent {
  kind?: 'create' | 'fork'; // board ticket 421: absent, a new chat's (`create`)
  mawsTools?: { artifacts: boolean; documents: boolean; dashboards: boolean; auxiliary: boolean; question: 'engine' | 'maws' };
  location: { kind: 'directory'; path: string };
  additionalDirectories: string[];
  model: string | null;
  effort: null;
  permissionMode: null;
  message: { content: unknown; display: string } | null;
  draft: null;
}

export interface CardsHarnessApi {
  show(panes: [HarnessPane, HarnessPane]): void;
  // M4: the stub setup intent (null removes it)
  intent(appSessionId: string, intent: HarnessIntent | null): void;
  // E9 (M5): a read of the dictation store, so a test asserts the capture's phase without parsing copy.
  dictation(): { phase: string; appSessionId: string } | null;
}
