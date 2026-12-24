// Ticket 733a, the branch's review (finding 1; docs/doperpowers/plans/2026-11-17-ticket-733a-composed-forms.md, Design 5):
// an edit's text goes back into the composer by one helper, `handBackEdit`, which hands it over as its form's reader says
// (`composedPrefill`), as a Send from the bubble sends it, and by no other way. This guard reads the renderer's source:
// every file that names the composer's raw setter, `prefillComposer`, is listed with what it hands the composer, so a new
// place that puts text back into the composer is classified before it can skip the helper. A comment on a line of its own
// is not read. What a file reaches by a computed name is outside what a reading of the text can see.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPOSITORY = join(__dirname, '../../../..');
const RENDERER = join(REPOSITORY, 'src/renderer/src');

// Every product file of the renderer that names the raw setter, and what it hands the composer
const SETTER_FILES: Record<string, string> = {
  'src/renderer/src/stores/composer.ts': 'the setter itself, and `clearComposer`, an empty prefill',
  'src/renderer/src/composer/index.tsx': 'the composer’s public surface, which re-exports it',
  'src/renderer/src/composer/hand-back.ts': 'the helper: an edit, as its form’s reader says (`composedPrefill`)',
  'src/renderer/src/customize/skill-actions.ts': 'a new chat’s first message for "New skill…" (UX wave U11, merged after this guard): a fixed sentence, skill-creator’s invocation matched by its exact name, and the skills folder under the configuration home the engine reports; no stored row',
  'src/renderer/src/library/MakeSomethingNew.tsx': 'the words the person chose in the dialog; no stored row',
  'src/renderer/src/projects/start.ts': 'the words typed in the field under a project’s list, for a chat it opens or one whose start was refused; no stored row',
  'src/renderer/src/sessions/connect.ts': 'a first message a card or a failed start hands back, the composer’s own draft as it serialised it; no stored row',
  'src/renderer/src/widgets/MemoryWidget.tsx': 'the memory mode’s mark; no stored row',
  'src/renderer/src/widgets/RewindWidget.tsx': 'the engine’s text for the message rewound to, which holds no frame: the documented exclusion (the tech-debt tracker’s row 970, board ticket 740)',
};

