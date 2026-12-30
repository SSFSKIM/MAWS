// What may be said of a value in clear between two machines (RW10 G11, "Secrets"): a closed list of Claude Code's settings
// whose values are choices, and a reading of free text that takes whatever isn't plainly harmless for a possible key. A
// setting that isn't here is told by its name. The list follows code.claude.com/docs/en/settings-reference; that it lags
// costs a value on the page, never a secret.
import { isWebFetch } from '../engine/web-fetch';

const KEY_WORDS = /(?:authori[sz]ation|bearer|basic|passw(?:or)?d|passwd|secret|token|credential|api[-_ ]?key|access[-_ ]?key|private[-_ ]?key|session[-_ ]?id|cookie|signature)["']?\s*[:= ]\s*["']?[^\s"']/i;
const KEY_FORMS = /(?:^|[^A-Za-z0-9])(?:(?:sk|pk|rk|ghp|gho|ghs|ghu|ghr|github_pat|glpat|npm|pypi|xox[abeoprs]|hf)[-_]|AKIA|ASIA|AIza|ya29|eyJ)[A-Za-z0-9_-]{8,}/;
/** The same as they are given out, whole. A file's words may name a thing `sk-something`, so nothing less counts in one. */
const WHOLE_KEYS = new RegExp(`(?:^|[^A-Za-z0-9])(?:${[
  String.raw`sk-(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{20,}`, String.raw`(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}`, String.raw`gh[posur]_[A-Za-z0-9]{30,}`, String.raw`github_pat_\w{30,}`,
  String.raw`glpat-(?=[\w-]*\d)[\w-]{16,}`, String.raw`npm_[A-Za-z0-9]{30,}`, String.raw`pypi-[\w-]{40,}`, String.raw`xox[abeoprs]-(?=[\w-]*\d)[\w-]{16,}`, String.raw`hf_[A-Za-z0-9]{30,}`,
  String.raw`(?:AKIA|ASIA)[A-Z0-9]{16}`, String.raw`AIza[\w-]{30,}`, String.raw`ya29\.[\w-]{20,}`, String.raw`eyJ[\w-]{10,}\.[\w-]{10,}`,
].join('|')})`);
/** A name with its password in an address, not the bare name of `ssh://git@…`. */
// Start at the separator: searching for an unbounded scheme at every letter is quadratic in a long file.
const USER_WITH_PASSWORD = /:\/\/[^/\s?#:@]*:[^/\s?#@]+@/i;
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

/** A sentence a person wrote, or null: with an address in it only where that one may be said. */
export const plainWords = (text: string, max = 200): string | null => (/[?&][\w.-]+=/.test(text) || (text.match(/[a-z][a-z\d+.-]*:\/\/\S+/gi) ?? []).some((address) => !plainAddress(address.replace(/[^\w/]+$/, ''))) ? null : plainText(text, max));

/**
 * One entry of a list setting as it may be said, or null. It is made of parts that have no room for a key, whatever Claude
 * Code takes: of a command its program, and what that one is asked to do where the program is known to be asked so. `…`
 * stands for all that isn't said, so two entries may read alike and are told apart by their marks alone.
 */
export function plainEntry(key: string, entry: string): string | null {
  const said = key.startsWith('permissions.') && key !== 'permissions.additionalDirectories' ? saidRule(entry)
    : key === 'sandbox.excludedCommands' ? saidCommand(entry)
      : (key.endsWith('Domains') || key === 'sandbox.network.allowMachLookup' ? HOSTS : PATHS).test(entry) ? entry : null;
  return said === null ? null : plainText(said);
}
const HOSTS = /^(?:\*|(?:\*\.)?[\w-]+(?:\.[\w*-]+)*)(?::(?:\d{1,5}|\*))?$/;
const PATHS = /^[\p{L}\p{N} _.*/~@+,()-]+$/u;
/** Programs whose first word after them is always the name of what they do. */
const ASKED_BY_NAME: ReadonlySet<string> = new Set(`git gh glab npm pnpm yarn bun deno docker docker-compose podman cargo rustup go kubectl helm brew apt apt-get dnf uv pip pip3 pipx poetry
  conda terraform tofu aws gcloud az fly vercel wrangler systemctl launchctl swift dotnet tmux claude codex mise`.trim().split(/\s+/));
function saidCommand(command: string): string {
  const [program = '', asked = '', ...more] = command.trim().replace(/:\*$/, ' *').split(/\s+/);
  if (!/^[\w@.+~/*-]+$/.test(program)) return '…';
  const byName = ASKED_BY_NAME.has(baseName(program)) && /^[a-z][a-z-]{1,23}\*?$/.test(asked);
  const rest = byName || asked === '' ? more : [asked, ...more];
  const open = rest.at(-1) === '*';
  return [program, ...(byName ? [asked] : []), ...(rest.length > (open ? 1 : 0) ? ['…'] : []), ...(open ? ['*'] : [])].join(' ');
}
/** Tools whose brackets hold a path, or a skill or an agent by its name. */
const NAMES_ONE: ReadonlySet<string> = new Set(['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'NotebookRead', 'Glob', 'Grep', 'LS', 'Agent', 'Task', 'Skill', 'SlashCommand']);
/** `Tool`, `Tool(…)`: what is in the brackets by which tool it is. */
function saidRule(rule: string): string | null {
  const [, tool, what] = /^([\w*-]+)(?:\((.*)\))?$/s.exec(rule) ?? [];
  if (tool === undefined || what === undefined) return tool ?? null;
  if (tool === 'Bash' || tool === 'PowerShell') return `${tool}(${saidCommand(what)})`;
  const whole = isWebFetch(tool) ? what.startsWith('domain:') && HOSTS.test(what.slice('domain:'.length)) : NAMES_ONE.has(tool) && /^[\p{L}\p{N}_.*/~@+:-]+(?: \*)?$/u.test(what);
  return whole ? rule : `${tool}(…)`;
}

/** Where an address leads: its host, and nothing else of it. Null for one that isn't an address or takes its host from a variable. */
export function hostOf(address: string): string | null {
  if (!URL.canParse(address)) return null;
  const { protocol, host } = new URL(address);
  return /^(?:https?|wss?):$/.test(protocol) && host !== '' && !/[${}%]/.test(host) ? plainText(host, 256) : null;
}

/** An address whose every part may be said: no query, no fragment, nobody's name, no part that looks random. */
export const plainAddress = (address: string): boolean => hostOf(address) !== null && !new URL(address).username && !new URL(address).password && !/[?#]/.test(address) && plainText(address, 2048) !== null;

/** What by its name is a key, whatever its value looks like. */
const NAMED_KEY = /token|key|secret|pass|auth|cred|cookie|sign(?:ature|ing)|session|bearer|private|webhook|\b(?:pin|pat|otp|pwd|psk|jwt)\b/i;
/** Read in words: `device_pin` and `accessPin` have a `pin` in them. */
export const namesAKey = (name: string): boolean => NAMED_KEY.test(name.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[\W_]+/g, ' '));
/** Whether a program and what it is given may be said: every word, and none that is given for something called a key. A word with a space in it can be a line of its own (`sh -c '…'`), so only a path has one. */
export const plainCommand = (words: readonly string[]): boolean =>
  words.every((word, at) => {
    const own = /^-{0,2}([\w.-]+)=(?=.)/.exec(word)?.[1];
    const before = /^--?[A-Za-z]/.test(word) ? undefined : /^--?([A-Za-z][\w.-]*)$/.exec(words[at - 1] ?? '')?.[1];
    const addresses = [...(/^[a-z][a-z\d+.-]*:/i.test(word) ? [word] : []), ...(word.match(/[a-z][a-z\d+.-]*:\/\/[^\s"'<>]+/gi) ?? [])];
    const line = /\s/.test(word) && (before !== undefined || !/^(?:\/|~\/|[A-Za-z]:\\)[^"'`$;&|<>=]*$/.test(word) || /\s-/.test(word));
    return plainText(word) !== null && !line && !/[?&][\w.-]+=/.test(word) && addresses.every(plainAddress) && [own, before].every((name) => name === undefined || !namesAKey(name));
  });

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
  return /^[\w@.+-]+$/.test(name) ? plainText(name, 256) : null; // one word: a quoted line of a shell is no program
}

const INTERPRETER = /^(?:(?:ba|z|da|fi)?sh|node|tsx|python\d*(?:\.\d+)?|ruby|perl|php|osascript|pwsh)$/;
/**
 * The script below one of `folders` that a command runs: its first word, or the word right after an interpreter, whole and
 * as a plain path. `path` as it is written, `below` that in the folder. Whatever else a command holds, a shell's own line
 * among it, is for its mark alone.
 */
export function scriptOf(command: string, folders: readonly string[]): { path: string; below: string } | null {
  const [first, second, third] = (command.match(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g) ?? []).map((word) => word.replace(/["']/g, '').replace(/^\$(?:HOME|\{HOME\})(?=\/)/, '~'));
  const word = first === undefined ? undefined : INTERPRETER.test(baseName(first)) ? second : ['uv', 'bun', 'deno'].includes(baseName(first)) && second === 'run' ? third : first;
  const folder = folders.find((each) => word?.startsWith(`${each}/`));
  const below = folder === undefined ? '' : word!.slice(folder.length + 1);
  return /^[\p{L}\p{N}_.@+/-]+$/u.test(below) && !below.split('/').includes('..') && plainText(below, 1024) !== null ? { path: word!, below } : null;
}

/** A command must actually name this file as its script. Never a profile or credentials file. */
export function scriptPath(path: string): boolean {
  return /^[\p{L}\p{N}_.@+/-]+$/u.test(path) && path.split('/').every((part) => part !== '' && !part.startsWith('.')) &&
    !/^(?:settings(?:\.local)?\.json|CLAUDE\.md|managed-settings\.json)$/i.test(path) && plainText(path, 1024) !== null;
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
  diffTool externalEditorContext leftArrowOpensAgents permissionExplainerEnabled prStatusFooterEnabled respectGitignore workflowSizeGuideline showNotificationPreviews teammateDefaultModel`.trim().split(/\s+/));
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
