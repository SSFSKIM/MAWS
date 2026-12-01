// The phone's binding's digest, written out (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md
// §Q1, M1's decisions; Y4): three questions with the canonical JSON `boundQuestion` makes of each and its SHA-256, both
// as literals computed apart from this code, so a change to `boundQuestion` or to the canonical form fails a test that
// names it. src/shared/sheet/bind.test.ts holds the machine side to them, and desk-web's host test (M5) the page.
import type { SheetQuestion } from '../../src/shared/sheet/model';

export interface BindVector {
  name: string;
  question: SheetQuestion;
  canonical: string;
  digest: string;
}

// The least: no header, no option, no context, no reference.
const least: SheetQuestion = { id: 'q1', revision: 1, asker: 'main', question: 'Ship it?', options: [], multiSelect: false, askedAt: '2026-11-30T09:00:00.000Z', callId: 'toolu_01Least', references: [], handle: 'q1' };

// Every optional field, and those the digest leaves out (`importedFrom`, `handle`, `queued`, a reference's `abs`, size,
// time, total lines and `changed`) set too.
const full: SheetQuestion = {
  id: 'q12',
  revision: 3,
  asker: { agentId: 'agent-7', name: 'Reviewer' },
  question: 'Which release train takes the fix?',
  header: 'Release',
  options: [{ label: 'Next train', description: 'Ships Thursday', preview: '```diff\n+ next\n```', recommended: true }, { label: 'Hotfix' }],
  multiSelect: true,
  context: 'From the release checklist.',
  askedAt: '2026-11-30T09:05:00.000Z',
  callId: 'toolu_01Full',
  importedFrom: { callId: 'toolu_01Earlier', index: 0 },
  references: [
    { kind: 'text', path: 'src/release.ts', abs: '/Users/me/work/proj/src/release.ts', sha256: 'a'.repeat(64), bytes: 1200, size: 1200, mtimeMs: 1764493200000, lines: [40, 80], startLine: 40, numLines: 41, totalLines: 200, changed: false },
    { kind: 'image', path: 'docs/train.png', abs: '/Users/me/work/proj/docs/train.png', sha256: 'b'.repeat(64), bytes: 300, size: 300, mtimeMs: 1764493200000, mediaType: 'image/png', changed: null },
  ],
  handle: 'q12@3',
  queued: { key: 'cli-00000012', kind: 'answer', picks: ['Hotfix'], text: '', images: [], revision: 3, by: 'cli' },
};

// Strings that JSON escapes (a quote, a backslash, a tab, a line break, a control character) and characters outside the
// Basic Multilingual Plane, which UTF-16 holds as pairs and UTF-8 as four bytes.
const escaped: SheetQuestion = {
  id: 'q3',
  revision: 2,
  asker: { agentId: 'agent-é', name: 'Réviseur \u{1F50E}' },
  question: 'Use "quotes", a \\ and a tab\there?\nSecond line \u{1F680} — \u{1D11E} \u0001 end',
  header: 'Émoji \u{1F600}',
  options: [{ label: 'Ja \u{1F44D}', description: '' }],
  multiSelect: false,
  context: '</script> & <b>',
  askedAt: '2026-11-30T09:10:00.000Z',
  callId: 'toolu_01Escape',
  references: [],
  handle: 'q3@2',
};

export const BIND_VECTORS: readonly BindVector[] = [
  {
    name: 'the least question',
    question: least,
    canonical: '{"askedAt":"2026-11-30T09:00:00.000Z","asker":"main","callId":"toolu_01Least","context":null,"header":null,"id":"q1","multiSelect":false,"options":[],"question":"Ship it?","references":[],"revision":1}',
    digest: 'caadb486f091d2a61dd73ba62041c22ca696fac8c009aeb99995a2592dba84b5',
  },
  {
    name: 'a question with every optional field',
    question: full,
    canonical:
      '{"askedAt":"2026-11-30T09:05:00.000Z","asker":{"agentId":"agent-7","name":"Reviewer"},"callId":"toolu_01Full","context":"From the release checklist.","header":"Release","id":"q12","multiSelect":true,"options":[{"description":"Ships Thursday","label":"Next train","preview":"```diff\\n+ next\\n```","recommended":true},{"description":null,"label":"Hotfix","preview":null,"recommended":false}],"question":"Which release train takes the fix?","references":[{"kind":"text","lines":[40,80],"mediaType":null,"numLines":41,"path":"src/release.ts","sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","startLine":40},{"kind":"image","lines":null,"mediaType":"image/png","numLines":null,"path":"docs/train.png","sha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","startLine":null}],"revision":3}',
    digest: '4dbc0290356aad9b884777cc616a61b3371889ff71100b7fe648d52024f9ddd9',
  },
  {
    name: 'a question whose strings need escaping and hold characters outside the BMP',
    question: escaped,
    canonical: String.raw`{"askedAt":"2026-11-30T09:10:00.000Z","asker":{"agentId":"agent-é","name":"Réviseur 🔎"},"callId":"toolu_01Escape","context":"</script> & <b>","header":"Émoji 😀","id":"q3","multiSelect":false,"options":[{"description":"","label":"Ja 👍","preview":null,"recommended":false}],"question":"Use \"quotes\", a \\ and a tab\there?\nSecond line 🚀 — 𝄞 \u0001 end","references":[],"revision":2}`,
    digest: '32f7ebf49c2f928d51472b84dc997c7e13ae047036941574b83bef0df9132335',
  },
];
