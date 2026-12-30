// What may be said of a value in clear between two machines (RW10 G11, "Secrets"): a closed list of Claude Code's settings
// whose values are choices, and a reading of free text that takes whatever isn't plainly harmless for a possible key. A
// setting that isn't here is told by its name. The list follows code.claude.com/docs/en/settings-reference; that it lags
// costs a value on the page, never a secret.

const KEY_WORDS = /(?:authori[sz]ation|bearer|basic|passw(?:or)?d|passwd|secret|token|credential|api[-_ ]?key|access[-_ ]?key|private[-_ ]?key|session[-_ ]?id|cookie|signature)["']?\s*[:= ]\s*["']?[^\s"']/i;
const KEY_FORMS = /(?:^|[^A-Za-z0-9])(?:(?:sk|pk|rk|ghp|gho|ghs|ghu|ghr|github_pat|glpat|npm|pypi|xox[abeoprs]|hf)[-_]|AKIA|ASIA|AIza|ya29|eyJ)[A-Za-z0-9_-]{8,}/;
/** The same as they are given out, whole. A file's words may name a thing `sk-something`, so nothing less counts in one. */
const WHOLE_KEYS = new RegExp(`(?:^|[^A-Za-z0-9])(?:${[
  String.raw`sk-(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{20,}`, String.raw`(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}`, String.raw`gh[posur]_[A-Za-z0-9]{30,}`, String.raw`github_pat_\w{30,}`,
  String.raw`glpat-(?=[\w-]*\d)[\w-]{16,}`, String.raw`npm_[A-Za-z0-9]{30,}`, String.raw`pypi-[\w-]{40,}`, String.raw`xox[abeoprs]-(?=[\w-]*\d)[\w-]{16,}`, String.raw`hf_[A-Za-z0-9]{30,}`,
  String.raw`(?:AKIA|ASIA)[A-Z0-9]{16}`, String.raw`AIza[\w-]{30,}`, String.raw`ya29\.[\w-]{20,}`, String.raw`eyJ[\w-]{10,}\.[\w-]{10,}`,
].join('|')})`);
/** A name with its password in an address, not the bare name of `ssh://git@…`. */
const USER_WITH_PASSWORD = /[a-z][a-z\d+.-]*:\/\/[^/\s?#:@]*:[^/\s?#@]+@/i;
const USER_INFO = /[a-z][a-z\d+.-]*:\/\/[^/\s?#]*@/i;
const PRIVATE_KEY = /-----BEGIN [A-Z ]*(?:PRIVATE KEY|CERTIFICATE)/;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/** A run of letters and digits that nobody types by hand: long, or shorter with both in it. */
const random = (run: string): boolean => run.length >= 40 || (run.length >= 16 && /\d/.test(run) && /[A-Za-z]/.test(run));

/** Whether `text` may hold a key. It errs to yes. */
export const mayHoldKey = (text: string): boolean =>
  KEY_WORDS.test(text) || KEY_FORMS.test(text) || USER_INFO.test(text) || PRIVATE_KEY.test(text) || UUID.test(text) || text.split(/[^A-Za-z0-9+]+/).some(random);

/** `text` as it may be said, or null. */
export const plainText = (text: string, max = 200): string | null => (text.length <= max && !/\p{Cc}/u.test(text) && !mayHoldKey(text) ? text : null);

/** One entry of a list setting as it may be said, or null: only in a form that has no room for a key, whatever Claude Code takes. */
export function plainEntry(key: string, entry: string): string | null {
  const shaped = key.startsWith('permissions.') && key !== 'permissions.additionalDirectories' ? plainRule(entry)
    : key === 'sandbox.excludedCommands' ? plainCommand(entry)
      : key.endsWith('Domains') || key === 'sandbox.network.allowMachLookup' ? HOSTS.test(entry)
        : PATHS.test(entry);
  return shaped ? plainText(entry) : null;
}
const HOSTS = /^(?:\*|(?:\*\.)?[\w-]+(?:\.[\w*-]+)*)(?::(?:\d{1,5}|\*))?$/;
const PATHS = /^[\p{L}\p{N} _.*/~@+,()-]+$/u;
/** A command and what it is asked to do, in words: no option that could be followed by its value, no assignment, no address. */
const plainCommand = (command: string): boolean => {
  const [program, ...words] = command.trim().replace(/:\*$/, ' *').split(/\s+/);
  return program !== undefined && /^[\w@.+~/*-]+$/.test(program)
    && words.every((word, at) => word === '*' || /^(?:-[A-Za-z]{1,2}|--[a-z][a-z-]*)$/.test(word) ? true : /^[\p{L}_.*/~-]+$/u.test(word) && !(words[at - 1] ?? '').startsWith('-'));
};
/** `Tool`, `Tool(…)`: what is in the brackets by which tool it is. */
function plainRule(rule: string): boolean {
  const [, tool, what] = /^([\w*-]+)(?:\((.*)\))?$/s.exec(rule) ?? [];
  if (tool === undefined || what === undefined) return tool !== undefined;
  if (tool === 'Bash' || tool === 'PowerShell') return plainCommand(what);
  if (tool === 'WebFetch') return what.startsWith('domain:') && HOSTS.test(what.slice('domain:'.length));
  return /^[\p{L}\p{N}_.*/~@+:-]+$/u.test(what); // a path, a skill or an agent by its name
}

/** Where an address leads: its host, and nothing else of it. Null for one that isn't an address or takes its host from a variable. */
export function hostOf(address: string): string | null {
  if (!URL.canParse(address)) return null;
  const { protocol, host } = new URL(address);
  return /^(?:https?|wss?):$/.test(protocol) && host !== '' && !/[${}%]/.test(host) ? plainText(host, 256) : null;
}

/** An address whose every part may be said: no query, no fragment, nobody's name, no part that looks random. */
export const plainAddress = (address: string): boolean => hostOf(address) !== null && !/[?#]/.test(address) && plainText(address, 2048) !== null;

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
/** What a command starts, as it is written. */
export function firstWord(command: string): string | null {
  const first = /^\s*(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(command);
  return first?.[1] ?? first?.[2] ?? first?.[3] ?? null;
}
export const namesPath = (command: string): boolean => firstWord(command)?.includes('/') === true;
/** The name of the program a command starts; null where its first word is something else, a variable set before it say. */
export function programOf(command: string): string | null {
  const word = firstWord(command);
  if (word === null || !/^[\w@.+~/ -]+$/.test(word)) return null;
  const name = baseName(word);
  return name === '' ? null : plainText(name, 256);
}

/** The first file below Claude's folder a command names, by its path there. */
export function scriptOf(command: string, folders: readonly string[]): string | null {
  for (const word of command.match(/"[^"]+"|'[^']+'|\S+/g) ?? []) {
    const path = word.replace(/^["']|["']$/g, '').replace(/^\$\{?HOME\}?(?=\/)/, '~');
    const folder = folders.find((each) => path.startsWith(`${each}/`));
    const below = folder === undefined ? null : path.slice(folder.length + 1);
    if (below !== null && below !== '' && !below.split('/').includes('..') && plainText(below, 1024) !== null) return below;
  }
  return null;
}

// ── Claude Code's settings ──

export type SettingForm = 'boolean' | 'number' | 'word';
const WORD = /^[\p{L}\p{N} .:@[\]_-]{1,64}$/u;
const forms = (form: SettingForm, keys: string): [string, SettingForm][] => keys.trim().split(/\s+/).map((key) => [key, form]);
/** Settings whose value is a choice. A nested one is named with its parents. */
export const PLAIN_SETTINGS: ReadonlyMap<string, SettingForm> = new Map([
  ...forms('word', `advisorModel agent askUserQuestionTimeout autoUpdatesChannel crossSessionInbound defaultShell editorMode effortLevel fallbackModel
    feedbackDrafts keybindingFlavor language maxEffortLevel minimumVersion model outputStyle permissions.defaultMode preferredNotifChannel promptCacheTtl
    subagentPromptCacheTtl teammateMode teammateDefaultModel theme timeFormat timeZone tui viewMode workflowSizeGuideline worktree.baseRef worktree.bgIsolation diffTool`),
  ...forms('number', `autoCompactWindow bashOutputMaxChars cleanupPeriodDays feedbackSurveyRate maxProseWidth skillListingBudgetFraction skillListingMaxDescChars
    taskOutputMaxChars`),
  ...forms('boolean', `agentPushNotifEnabled alwaysThinkingEnabled autoCompactEnabled autoContinueAtUsageLimit autoMemoryEnabled autoScrollEnabled awaySummaryEnabled
    axScreenReader bashEditDiffEnabled disableAgentView disableAllHooks disableArtifact disableBundledSkills disableClaudeAiConnectors disableRemoteControl
    disableSkillShellExecution disableWorkflows emojiCompletionEnabled enableAllProjectMcpServers enableArtifact enableWorkflows fastMode fastModePerSessionOptIn
    fileCheckpointingEnabled idleCompaction includeCoAuthoredBy includeGitInstructions inputNeededNotifEnabled precomputeCompactionEnabled prefersReducedMotion
    promptSuggestionEnabled remoteControlAtStartup respectGitignore respondToBashCommands sandbox.allowAppleEvents sandbox.allowUnsandboxedCommands
    sandbox.autoAllowBashIfSandboxed sandbox.enabled sandbox.failIfUnavailable sandbox.network.allowAllUnixSockets sandbox.network.allowLocalBinding
    showClearContextOnPlanAccept showThinkingSummaries showTurnDuration skipAutoPermissionPrompt skipDangerousModePermissionPrompt skipWebFetchPreflight
    spinnerTipsEnabled switchModelsOnFlag syncClaudeAiPlugins syncClaudeAiSkills syntaxHighlightingDisabled terminalProgressBarEnabled terminalTitleFromRename
    ultracode useAutoModeDuringPlan verbose voiceEnabled wheelScrollAccelerationEnabled workflowKeywordTriggerEnabled permissions.disableBypassPermissionsMode
    permissions.blockReadsOutsideWorkingDirectories permissions.blockWritesOutsideWorkingDirectories permissions.denyInsteadOfPrompting
    autoConnectIde autoInstallIdeExtension claudeInChromeDefaultEnabled copyFullResponse copyOnSelect defaultToAgentsView externalEditorContext leftArrowOpensAgents
    permissionExplainerEnabled prStatusFooterEnabled showNotificationPreviews`),
]);
/** Of those, the ones Claude Code keeps in its own file (`.claude.json`) and not in `settings.json`. */
export const GLOBAL_SETTINGS: ReadonlySet<string> = new Set(`autoConnectIde autoInstallIdeExtension claudeInChromeDefaultEnabled copyFullResponse copyOnSelect defaultToAgentsView
  diffTool externalEditorContext leftArrowOpensAgents permissionExplainerEnabled prStatusFooterEnabled showNotificationPreviews teammateDefaultModel`.trim().split(/\s+/));
/** Settings read by their parts, each part a setting of its own. */
export const NESTED_SETTINGS: ReadonlySet<string> = new Set(['permissions', 'sandbox', 'sandbox.network', 'sandbox.filesystem', 'sandbox.credentials', 'worktree', 'attribution']);
/** Lists that are compared entry by entry. */
export const LIST_SETTINGS: ReadonlySet<string> = new Set(`permissions.allow permissions.ask permissions.deny permissions.additionalDirectories sandbox.excludedCommands
  sandbox.filesystem.allowRead sandbox.filesystem.allowWrite sandbox.filesystem.denyRead sandbox.filesystem.denyWrite sandbox.filesystem.ask
  sandbox.network.allowedDomains sandbox.network.deniedDomains sandbox.network.allowUnixSockets sandbox.network.allowMachLookup claudeMdExcludes`.trim().split(/\s+/));
/** Settings that start a program, beside `hooks`: the command itself, or an object that has it. */
export const RUN_SETTINGS: ReadonlySet<string> = new Set(['statusLine', 'fileSuggestion', 'apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'gcpAuthRefresh', 'otelHeadersHelper', 'customHeadersHelper', 'processWrapper']);
/** Told elsewhere in the statement, or of no meaning there. */
export const OTHER_SETTINGS: ReadonlySet<string> = new Set(['$schema', 'enabledPlugins', 'extraKnownMarketplaces', 'pluginConfigs', 'env', 'hooks']);

export function plainSetting(key: string, value: unknown): string | number | boolean | undefined {
  const form = PLAIN_SETTINGS.get(key);
  if (form === 'boolean') return typeof value === 'boolean' ? value : undefined;
  if (form === 'number') return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  return form === 'word' && typeof value === 'string' && WORD.test(value) ? (plainText(value) ?? undefined) : undefined;
}

// ── files ──

const KEY_FILES = /^(?:\.env(?!\.(?:example|sample|template)$)(?:\..+)?|\.netrc|\.npmrc|\.pypirc|id_(?:rsa|dsa|ecdsa|ed25519)|.*\.(?:pem|key|p12|pfx|jks|keystore|kdbx)|.*(?:credentials?|secrets?|tokens?)(?:\.(?:json|ya?ml|toml|txt|ini|env))?)$/i;
/** A file that by its name is there to hold a key. */
export const isKeyFile = (path: string): boolean => KEY_FILES.test(baseName(path));
/** The forms of a key that stand out in any text. A file's words may speak of tokens at length, so only these count in one. */
export const holdsKeyForm = (text: string): boolean => WHOLE_KEYS.test(text) || PRIVATE_KEY.test(text) || USER_WITH_PASSWORD.test(text);
/** What programs make beside a person's files, and never a difference. */
export const NOT_THE_PERSONS: ReadonlySet<string> = new Set(['node_modules', '__pycache__', '.git', '.DS_Store', '.venv', 'venv', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.trash']);
