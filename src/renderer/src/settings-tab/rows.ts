// U11a M9 (l8-settings-06; the execution document's Interfaces §G, consumed by M10's search and U7's dialog): every row
// of Settings outside the Org page, declared once, in the page's order. A drawn row names its declaration and the state
// it shows (`<Setting row="engine.binary" state="chosen">`, parts.tsx) and tells the view both (drawn.ts), so the search
// knows what the page shows now. A row made at run time is declared once with `repeats` (an imported Chrome profile, one
// of its extensions) and drawn under its own name. A {name} in a state's words is a value the drawn row fills in.
// The word cut (docs/doperpowers/specs/2026-11-16-word-cut-design.md, M1): a state's `note` waits for the pointer and the
// keyboard in its row and is the row's description; its `line` stands at rest. A row whose label the cut changed keeps
// its old label among its keywords, so the search finds it by the words it was found by.
import type { SettingsSection } from './SettingsView';
import { APPEARANCE, ARTIFACTS, BROWSER, BUDGET_SETTINGS, ENGINE, GATEWAY, KEYBOARD, LAUNCH_PROFILE, MAWS_TOOLS, MCP_SERVERS, NOTIFICATIONS, SESSIONS, SUPERVISOR, TERMINAL_ACTS, VOICE } from './copy';
import { USAGE } from '../accounts/copy'; // UX wave U7b (O-47)

export interface SettingsRow {
  id: string; // '<section>.<row>': the search's result and the row's mark in the page (data-settings-row)
  section: SettingsSection;
  label: string;
  states: Readonly<Record<string, RowWords>>; // most rows have one, 'default'
  keywords?: readonly string[]; // other words people use
  revealedBy?: string; // the row whose control makes this one drawn
  repeats?: true; // drawn once per thing made at run time
  landsOn?: string; // a control drawn on another row: its result lands on that row, never on the control itself
}

// `note`: what the row keeps for the pointer and the keyboard; `line`: what stands at rest under the control, a
// condition the person must act on (`state`) or a line the owner kept (a consent)
export interface RowWords {
  note?: string;
  line?: string;
  state?: true;
}

const NO_NOTE = { default: {} } as const;
const GATEWAY_WORDS = ['relay', 'account', 'direct'] as const;

