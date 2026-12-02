// The React Compiler's coverage of the renderer (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M2): the
// render-count gate counts commits as the compiled build makes them, and the compiler skips a component or hook it
// refuses without failing the build, so a file that stops compiling would raise the counts with nothing to say why.
// Every file under src/renderer/src is compiled as the shipped build compiles it (test/support/react-compiler.ts, which
// test/react-compiler.test.ts shares), and the set of files where it refuses a function is held to the list below. A
// file that M3 to M7 touch on the streaming path is made to compile and leaves the list; the rest stay listed. A file
// that newly refuses fails here with the compiler's reasons.
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compilerEvents, refusalOf } from '../../../../test/support/react-compiler';

const RENDERER = resolve(__dirname, '..');

/** The renderer files, relative to src/renderer/src, in which the compiler refuses at least one function at this head. */
const REFUSING = [
  'artifacts/design-system/DeleteSystemSheet.tsx',
  'composer/Composer.tsx',
  'composer/editor/Editor.tsx',
  'composer/frame/ProjectRow.tsx',
  'composer/frame/add-directory.ts',
  'composer/queue/QueueList.tsx',
  'customize/discover/read.ts',
  'delivery/SendToSheet.tsx',
  'engine-surface/PaneTool.tsx',
  'engine-surface/focus.ts',
  'engine-surface/site.ts',
  'harness/Harness.tsx',
  'lane-a/view/keep-place.ts',
  'library/MakeSomethingNew.tsx',
  'library/Rows.tsx',
  'machines-add/RunSheet.tsx',
  'panel/summary/PushState.tsx',
  'projects/ProjectsView.tsx',
  'request-card/WaitingCard.tsx',
  'request-card/preview/SandboxedPreview.tsx',
  'request-card/variants/Notice.tsx',
  'resume/ResumeChooser.tsx',
  'resume/preview.ts',
  'sessions/CleanupDialog.tsx',
  'sessions/RemoteSetupSheet.tsx',
  'settings-tab/ArtifactsSection.tsx',
  'settings-tab/BrowserSection.tsx',
  'settings-tab/BudgetSettings.tsx',
  'settings-tab/EngineSection.tsx',
  'shell/floating.ts',
  'side/BtwResize.tsx',
  'side/BtwView.tsx',
  'sidebar/AddProject.tsx',
  'sidebar/FolderField.tsx',
  'sidebar/HoverCard.tsx',
  'sidebar/LocationSheets.tsx',
  'sidebar/ProjectLocations.tsx',
  'sidebar/QuickReply.tsx',
  'statusline/ModeMenu.tsx',
  'tools/agents/subagents/RelayComposer.tsx',
  'tools/artifacts/List.tsx',
  'tools/artifacts/viewers/frames/HtmlFrame.tsx',
  'tools/code/files/FilesTool.tsx',
  'tools/code/review/FileBody.tsx',
  'tools/code/review/review-store.ts',
  'tools/code/viewer/FileViewer.tsx',
  'tools/dashboard/FileSources.tsx',
  'tools/document/DocumentPanel.tsx',
  'tools/document/comments.tsx',
  'tools/scm/PullRequestPart.tsx',
  'tools/session-info/SessionInfoView.tsx',
  'transcript/surface/Rows.tsx',
  'transcript/surface/Tools.tsx',
  'transcript/view/Transcript.tsx',
  'transcript/view/rows/AnswerActions.tsx',
  'transcript/view/rows/Divider.tsx',
  'transcript/view/rows/PeerComposer.tsx',
  'transcript/view/rows/Subagent.tsx',
  'transcript/view/rows/parts.tsx',
  'transcript/view/waiting-view.tsx',
  'usage/controls.ts',
  'widgets/ModelSelector.tsx',
  'widgets/RewindWidget.tsx',
  'widgets/skills/SkillsLibrary.tsx',
];

// The files the build compiles: every module but the suites, their support and declarations. Each is parsed, since the
// compiler takes a function by its name or by a directive (`'use memo'`), whatever the file's extension.
const sources = (): string[] =>
  readdirSync(RENDERER, { recursive: true, encoding: 'utf8' })
    .map((file) => file.split('\\').join('/'))
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$|\.d\.ts$|(^|\/)test-support\//.test(file))
    .sort();

/** The compiler's refusals in one file, each once. */
const refusals = (file: string): string[] => [...new Set(compilerEvents(join('src/renderer/src', file)).flatMap((event) => refusalOf(event) ?? []))];

describe('the React Compiler compiles the renderer (perf-under-load M2)', () => {
  it('refuses a function only in the files listed, and in each of them', () => {
    const refusing = new Map(sources().flatMap((file) => {
      const reasons = refusals(file);
      return reasons.length > 0 ? [[file, reasons] as const] : [];
    }));
    // a file that newly refuses, with why; a listed file that compiles whole now leaves the list
    expect({
      newlyRefusing: Object.fromEntries([...refusing].filter(([file]) => !REFUSING.includes(file))),
      compilingWhole: REFUSING.filter((file) => !refusing.has(file)),
    }).toEqual({ newlyRefusing: {}, compilingWhole: [] });
  }, 300_000);
});
