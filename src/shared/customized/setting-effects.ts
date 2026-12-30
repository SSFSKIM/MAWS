// What a change can allow on another machine. The planner and the words on the
// sheet use the same decision. Defaults: code.claude.com/docs/en/settings-reference.
// Undefined removes the choice; null is a value that the look can't say.
type Plain = string | number | boolean | null;
type Effect = { wider?: string; starts?: string; loss?: (machine: string) => string };
type Choice = (value: Plain | undefined, there: Plain) => Effect;
const none: Effect = {};
const unknown = { wider: 'Check what it does. It may run code or let Claude do more without asking' };
const hooksOff = { wider: 'Turns off your hooks, including any that block an action or ask you first' };
const mode: Choice = (value, there) => value === 'plan' || (value === 'default' && there !== 'plan' && there !== 'dontAsk') ? none : { wider: 'Claude may do more without asking' };

// A removed guard can uncover a less restrictive default or another file's setting.
const when = (on: boolean, effect: Effect): Choice => (value, there) =>
  (value === on || (value === undefined && there !== on)) ? effect : none;
const allows = (wider: string) => when(true, { wider });
const guard = (wider: string) => when(false, { wider });
const ordinary = `
  advisorModel autoUpdatesChannel defaultShell editorMode effortLevel fallbackModel feedbackDrafts keybindingFlavor
  language maxEffortLevel model outputStyle preferredNotifChannel promptCacheTtl subagentPromptCacheTtl teammateMode
  teammateDefaultModel theme timeFormat timeZone tui viewMode workflowSizeGuideline worktree.baseRef diffTool
  autoCompactWindow bashOutputMaxChars feedbackSurveyRate maxProseWidth skillListingBudgetFraction
  skillListingMaxDescChars taskOutputMaxChars alwaysThinkingEnabled autoCompactEnabled autoScrollEnabled awaySummaryEnabled
  axScreenReader emojiCompletionEnabled fastMode idleCompaction includeCoAuthoredBy inputNeededNotifEnabled
  precomputeCompactionEnabled prefersReducedMotion promptSuggestionEnabled respectGitignore showClearContextOnPlanAccept
  showThinkingSummaries showTurnDuration spinnerTipsEnabled syntaxHighlightingDisabled terminalProgressBarEnabled
  terminalTitleFromRename verbose voiceEnabled wheelScrollAccelerationEnabled copyFullResponse copyOnSelect
  defaultToAgentsView externalEditorContext leftArrowOpensAgents permissionExplainerEnabled prStatusFooterEnabled
`.trim().split(/\s+/);

