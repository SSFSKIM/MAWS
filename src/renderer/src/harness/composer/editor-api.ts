// The editor harness's automation surface, `window.__maws_editor` (C7 execution document, M3): Playwright shows one
// session's editor and reads what it holds. Types only, so the e2e project can import them.
export interface EditorPane {
  appSessionId: string; // P5 O6 M2: bare, as the raw bridge speaks it
  cwd: string;
  additionalDirectories?: string[];
  sessionId: string | null; // the engine session id, for the pasted tags' id
}

export interface EditorHarnessApi {
  show(pane: EditorPane | null): void; // mounts (or unmounts) the editor for a session, keyed by it
  serialize(): { mode: string; content: unknown; display: string; pastedContents: Record<string, { content: string | null }>; omitted: number } | null;
}