export const SETTINGS_ROWS: readonly SettingsRow[] = [
  { id: 'appearance.theme', section: 'appearance', label: APPEARANCE.theme, states: NO_NOTE, keywords: ['dark', 'light'] },
  { id: 'appearance.looks', section: 'appearance', label: APPEARANCE.looks, states: APPEARANCE.looksNotes, keywords: ['mod', 'plugin', 'undo', 'backdrop'] },
  { id: 'appearance.lookSound', section: 'appearance', label: APPEARANCE.lookSound, states: APPEARANCE.lookSoundNotes, keywords: ['ambience', 'volume', 'mute'] },
  { id: 'appearance.transcriptWidth', section: 'appearance', label: APPEARANCE.transcriptWidth, states: APPEARANCE.transcriptWidthNotes },
  { id: 'appearance.monoFont', section: 'appearance', label: APPEARANCE.monoFont, states: APPEARANCE.monoFontNotes },

  { id: 'notifications.toHuman', section: 'notifications', label: NOTIFICATIONS.toHuman.label, states: NOTIFICATIONS.toHuman.notes },
  { id: 'notifications.when', section: 'notifications', label: NOTIFICATIONS.when, states: NO_NOTE, keywords: [NOTIFICATIONS.whenWas] },
  { id: 'notifications.kinds', section: 'notifications', label: NOTIFICATIONS.kinds, states: NO_NOTE },
  { id: 'notifications.sound', section: 'notifications', label: NOTIFICATIONS.sound, states: NO_NOTE },

  { id: 'keyboard.bindings', section: 'keyboard', label: KEYBOARD.table, states: NO_NOTE, keywords: ['shortcut', 'hotkey'] },
  { id: 'keyboard.reset', section: 'keyboard', label: KEYBOARD.reset, states: NO_NOTE, revealedBy: 'keyboard.bindings' }, // the word cut (G44): drawn once a binding differs

  { id: 'voice.shortcut', section: 'voice', label: VOICE.shortcut, states: VOICE.shortcutNotes },
  { id: 'voice.language', section: 'voice', label: VOICE.language, states: VOICE.languageNotes },
  { id: 'voice.helper', section: 'voice', label: VOICE.helper, states: VOICE.helperNotes, revealedBy: 'voice.language' }, // the word cut (G50): drawn on trouble
  { id: 'voice.microphone', section: 'voice', label: VOICE.microphone, states: NO_NOTE },
  { id: 'voice.speech', section: 'voice', label: VOICE.speech, states: NO_NOTE },
  { id: 'voice.recognition', section: 'voice', label: VOICE.recognition, states: NO_NOTE, revealedBy: 'voice.language' }, // the word cut (G56): drawn on trouble

  { id: 'browser.profile', section: 'browser', label: BROWSER.profile, states: BROWSER.profileNotes },
  { id: 'browser.bookmarksBar', section: 'browser', label: BROWSER.bookmarksBar, states: BROWSER.bookmarksBarNotes },
  { id: 'browser.search', section: 'browser', label: BROWSER.search, states: BROWSER.searchNotes },
  { id: 'browser.links', section: 'browser', label: BROWSER.links, states: BROWSER.linksNotes, keywords: [BROWSER.linksWas] },
  { id: 'browser.chromeProfile', section: 'browser', label: BROWSER.chromeProfile, states: BROWSER.chromeProfileNotes },
  { id: 'browser.importedProfile', section: 'browser', label: BROWSER.importedProfile, states: BROWSER.importedProfileNotes, revealedBy: 'browser.chromeProfile', repeats: true },
  { id: 'browser.extension', section: 'browser', label: BROWSER.extensions, states: BROWSER.extensionNotes, revealedBy: 'browser.chromeProfile', repeats: true },

  { id: 'artifacts.exportAuthor', section: 'artifacts', label: ARTIFACTS.exportAuthorName, states: ARTIFACTS.exportAuthorNotes },
  { id: 'artifacts.defaultSystem', section: 'artifacts', label: ARTIFACTS.defaultSystem, states: ARTIFACTS.defaultSystemNotes },
  { id: 'artifacts.bySpace', section: 'artifacts', label: ARTIFACTS.bySpace, states: ARTIFACTS.bySpaceNotes },

  { id: 'sessions.plugins', section: 'sessions', label: LAUNCH_PROFILE.plugins, states: LAUNCH_PROFILE.pluginsNotes },
  { id: 'sessions.hooks', section: 'sessions', label: LAUNCH_PROFILE.hooks, states: LAUNCH_PROFILE.hooksNotes },
  // board ticket 421: the machine's default set of MAWS's tools, drawn once this machine's spine answers one
  { id: 'sessions.tools', section: 'sessions', label: MAWS_TOOLS.tools, states: MAWS_TOOLS.toolsNotes, keywords: Object.values(MAWS_TOOLS.groups).map((group) => group.word) },
  { id: 'sessions.question', section: 'sessions', label: MAWS_TOOLS.question, states: MAWS_TOOLS.questionNotes, keywords: MAWS_TOOLS.questionWords },
  { id: 'sessions.mcpServers', section: 'sessions', label: MCP_SERVERS.label, states: MCP_SERVERS.notes, keywords: ['connectors', 'integrations', 'tools'] },
  { id: 'sessions.subagent', section: 'sessions', label: SESSIONS.subagent, states: SESSIONS.subagentNotes },
  { id: 'sessions.autoFallback', section: 'sessions', label: SESSIONS.autoFallback, states: SESSIONS.autoFallbackNotes },
  { id: 'sessions.archive', section: 'sessions', label: SESSIONS.archive, states: SESSIONS.archiveNotes, keywords: [SESSIONS.archiveWas] },
  { id: 'sessions.terminalActs', section: 'sessions', label: TERMINAL_ACTS.label, states: TERMINAL_ACTS.notes, keywords: ['slash commands', 'plugin', 'triage'] },

  { id: 'gateway.defaultRoute', section: 'gateway', label: GATEWAY.defaultRoute, states: GATEWAY.defaultRouteNotes, keywords: GATEWAY_WORDS },
  { id: 'gateway.policy', section: 'gateway', label: GATEWAY.policy, states: GATEWAY.policyNotes, keywords: [...GATEWAY_WORDS, GATEWAY.policyWas] },
  { id: 'gateway.offerDirect', section: 'gateway', label: GATEWAY.offerDirect, states: GATEWAY.offerDirectNotes, keywords: [...GATEWAY_WORDS, GATEWAY.offerDirectWas] },
  { id: 'gateway.directLogin', section: 'gateway', label: GATEWAY.directLogin, states: GATEWAY.directLoginNotes, keywords: GATEWAY_WORDS },
  { id: 'gateway.relay', section: 'gateway', label: GATEWAY.relay, states: NO_NOTE, keywords: GATEWAY_WORDS },

  // UX wave U7b (O-47): the usage panel, one row; its account cards are not rows (UsageSection.tsx)
  { id: 'usage.accounts', section: 'usage', label: USAGE.claudeTitle, states: NO_NOTE, keywords: ['limit', 'account', 'route', 'codex'] },

  { id: 'engine.binary', section: 'engine', label: ENGINE.binary, states: ENGINE.binaryNotes },
  // the word cut (G126 to G128): Update… is a button on the Binary row, drawn as this row, its words its tooltip; its
  // result lands on the Binary row, so a second Enter starts no update; the config home is in the Binary row's note
  { id: 'engine.update', section: 'engine', label: ENGINE.update, states: ENGINE.updateNotes, landsOn: 'engine.binary' },
  { id: 'engine.configHome', section: 'engine', label: ENGINE.configHome, states: NO_NOTE, keywords: [ENGINE.configHomeNote], revealedBy: 'engine.binary' },

  { id: 'supervisor.status', section: 'supervisor', label: SUPERVISOR.status, states: SUPERVISOR.statusNotes },
  { id: 'supervisor.daemon', section: 'supervisor', label: SUPERVISOR.daemon, states: NO_NOTE, revealedBy: 'supervisor.status' }, // the word cut (G133): drawn while the daemon is not connected
  { id: 'supervisor.idleExit', section: 'supervisor', label: SUPERVISOR.idle, states: SUPERVISOR.idleNotes, keywords: [SUPERVISOR.idleWas, SUPERVISOR.idleServer] }, // perf-under-load M14 (DL-21)
  { id: 'supervisor.stopAll', section: 'supervisor', label: SUPERVISOR.stopAll, states: SUPERVISOR.stopAllNotes },
  { id: 'supervisor.memoryBudget', section: 'supervisor', label: BUDGET_SETTINGS.enabled, states: BUDGET_SETTINGS.enabledNotes, keywords: ['RAM', BUDGET_SETTINGS.enabledWas] },
  { id: 'supervisor.limit', section: 'supervisor', label: BUDGET_SETTINGS.limit, states: BUDGET_SETTINGS.limitNotes, keywords: ['RAM'], revealedBy: 'supervisor.memoryBudget' },
  // perf-under-load M14 (DL-21): drawn while the budget or the idle time can release a session; hidden only with both off,
  // when a search lands on the budget's switch
  { id: 'supervisor.stateful', section: 'supervisor', label: BUDGET_SETTINGS.stateful, states: BUDGET_SETTINGS.statefulNotes, revealedBy: 'supervisor.memoryBudget' },
];

const BY_ID = new Map(SETTINGS_ROWS.map((row) => [row.id, row]));

// A drawn row's declaration. A row drawn under a name the table does not hold is a fault of this file's or its caller's.
export function settingsRow(id: string): SettingsRow {
  const row = BY_ID.get(id);
  if (row === undefined) throw new Error(`Settings row ${id} is not declared in SETTINGS_ROWS`);
  return row;
}

// A state's words with each {name} filled in; a value not known yet reads as an ellipsis.
export const fillPlaces = (words: string, values: Readonly<Record<string, string | null>> = {}): string => words.replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? '…');