type Source = { file: string; text: string };

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return files(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
// A file's code: the comments that stand on lines of their own taken out (one after code on its line is read, which can
// only list a file more)
const codeOf = (text: string) => text.replace(/^\s*\/\*[\s\S]*?\*\//gm, '').replace(/^\s*\/\/.*$/gm, '');
const scan = (): Source[] => files(RENDERER).map((path) => ({ file: relative(REPOSITORY, path).split(sep).join('/'), text: codeOf(readFileSync(path, 'utf8')) }));

// What the list does not account for: a file naming the setter that it does not hold, a listed file that no longer names it
function unlisted(sources: readonly Source[]): string[] {
  const naming = new Set(sources.filter(({ text }) => /\bprefillComposer\b/.test(text)).map(({ file }) => file));
  return [...[...naming].filter((file) => !(file in SETTER_FILES)).map((file) => `${file}: names the composer’s raw setter, and is not listed`), ...Object.keys(SETTER_FILES).filter((file) => !naming.has(file)).map((file) => `${file}: listed, but no longer names the setter`)];
}

describe('an edit goes back into the composer by one helper (ticket 733a, the branch’s review)', () => {
  it('every file that names the composer’s raw setter is listed with what it hands the composer; the resubmit seam is not among them', () => {
    const sources = scan();
    expect(unlisted(sources)).toEqual([]);
    expect(sources.find(({ file }) => file === 'src/renderer/src/composer/resubmit-seam.ts')?.text).not.toMatch(/\bprefillComposer\b/);
  });
});

// The architect's ruling on history recall (2026-11-17): the guard is built from the callers. Every product module of the
// renderer that reads a stored row's text, by `typedFromRowText`, `rowPrefill` or the bubble's `editPrefill` (gone), or by
// any successor of them, is found by scanning: a successor is a definition, in a module that defines a reading, whose body
// names a reading (to a fixed point), so a new wrapper is a reading too; a module that takes such a module whole (a
// namespace import or re-export, a wildcard re-export, a dynamic import, a require) reads every one of them. A reading
// outside the modules that define one fails the guard unless excluded below; the helpers are what any module may call.
const READING_ROOTS = ['typedFromRowText', 'rowPrefill', 'editPrefill'];
const HELPERS = new Set(['composedPrefill', 'storedRowPrefill', 'handBackEdit']);
// The modules that define a reading, and why each may
const DEFINING: Record<string, string> = {
  'src/renderer/src/composer/composed-prefill.ts': 'the helper: a stored row read back as its form’s reader says',
  'src/renderer/src/composer/hand-back.ts': 'the helper’s way into the composer',
  'src/renderer/src/composer/editor/recall.ts': 'defines `typedFromRowText`; loads only the prefill it is handed',
  'src/renderer/src/composer/edit-prefill.ts': 'defines `rowPrefill`, the row’s raw reading; loads nothing',
};
// The readings outside them that put nothing of a stored row into the composer as typed, one reason each
const EXCLUDED: Record<string, string> = {
  'src/renderer/src/widgets/RewindWidget.tsx': 'the engine’s text for the message rewound to, which holds no frame: the documented exclusion (the tech-debt tracker’s row 970, board ticket 740)',
  'src/renderer/src/composer/resubmit-seam.ts': 'opens the bubble’s own editor, not the composer: the edit goes out through `composedPrefill` and back through `handBackEdit`',
  'src/renderer/src/composer/queue/entry-text.ts': 'reads a queued entry’s wire text, no stored row: the stack’s line prefills nothing, and the take-back (`entryDoc`) turns every segment into an atom',
};

const DEFINITION = /^(?:export\s+)?(?:async\s+)?(?:function\*?\s+([\w$]+)|(?:const|let)\s+([\w$]+)\s*[=:])/gm;
const names = (text: string, set: ReadonlySet<string>) => [...set].some((name) => new RegExp(`\\b${name.replace(/\$/g, '\\$')}\\b`).test(text));
// The readings: the roots, and every definition of a defining module whose body names one, to a fixed point
function readings(sources: readonly Source[]): Set<string> {
  const found = new Set(READING_ROOTS);
  const definitions = sources
    .filter(({ file }) => file in DEFINING)
    .flatMap(({ text }) => {
      const starts = [...text.matchAll(DEFINITION)];
      return starts.map((match, i) => ({ name: (match[1] ?? match[2])!, body: text.slice(match.index + match[0].length, starts[i + 1]?.index ?? text.length) }));
    });
  for (let grew = true; grew; ) {
    grew = false;
    for (const { name, body } of definitions)
      if (!found.has(name) && !HELPERS.has(name) && names(body, found)) {
        found.add(name);
        grew = true;
      }
  }
  return found;
}
const WHOLE = /(?:\bimport\s*\*\s*as\s+[\w$]+\s+from|\bexport\s*\*\s*(?:as\s+[\w$]+\s+)?from|\bimport\s*\(|\brequire\s*\()\s*(['"`])([^'"`]+)\1/g;
const moduleOf = (file: string, specifier: string) => (specifier.startsWith('.') ? relative(REPOSITORY, resolve(join(REPOSITORY, dirname(file)), specifier)).split(sep).join('/').replace(/\.[cm]?[jt]sx?$/, '') : specifier);
// The modules that read a stored row's text, outside the ones that define a reading
function readers(sources: readonly Source[]): string[] {
  const found = readings(sources);
  const defining = new Set(Object.keys(DEFINING).map((file) => file.replace(/\.tsx?$/, '')));
  return sources
    .filter(({ file }) => !(file in DEFINING))
    .filter(({ file, text }) => names(text, found) || [...text.matchAll(WHOLE)].some((match) => defining.has(moduleOf(file, match[2]!))))
    .map(({ file }) => file)
    .sort();
}
const unexcluded = (sources: readonly Source[]) => {
  const found = readers(sources);
  return [...found.filter((file) => !(file in EXCLUDED)).map((file) => `${file}: reads a stored row’s text, outside the helper`), ...Object.keys(EXCLUDED).filter((file) => !found.includes(file)).map((file) => `${file}: excluded, but no longer reads a stored row’s text`)];
};

describe('a stored row’s text goes back into the composer only through the helper (ticket 733a, the architect’s ruling on history recall)', () => {
  it('every module that reads a stored row’s text, by a reading or a successor of one, is the helper, a module that defines a reading, or excluded with its reason', () => {
    expect(unexcluded(scan())).toEqual([]);
  });
});