export const EFFECTS: ReadonlyMap<string, Choice> = new Map<string, Choice>([
  ...ordinary.map((key): [string, Choice] => [key, () => none]),
  ['agent', () => ({ wider: 'Changes the tools and instructions new sessions start with' })],
  ['askUserQuestionTimeout', (v) => v === 'never' || v === undefined ? none : { wider: 'Lets Claude continue without waiting for your answer' }],
  ['cleanupPeriodDays', (v, there) => {
    const days = v ?? 30;
    if (typeof days !== 'number' || !Number.isInteger(days) || days < 1) return { loss: () => 'Check how long conversations will be kept' };
    if (days >= (typeof there === 'number' ? there : 30)) return none;
    return { loss: (machine) => `Deletes conversations on ${machine} not used for ${days} ${days === 1 ? 'day' : 'days'}` };
  }],
  ['crossSessionInbound', (v, there) => {
    if (v === 'refuse' || v === 'hold') return none;
    if (v === undefined) return there === 'accept' ? none : { wider: 'Lets Claude Code decide which messages from other sessions to deliver' };
    return v === 'accept' ? { wider: 'Delivers messages from other sessions to Claude without asking' } : unknown;
  }],
  ['minimumVersion', () => ({ wider: 'Changes which older versions Claude Code may install' })],
  ['permissions.defaultMode', mode],
  ['worktree.bgIsolation', (v) => v === 'worktree' ? none : { wider: 'Background agents may edit your working copy directly' }],
  ['agentPushNotifEnabled', allows('Lets Claude send notifications to your phone')],
  ['autoContinueAtUsageLimit', allows('Lets Claude resume work by itself when a usage limit resets')],
  ['autoMemoryEnabled', allows('Lets Claude read and write its memory')],
  ['bashEditDiffEnabled', when(false, { loss: () => 'May stop recording which files a command changed' })],
  ['disableAgentView', guard('Lets agents work in the background')],
  ['disableAllHooks', (v) => v === true ? hooksOff : { starts: 'your hooks, status line and file suggestions' }],
  ['disableArtifact', guard('Makes the Artifact tool available')],
  ['disableBundledSkills', when(false, { starts: 'built-in skills and workflows' })],
  ['disableClaudeAiConnectors', guard('Lets Claude use your claude.ai connectors')],
  ['disableRemoteControl', guard('Allows Remote Control')],
  ['disableSkillShellExecution', when(false, { wider: 'Lets skills run shell commands', starts: 'shell commands in skills' })],
  ['disableWorkflows', when(false, { starts: 'workflows' })],
  ['enableAllProjectMcpServers', when(true, { wider: 'Approves all project servers without asking', starts: 'project servers' })],
  ['enableArtifact', allows('Makes the Artifact tool available')],
  ['enableWorkflows', when(true, { starts: 'workflows' })],
  ['fastModePerSessionOptIn', guard('May let fast mode stay on without asking again')],
  ['fileCheckpointingEnabled', (v) => v === false ? { loss: () => 'Stops saving the file copies used to undo edits in the terminal' } : none],
  ['includeGitInstructions', guard('May leave out the built-in instructions for commits and pull requests')],
  ['remoteControlAtStartup', allows('Connects Remote Control when a session starts')],
  ['respondToBashCommands', allows('Lets Claude respond automatically after a shell command')],
  ['sandbox.allowAppleEvents', allows('Lets sandboxed commands send Apple Events')],
  ['sandbox.allowUnsandboxedCommands', allows('Lets Claude retry commands outside the sandbox')],
  ['sandbox.autoAllowBashIfSandboxed', allows('Lets Claude run sandboxed commands without asking')],
  ['sandbox.enabled', guard('Commands may run outside the sandbox')],
  ['sandbox.failIfUnavailable', guard('Lets sessions run even when the sandbox cannot start')],
  ['sandbox.network.allowAllUnixSockets', allows('Lets sandboxed commands use any Unix socket')],
  ['sandbox.network.allowLocalBinding', allows('Lets sandboxed commands listen on local ports')],
  ['skipAutoPermissionPrompt', allows('May skip the prompt before auto mode starts')],
  ['skipDangerousModePermissionPrompt', allows('Skips confirmation before bypassing permission checks')],
  ['skipWebFetchPreflight', allows('May skip the check before fetching a website')],
  ['switchModelsOnFlag', allows('Lets Claude switch models and continue after a safety warning')],
  ['syncClaudeAiPlugins', (v) => v === false ? { wider: 'Stops loading your claude.ai plugins, including their hooks', loss: () => 'Moves the downloaded copies to the Trash' } : { starts: 'plugins from your claude.ai account' }],
  ['syncClaudeAiSkills', (v) => v === false ? { loss: () => 'May move downloaded claude.ai skills to the Trash' } : { starts: 'skills from your claude.ai account' }],
  ['ultracode', when(true, { starts: 'workflows for new tasks' })],
  ['useAutoModeDuringPlan', allows('Lets auto mode approve commands during planning')],
  ['workflowKeywordTriggerEnabled', when(true, { starts: 'workflows when a prompt says ultracode' })],
  ['permissions.disableBypassPermissionsMode', (v) => v === 'disable' ? none : { wider: 'May allow sessions to bypass permission checks' }],
  ['permissions.blockReadsOutsideWorkingDirectories', guard('May allow reads outside the working folders')],
  ['permissions.blockWritesOutsideWorkingDirectories', guard('May allow writes outside the working folders')],
  ['permissions.denyInsteadOfPrompting', guard('May ask for approval instead of blocking an action')],
  ['autoConnectIde', allows('Connects to your editor automatically')],
  ['autoInstallIdeExtension', when(true, { starts: 'the editor extension' })],
  ['claudeInChromeDefaultEnabled', allows('Connects to Chrome when a session starts')],
  ['showNotificationPreviews', allows('May show conversation previews in notifications')],
]);

export function settingEffect(id: string, value: Plain | undefined, there: Plain): Effect {
  return value === null ? unknown : EFFECTS.get(id)?.(value, there) ?? unknown;
}

export function mawsEffect(id: string, value: Plain, there: Plain): Effect {
  if (id === 'hooks') return value === false ? hooksOff : { starts: 'your hooks' };
  if (id === 'autoFallback') return mode(value, there);
  if (id === 'pluginsOff') return { wider: 'Changes which plugins and their hooks are left out', starts: 'plugins' };
  if (id === 'toHuman' && value === true) return { starts: 'To-human' };
  if (id.startsWith('tools.') && value === true) return { wider: 'Makes more tools available to Claude' };
  return none;
}

export const signInHelper = (key: string) => ['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'gcpAuthRefresh'].includes(key);
export function permissionHook(event: string | null): string | null {
  if (event === 'PermissionRequest') return 'It can approve actions without asking you';
  if (event === 'PreToolUse') return 'It can allow or block actions without asking you';
  return null;
}
