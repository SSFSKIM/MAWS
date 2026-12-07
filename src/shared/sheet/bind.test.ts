// The phone's binding (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q1, V6
// to V8; Y4): the digest against vectors written out apart from this code, what it covers and what it leaves out, and
// the machine side's check, row by row of §Q1's table.
import { canonicalize } from 'org-protocol';
import { describe, expect, it } from 'vitest';
import { BIND_VECTORS } from '../../../test/support/sheet-bind-vectors';
import { BOUND_REFUSED, SheetBoundSchema, boundQuestion, checkBound, questionDigest, type SheetBound } from './bind';
import { cardsItems, SheetCardsBodySchema } from './cards';
import { SheetAskerSchema, SheetOptionSchema, SheetQuestionSchema, SheetReferenceSchema, SheetStateSchema, type SheetLine, type SheetModel, type SheetQuestion } from './model';
import { modelOf } from './read';
import { cutPages, modelOfView, NEUTRAL_DOOR, takePage, type HeldPages, type SheetViewPage, type SheetViewWhole } from './view';

const AT = '2026-11-30T10:00:00.000Z';
const FULL = BIND_VECTORS[1]!.question;

describe('the digest (V6)', () => {
  for (const vector of BIND_VECTORS) {
    it(`is the written-out canonical JSON and SHA-256 of ${vector.name}`, async () => {
      expect(canonicalize(boundQuestion(vector.question))).toBe(vector.canonical);
      expect(await questionDigest(vector.question)).toBe(vector.digest);
    });
  }

  it('stays the same when what moves without the question changing moves: queued, the handle, a reference’s changed', async () => {
    const digest = await questionDigest(FULL);
    const moved: SheetQuestion = {
      ...FULL,
      handle: 'q12',
      queued: undefined,
      importedFrom: undefined,
      references: FULL.references.map((reference) => ({ ...reference, changed: true, abs: '/Users/me/elsewhere/file', mtimeMs: 1, size: 7, bytes: 7, totalLines: 9 })),
    };
    expect(await questionDigest(moved)).toBe(digest);
  });

  it('moves with each field the person reads and each reference’s identity', async () => {
    const digest = await questionDigest(FULL);
    const option = FULL.options[0]!;
    const [text, image] = FULL.references as [Extract<SheetQuestion['references'][number], { kind: 'text' }>, SheetQuestion['references'][number]];
    const changes: [string, SheetQuestion][] = [
      ['id', { ...FULL, id: 'q13' }],
      ['revision', { ...FULL, revision: 4 }],
      ['asker', { ...FULL, asker: 'main' }],
      ['asker name', { ...FULL, asker: { agentId: 'agent-7', name: 'Writer' } }],
      ['question', { ...FULL, question: 'Which train?' }],
      ['header', { ...FULL, header: 'Train' }],
      ['header absent', { ...FULL, header: undefined }],
      ['option label', { ...FULL, options: [{ ...option, label: 'Next' }, FULL.options[1]!] }],
      ['option description', { ...FULL, options: [{ ...option, description: 'Ships Friday' }, FULL.options[1]!] }],
      ['option preview', { ...FULL, options: [{ ...option, preview: 'other' }, FULL.options[1]!] }],
      ['option recommended', { ...FULL, options: [{ ...option, recommended: false }, FULL.options[1]!] }],
      ['option order', { ...FULL, options: [FULL.options[1]!, option] }],
      ['multiSelect', { ...FULL, multiSelect: false }],
      ['context', { ...FULL, context: 'From elsewhere.' }],
      ['askedAt', { ...FULL, askedAt: AT }],
      ['callId', { ...FULL, callId: 'toolu_01Other' }],
      ['reference hash', { ...FULL, references: [{ ...text, sha256: 'c'.repeat(64) }, image!] }],
      ['reference path', { ...FULL, references: [{ ...text, path: 'src/other.ts' }, image!] }],
      ['reference lines', { ...FULL, references: [{ ...text, lines: [41, 80] }, image!] }],
      ['reference start line', { ...FULL, references: [{ ...text, startLine: 41 }, image!] }],
      ['reference line count', { ...FULL, references: [{ ...text, numLines: 40 }, image!] }],
      ['reference media type', { ...FULL, references: [text, { ...image!, mediaType: 'image/jpeg' }] }],
      ['a reference gone', { ...FULL, references: [text] }],
    ];
    const digests = await Promise.all(changes.map(async ([name, changed]) => [name, await questionDigest(changed)] as const));
    for (const [name, moved] of digests) expect(moved, name).not.toBe(digest);
  });

  it('tells an absent option description from an empty one, and two references of the same bytes by their path or lines', async () => {
    const base: SheetQuestion = { ...BIND_VECTORS[0]!.question, options: [{ label: 'Yes' }] };
    expect(await questionDigest({ ...base, options: [{ label: 'Yes', description: '' }] })).not.toBe(await questionDigest(base));
    const text = FULL.references[0]!;
    const one = await questionDigest({ ...base, references: [text] });
    expect(await questionDigest({ ...base, references: [{ ...text, path: 'src/copy-of-release.ts' }] })).not.toBe(one);
    expect(await questionDigest({ ...base, references: [{ ...text, lines: undefined }] })).not.toBe(one);
  });
});

