// The React Compiler as the shipped renderer build runs it (test/support/react-compiler.ts). The compiler skips a function
// it refuses without failing the build, so a component can ship uncompiled unnoticed; each file listed here compiles
// every component and hook it holds (L255).
import { describe, expect, it } from 'vitest';
import { compilerEvents, refusalOf } from './support/react-compiler';

/** Each file, and the components it must compile (besides its other functions refusing none). */
const FILES: Record<string, string[]> = {
  'src/artifacts/slides/editor/present/Presentation.tsx': ['Presentation'],
  'src/renderer/src/tools/presentation/DeckBody.tsx': ['DeckBody'],
  'src/artifacts/slides/editor/Filmstrip.tsx': ['Filmstrip'],
  'src/artifacts/design/editor/BoardList.tsx': ['BoardList'],
  'src/artifacts/comments/ThreadPopover.tsx': ['ThreadPopover'], // P4-B2 M5
  'src/artifacts/slides/editor/comments/PinPopover.tsx': ['PinPopover', 'Open'], // P4-B2 M5
  'src/artifacts/slides/editor/comments/Pins.tsx': ['CommentPins', 'Pins', 'PinButton'], // P4-B2 M5
  'src/artifacts/slides/editor/TextBox.tsx': ['TextBox', 'MarkBar'], // P4-B2 M1
  'src/artifacts/slides/editor/transform/Overlay.tsx': ['Overlay'], // P4-B2 M1
  'src/artifacts/slides/editor/Inspector.tsx': ['Inspector'], // P4-B2 M4 (D13)
  'src/artifacts/slides/editor/inspector/fields.tsx': ['NumberField', 'ColourField', 'SelectField', 'TextField'], // P4-B2 M4 (D13); SelectField compiled since (tracker row 212)
  'src/artifacts/slides/editor/DeckEditor.tsx': ['DeckEditor'], // P4-B2 M4 (D14)
  'src/artifacts/design/editor/DesignWorkbench.tsx': ['DesignWorkbench'], // P4-B2 M4 (D14)
  'src/artifacts/slides/editor/Stage.tsx': ['Stage'], // P4-B2 M4 (D14, D15)
  'src/artifacts/design/editor/World.tsx': ['World', 'Board'], // P4-B2 M4 (D13, D15)
  'src/artifacts/slides/editor/provisional/layers.tsx': ['useDeckProvisional', 'useWrittenOrder', 'useProvisionalZoom', 'SlideLayer', 'ThumbnailLayer', 'NewSlideEntry'], // P4-A2 G2.3, G2.4
  'src/artifacts/design/editor/provisional.tsx': ['useBoardWritten', 'useWorldZoom', 'ProvisionalBoards', 'NewBoard'], // P4-A2 G2.4
};

describe('the React Compiler compiles the renderer files listed', () => {
  for (const [file, components] of Object.entries(FILES))
    it(file, () => {
      const events = compilerEvents(file);
      expect(events.filter((event) => event.kind !== 'CompileSuccess').map((event) => refusalOf(event) ?? event.kind)).toEqual([]);
      const compiled = events.flatMap((event) => (event.kind === 'CompileSuccess' && event.fnName ? [event.fnName] : []));
      expect(compiled).toEqual(expect.arrayContaining(components));
    });
});
