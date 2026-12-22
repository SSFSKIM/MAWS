// What the engine offers a mod on the desktop surface, and what MAWS does with each (U1 of the mod client repair).
// interface.generated.json lists it from the engine's own types (scripts/mods-interface.mjs); interface.test.ts holds
// this table to that list, so whatever a new engine adds waits here for a decision: `drawn` (drawn, sent or answered) or
// left out, with the reason. The renderer reads the same table: a property it does not draw is said once per session in
// the log (SurfaceTree.tsx).
export type Verdict = 'drawn' | `left out: ${string}`;
type Table = Readonly<Record<string, Verdict>>;

const drawn = (names: string): Table => Object.fromEntries(names.split(/\s+/).filter(Boolean).map((name) => [name, 'drawn' as const]));
const out = (reason: string, names: string): Table => Object.fromEntries(names.split(/\s+/).filter(Boolean).map((name) => [name, `left out: ${reason}` as const]));
const TERMINAL = 'the terminal alone asks it';
// 2.1.337 cli.pretty.js:628350 takes it off every tree but a terminal's; d.ts BoxProps `overflowY` says the same.
const UNSENT = 'the engine takes it off a desktop’s tree before sending it, so Claude Desktop never has it either: the whole pane scrolls';
const ENGINE = 'the engine’s own work, which no surface raises or answers';
const LATER = (unit: string) => `it comes with ${unit} of the mod client repair`;

export const PLACES: Table = {
  ...drawn('AbovePrompt AskUserQuestion AssistantMessage CommandOutput Pane PromptHint SessionMode Spinner ToolGroup ToolResult ToolUse TurnDuration UserMessage'),
  ...out(LATER('U4'), 'AbovePromptList AgentRow BesidePrompt BesidePromptList CommandRow ContextMenu Placed'),
  ...out(LATER('U6'), 'Backdrop'),
  ...out(TERMINAL, 'CodeBlock Placeholder StatusLine Underlay UnderlayList Welcome'),
  ...out('a plugin draws there above the terminal’s dialog; MAWS’s own requests are its alone', 'Ask'),
  ...out('MAWS draws these lines itself', 'InfoNotice ToolProgress'),
};

export const PROPS: Readonly<Record<string, Table>> = {
  Box: {
    ...drawn('key hover position top left right bottom anchor display flexDirection flexGrow flexShrink flexWrap alignItems alignSelf justifyContent gap columnGap rowGap width height minWidth minHeight'),
    ...drawn('margin marginX marginY marginTop marginBottom marginLeft marginRight padding paddingX paddingY paddingTop paddingBottom paddingLeft paddingRight'),
    ...drawn('borderStyle borderColor borderDimColor backgroundColor overflow overflowX mono blur'),
    ...out(UNSENT, 'overflowY'),
  },
  Text: drawn('hover color backgroundColor dimColor size weight mono tabular bold italic underline strikethrough inverse dir wrap maxLines'),
  Button: { ...drawn('key label hotkey plain dimColor variant role autoFocus hover onPress'), ...out('a chord of the engine’s keymap, which MAWS has none of', 'action') },
  Input: drawn('key label placeholder value submitLabel rows autoFocus onInput onSubmit'),
  Select: drawn('key label options value autoFocus onSelect'),
  Link: drawn('href label'),
  Code: drawn('source language path startLine format wrap'),
  Markdown: drawn('key text dimColor onLinkPress pressableLinks'),
  Progress: drawn('label value max valueText color'),
  Svg: drawn('source alt width height isInteractive'),
  Image: { ...drawn('source columns rows alt'), ...out('it addresses a swap of the picture, the terminal’s alone', 'key') },
  Client: out(LATER('U5'), 'key module props width height flexGrow autoFocus'),
  Shader: out(LATER('U6'), 'module values'),
};

export const HOVER: Readonly<Record<string, Table>> = {
  Box: drawn('scope borderStyle borderColor borderDimColor backgroundColor display top left right bottom'),
  Text: drawn('scope color backgroundColor dimColor bold italic underline strikethrough inverse'),
};

/** The words a property is a choice of, and the names of colours and steps. */
export const VALUES: Readonly<Record<string, Table>> = {
  ThemeKey: drawn('text inverseText inactive subtle suggestion remember success error warning merged claude permission planMode autoAccept promptBorder bashBorder ide diffAdded diffRemoved diffAddedDimmed diffRemovedDimmed diffAddedWord diffRemovedWord'),
  Space: drawn('xs sm md lg xl'),
  'Box.position': drawn('relative absolute'),
  'Box.anchor': drawn('above'),
  'Box.flexDirection': drawn('row column row-reverse column-reverse'),
  'Box.flexWrap': drawn('nowrap wrap wrap-reverse'),
  'Box.alignItems': drawn('flex-start center flex-end stretch'),
  'Box.alignSelf': drawn('flex-start center flex-end auto'),
  'Box.justifyContent': drawn('flex-start center flex-end space-between space-around space-evenly'),
  'Box.overflow': drawn('visible hidden'),
  'Box.overflowX': drawn('visible scroll'),
  'Box.overflowY': out(UNSENT, 'scroll'),
  'Box.display': drawn('flex none'),
  'Text.size': drawn('caption footnote body heading title'),
  'Text.weight': drawn('regular medium semibold bold'),
  'Text.dir': drawn('ltr rtl'),
  'Text.wrap': drawn('wrap end middle truncate truncate-start truncate-middle truncate-end clip'),
  'Button.variant': drawn('primary secondary'),
  'Button.role': drawn('dismiss'),
  'Code.format': drawn('source diff'),
  'Code.wrap': drawn('wrap truncate-end'),
};

export const CALLS: Table = {
  ...drawn('$.ui.close $.ui.copy $.ui.focus $.ui.invalidate $.ui.log $.ui.open $.ui.panes $.ui.resolve $.ui.scroll $.ui.status $.ui.toast $.prompt.read $.prompt.fill $.prompt.suggest'),
  ...drawn('$.ui.ask'), // through the engine's own question, which MAWS's request card answers
  ...out(LATER('U2 and U4'), '$.ui.notify $.ui.cancelNotify $.ui.place $.ui.selection $.ui.view'),
  ...out(LATER('U6'), '$.theme.set $.theme.clear $.audio.play'),
  ...out('it swaps a picture or a cell grid in place, the terminal’s alone', '$.ui.blit'),
  ...out('it adds a line to the engine’s own dialog, which MAWS’s request card replaces', '$.ui.notice'),
  ...out(ENGINE, '$.ui.render $.prompt.compose $.prompt.media $.prompt.submit $.audio.speak'),
  ...out('the message box has no painted words of a mod’s', '$.prompt.paint'),
};

export const EVENTS: Table = {
  ...drawn('ui.render ui.press ui.input ui.select ui.focus ui.scroll prompt.fill prompt.suggest'),
  ...out(LATER('U4'), 'prompt.edit'),
  ...out(LATER('U5'), 'ui.message ui.fault'),
  ...out(LATER('U6'), 'ui.pointer'),
  ...out('the message box asks no mod for rows', 'prompt.autocomplete'),
  ...out(TERMINAL, 'ui.key ui.tip'),
  ...out(ENGINE, 'ui.offer ui.resolve prompt.attachment prompt.change prompt.compose prompt.context prompt.mention prompt.section prompt.submit'),
};