// A model as the record's reader would give it: q1 open at revision 2; q2 open with an answer queued on it; q4 hidden by
// a queued dismissal; q0 closed, its answer's key with a verdict; and a queued retraction of a key the record never saw.
const q1: SheetQuestion = { ...BIND_VECTORS[0]!.question, id: 'q1', revision: 2, question: 'Ship it now?', handle: 'q1@2' };
const q2: SheetQuestion = {
  ...BIND_VECTORS[0]!.question,
  id: 'q2',
  question: 'Which train?',
  handle: 'q2',
  options: [{ label: 'Next' }, { label: 'Hotfix' }],
  queued: { key: 'cli-queued-a2', kind: 'answer', picks: ['Next'], text: '', images: [], revision: 1, by: 'cli', at: AT },
};
const MODEL: SheetModel = {
  v: 1,
  session: '5eed0000-0000-4000-8000-0000000c6301',
  seq: 4,
  open: [q1, q2],
  hidden: [{ id: 'q4', key: 'cli-queued-d4' }],
  sent: [
    { key: 'cli-done-0000', state: 'accepted', verdict: 'applied', kind: 'answer', at: AT, id: 'q0' },
    { key: 'cli-queued-a2', state: 'queued', kind: 'answer', id: 'q2' },
    { key: 'cli-queued-d4', state: 'queued', kind: 'dismiss', id: 'q4' },
    { key: 'cli-queued-r9', state: 'queued', kind: 'retract', target: 'cli-never-seen' },
  ],
  pending: [],
  closed: { q0: { how: 'answered', at: AT, revision: 1, asker: 'main', receipt: 'Yes', places: [1] } },
};

const answer = (key: string, id: string, revision: number, more: Partial<SheetLine> = {}): SheetLine => ({ v: 1, key, kind: 'answer', id, revision, picks: ['Yes'], by: 'desk', ...more });
const dismiss = (key: string, id: string): SheetLine => ({ v: 1, key, kind: 'dismiss', id, by: 'desk' });
const retract = (key: string, target: string): SheetLine => ({ v: 1, key, kind: 'retract', target, by: 'desk' });
async function boundOf(key: string, question: SheetQuestion, over: Partial<SheetBound> = {}): Promise<SheetBound> {
  return { key, id: question.id, revision: question.revision, digest: await questionDigest(question), ...over };
}

describe('the machine side’s check (V8, §Q1’s table)', () => {
  it('admits an answer and a dismissal bound to the question open now, and a retraction of a queued answer or dismissal', async () => {
    expect(await checkBound(MODEL, [answer('desk-a001', 'q1', 2)], [await boundOf('desk-a001', q1)])).toBeNull();
    expect(await checkBound(MODEL, [dismiss('desk-d001', 'q1')], [await boundOf('desk-d001', q1)])).toBeNull();
    expect(await checkBound(MODEL, [answer('desk-a002', 'q2', 1)], [await boundOf('desk-a002', q2)]), 'a question with an answer queued on it is open').toBeNull();
    expect(await checkBound(MODEL, [retract('desk-r002', 'cli-queued-a2'), answer('desk-a002', 'q2', 1)], [await boundOf('desk-a002', q2)]), 'an edit of the queued answer').toBeNull();
    expect(await checkBound(MODEL, [retract('desk-r004', 'cli-queued-d4')], []), 'Take back of a dismissal').toBeNull();
    expect(await checkBound(MODEL, [answer('desk-a001', 'q1', 2), dismiss('desk-d002', 'q2')], [await boundOf('desk-a001', q1), await boundOf('desk-d002', q2)]), 'two lines, two entries').toBeNull();
  });

  it('refuses an answer or a dismissal that does not match the question open now', async () => {
    const refusals: [string, SheetLine[], SheetBound[]][] = [
      ['a revision behind', [answer('desk-a001', 'q1', 1)], [await boundOf('desk-a001', q1, { revision: 1 })]],
      ['a dismissal bound at a revision behind', [dismiss('desk-d001', 'q1')], [await boundOf('desk-d001', q1, { revision: 1 })]],
      ['an answer at another revision than its entry', [answer('desk-a001', 'q1', 1)], [await boundOf('desk-a001', q1)]],
      ['a digest off', [answer('desk-a001', 'q1', 2)], [await boundOf('desk-a001', q1, { digest: '0'.repeat(64) })]],
      ['a digest of the question as it was worded before', [answer('desk-a001', 'q1', 2)], [await boundOf('desk-a001', { ...q1, question: 'Ship it?' })]],
      ['an entry naming another question', [answer('desk-a001', 'q1', 2)], [await boundOf('desk-a001', q2, { revision: 2 })]],
      ['a question hidden by a queued dismissal', [answer('desk-a004', 'q4', 1)], [{ key: 'desk-a004', id: 'q4', revision: 1, digest: 'd'.repeat(64) }]],
      ['a question closed', [dismiss('desk-d000', 'q0')], [{ key: 'desk-d000', id: 'q0', revision: 1, digest: 'd'.repeat(64) }]],
      ['a bound entry missing', [answer('desk-a001', 'q1', 2)], []],
      ['two entries for one key', [answer('desk-a001', 'q1', 2)], [await boundOf('desk-a001', q1), await boundOf('desk-a001', q1)]],
      ['an entry naming no line', [answer('desk-a001', 'q1', 2)], [await boundOf('desk-a001', q1), await boundOf('desk-xxxx', q2)]],
      ['an entry naming a retraction', [retract('desk-r002', 'cli-queued-a2')], [await boundOf('desk-r002', q2)]],
      ['an answer line with an image', [answer('desk-a001', 'q1', 2, { images: ['uploads/sketch.png'] })], [await boundOf('desk-a001', q1)]],
    ];
    for (const [name, lines, bound] of refusals) expect(await checkBound(MODEL, lines, bound), name).toBe(BOUND_REFUSED);
  });

  it('refuses a retraction of anything but a queued answer or dismissal', async () => {
    expect(await checkBound(MODEL, [retract('desk-r000', 'cli-done-0000')], []), 'a key with a verdict').toBe(BOUND_REFUSED);
    expect(await checkBound(MODEL, [retract('desk-r000', 'desk-unknown')], []), 'a key the record does not hold').toBe(BOUND_REFUSED);
    expect(await checkBound(MODEL, [retract('desk-r000', 'cli-queued-r9')], []), 'a queued retraction').toBe(BOUND_REFUSED);
    expect(await checkBound(MODEL, [{ ...retract('desk-r002', 'cli-queued-a2'), images: ['uploads/sketch.png'] }], []), 'a retraction of a queued answer that names an image').toBe(BOUND_REFUSED);
    expect(await checkBound(MODEL, [{ ...dismiss('desk-d001', 'q1'), images: ['uploads/sketch.png'] }], [await boundOf('desk-d001', q1)]), 'a bound dismissal that names an image').toBe(BOUND_REFUSED);
  });

  it('passes a line whose key the record knows unchecked, and one bad line beside it still refuses the act', async () => {
    const known = [answer('cli-done-0000', 'q0', 1), retract('cli-queued-r9', 'cli-never-seen'), dismiss('cli-queued-a2', 'q9')];
    expect(await checkBound(MODEL, known, []), 'every key known: answered with its fate').toBeNull();
    expect(await checkBound(MODEL, [answer('desk-a001', 'q1', 2), answer('cli-done-0000', 'q0', 1)], [await boundOf('desk-a001', q1), { key: 'cli-done-0000', id: 'q0', revision: 1, digest: 'd'.repeat(64) }]), 'a resend with the bound it was first sent with').toBeNull();
    expect(await checkBound(MODEL, [...known, answer('desk-a001', 'q1', 1)], [await boundOf('desk-a001', q1, { revision: 1 })])).toBe(BOUND_REFUSED);
  });

  it('refuses every act where no model was read', async () => {
    expect(await checkBound(null, [retract('desk-r002', 'cli-queued-a2')], [])).toBe(BOUND_REFUSED);
    expect(await checkBound(null, [], [])).toBe(BOUND_REFUSED);
  });

  it('takes a bound entry only in its own shape', async () => {
    const entry = await boundOf('desk-a001', q1);
    expect(SheetBoundSchema.safeParse(entry).success).toBe(true);
    for (const bad of [{ ...entry, digest: 'A'.repeat(64) }, { ...entry, revision: 0 }, { ...entry, id: 'x1' }, { ...entry, key: 'short' }, { ...entry, extra: 1 }]) expect(SheetBoundSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
});

// The C6 recomposition (B-F4): the hosted store's H4, the set's C10 and the parent's C9 all rely on the digest. A field
// added to a question, an option or a reference must be classed here as hashed by `boundQuestion` or deliberately left
// out, and the class must be true of `boundQuestion`. From C10 the digest's definition is the set's, so a change to what
// it covers is a second definition under a new member of the bound (X1), never an edit of this one.
describe('what the digest covers, field by field', () => {
  type Class = 'hashed' | 'left out';
  const QUESTION: Record<string, Class> = {
    id: 'hashed',
    revision: 'hashed',
    asker: 'hashed',
    question: 'hashed',
    header: 'hashed',
    options: 'hashed',
    multiSelect: 'hashed',
    context: 'hashed',
    askedAt: 'hashed',
    callId: 'hashed',
    references: 'hashed',
    importedFrom: 'left out', // where an imported question came from: not what the person reads
    handle: 'left out', // the model's own name for it
    queued: 'left out', // moves with no change to the question
    videos: 'left out', // the set's version 6 (§S7): a question's digest is the same with its videos as without
  };
  const OPTION: Record<string, Class> = { label: 'hashed', description: 'hashed', preview: 'hashed', recommended: 'hashed' };
  const AGENT: Record<string, Class> = { agentId: 'hashed', name: 'hashed' };
  const REFERENCE: Record<string, Class> = {
    kind: 'hashed',
    path: 'hashed',
    sha256: 'hashed',
    lines: 'hashed',
    startLine: 'hashed',
    numLines: 'hashed',
    mediaType: 'hashed',
    abs: 'left out', // where the file is on the machine
    bytes: 'left out', // facts of the file, not of what the viewer shows
    size: 'left out',
    mtimeMs: 'left out',
    totalLines: 'left out',
    changed: 'left out', // moves when the file does
  };
  const hashed = (fields: Record<string, Class>) => Object.keys(fields).filter((field) => fields[field] === 'hashed').sort();
  const keys = (value: unknown) => Object.keys(value as object).sort();

  it('classes every field the schemas hold', () => {
    expect(keys(SheetQuestionSchema.shape)).toEqual(keys(QUESTION));
    expect(keys(SheetOptionSchema.shape)).toEqual(keys(OPTION));
    const agent = SheetAskerSchema.options[1];
    expect(keys(agent.shape)).toEqual(keys(AGENT));
    expect(SheetReferenceSchema.options.length).toBeGreaterThan(0);
    for (const [n, variant] of SheetReferenceSchema.options.entries()) expect(keys(variant.shape), `reference variant ${n}`).toEqual(keys(REFERENCE));
  });

  it('hashes exactly the fields classed hashed', () => {
    const bound = boundQuestion(FULL) as { options: unknown[]; asker: unknown; references: unknown[] };
    expect(keys(bound)).toEqual(hashed(QUESTION));
    expect(keys(bound.asker)).toEqual(hashed(AGENT));
    expect(bound.options.length).toBeGreaterThan(0);
    for (const option of bound.options) expect(keys(option)).toEqual(hashed(OPTION));
    expect(bound.references.length).toBeGreaterThan(0);
    for (const reference of bound.references) expect(keys(reference)).toEqual(hashed(REFERENCE));
  });
});

// B-F4: the phone binds a question by the digest it takes of the question as its page shows it, and the machine checks
// that digest against the question in its record. So the question must come through the phone's whole path unchanged
// in every hashed field. The hosted store's H4 keeps this same view as its copy and hashes from it.
describe('a question through the phone’s whole path', () => {
  it('has the digest the machine takes of it, every optional field set and strings that JSON escapes in it', async () => {
    const SESSION = '5eed0000-0000-4000-8000-0000000c6b4f';
    const tricky = 'a DEL \u007f, a line separator \u2028 and a paragraph separator \u2029, \u{1F680}';
    const stored = {
      id: 'q12',
      revision: 3,
      asker: { agentId: 'agent-7', name: `Reviewer ${tricky}` },
      question: `Which release train takes the fix? ${tricky}`,
      header: 'Release',
      options: [{ label: 'Next train', description: `Ships Thursday ${tricky}`, preview: '```diff\n+ next\n```', recommended: true }, { label: 'Hotfix' }],
      multiSelect: true,
      context: `From the release checklist. ${tricky}`,
      askedAt: '2026-11-30T09:05:00.000Z',
      callId: 'toolu_01Full',
      importedFrom: { callId: 'toolu_01Earlier', index: 0 },
      references: [
        { kind: 'text', path: 'src/release.ts', abs: '/Users/me/work/proj/src/release.ts', sha256: 'a'.repeat(64), bytes: 1200, size: 1200, mtimeMs: 1764493200000, lines: [40, 80], startLine: 40, numLines: 41, totalLines: 200, mediaType: 'text/typescript' },
        { kind: 'image', path: 'docs/train.png', abs: '/Users/me/work/proj/docs/train.png', sha256: 'b'.repeat(64), bytes: 300, size: 300, mtimeMs: 1764493200000, mediaType: 'image/png', lines: [1, 1], startLine: 1, numLines: 1, totalLines: 1 },
      ],
    };
    const state = SheetStateSchema.parse({ v: 1, session: SESSION, seq: 3, inbox: { offset: 0 }, questions: [stored], pending: [], closed: {}, verdicts: {} });
    // an answer queued on it, which the view carries and the digest leaves out
    const tail = new TextEncoder().encode(`${JSON.stringify({ v: 1, key: 'page-00006b41', kind: 'answer', id: 'q12', revision: 3, picks: ['Hotfix'], by: 'page' })}\n`);
    const machine = modelOf(state, tail, () => false);
    expect(machine.open[0]?.queued).toBeDefined();

    // the endpoint's cut, each page sent as JSON, parsed by the page, held whole and made a model
    let held: HeldPages = null;
    let whole: SheetViewWhole | null = null;
    const pages = cutPages(cardsItems(machine));
    for (const [n, items] of pages.entries()) {
      const page: SheetViewPage = { v: 1, session: SESSION, exists: true, seq: machine.seq, cut: 'ab'.repeat(16), page: n, pages: pages.length, items, door: NEUTRAL_DOOR };
      const body = SheetCardsBodySchema.parse(JSON.parse(JSON.stringify({ sheet: { state: 'page', page, unreadable: false, fresh: true } })));
      if (body.sheet.state !== 'page') throw new Error('not a page');
      ({ held, whole } = takePage(held, body.sheet.page));
    }
    expect(whole).not.toBeNull();
    const shown = modelOfView(whole!)!.model.open.find((question) => question.id === 'q12');
    expect(shown).toBeDefined();

    const digest = await questionDigest(shown!);
    expect(digest).toBe(await questionDigest(machine.open[0]!));
    // and the machine's own check admits a line bound to it
    const line: SheetLine = { v: 1, key: 'desk-00006b42', kind: 'answer', id: 'q12', revision: 3, picks: ['Next train'], by: 'desk' };
    expect(await checkBound(machine, [line], [{ key: line.key, id: 'q12', revision: 3, digest }])).toBeNull();
  });
});
