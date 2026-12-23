import { describe, expect, it } from 'vitest';
import { ArtifactCreateInputSchema, ArtifactPublishInputSchema, AskInputSchema, mawsToolList, parseToolArguments, TOOL_ERRORS } from './tools';

describe('X9: the maws server’s tools', () => {
  // the engine passes a tool's description to the model only up to 4,096 characters (research/p4-ux-prior-art.md §5)
  it('keeps every description within the engine’s 4,096-character cap', () => {
    for (const tool of mawsToolList()) expect(tool.description.length, tool.name).toBeLessThanOrEqual(4096);
  });
});

describe('X9 inputs: strict, bounded, never defaulted', () => {
  it('ask: each modality takes only its own fields; choice needs options; ids are unique', () => {
    const ok = (question: Record<string, unknown>) => AskInputSchema.safeParse({ blocking: true, questions: [{ question: 'Q?', ...question }] }).success;
    expect(ok({ modality: 'choice', options: [{ label: 'Red' }, { label: 'Blue', description: 'cool' }], multi: true, allowOther: false })).toBe(true);
    expect(ok({ modality: 'choice' })).toBe(false); // options required
    expect(ok({ modality: 'choice', options: [] })).toBe(false);
    expect(ok({ modality: 'choice', options: Array.from({ length: 13 }, (_, i) => ({ label: `o${i}` })) })).toBe(false);
    expect(ok({ modality: 'text', placeholder: 'a title' })).toBe(true);
    expect(ok({ modality: 'text', options: [{ label: 'x' }] })).toBe(false); // options refused outside choice
    expect(ok({ modality: 'text', multi: true })).toBe(false);
    expect(ok({ modality: 'file', multiple: true })).toBe(true);
    expect(ok({ modality: 'folder', multiple: false })).toBe(true);
    expect(ok({ modality: 'choice', options: [{ label: 'a' }], multiple: true })).toBe(false);
    expect(ok({ modality: 'folder', placeholder: 'x' })).toBe(false);
    expect(ok({ modality: 'repository', allowOther: true })).toBe(false);
    expect(ok({ modality: 'repository', header: 'x'.repeat(61) })).toBe(false);
    expect(ok({ modality: 'telepathy' })).toBe(false);
    expect(AskInputSchema.safeParse({ title: 'Setup', context: 'why', blocking: false, questions: [{ id: 'a', question: 'Q?', modality: 'text' }, { id: 'b', question: 'R?', modality: 'repository' }] }).success).toBe(true);
    expect(AskInputSchema.safeParse({ blocking: true, questions: [{ id: 'a', question: 'Q?', modality: 'text' }, { id: 'a', question: 'R?', modality: 'text' }] }).success).toBe(false);
    expect(AskInputSchema.safeParse({ blocking: true, questions: [] }).success).toBe(false);
    expect(AskInputSchema.safeParse({ blocking: true, questions: [{ question: '', modality: 'text' }] }).success).toBe(false);
    // validators never default: what was not sent stays absent
    expect(AskInputSchema.parse({ blocking: false, questions: [{ question: 'Q?', modality: 'choice', options: [{ label: 'a' }] }] })).toEqual({ blocking: false, questions: [{ question: 'Q?', modality: 'choice', options: [{ label: 'a' }] }] });
  });
});

describe('X9 artifact tools', () => {
  // UX wave U10b (l6-artifacts-18, §A.2): path or files, exactly one, refused by the schema with the one sentence
  it('takes path or files on a publish, not both and not neither', () => {
    const base = { artifact: 'dash', baseRevision: 3 };
    expect(ArtifactPublishInputSchema.safeParse({ ...base, path: 'page.html' }).success).toBe(true);
    expect(ArtifactPublishInputSchema.safeParse({ ...base, files: { 'index.html': '<p/>' } }).success).toBe(true);
    for (const bad of [{ ...base, path: 'page.html', files: { 'index.html': '<p/>' } }, base, { ...base, path: '' }]) {
      expect(ArtifactPublishInputSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    for (const bad of [{ ...base, path: 'page.html', files: { 'index.html': '<p/>' } }, base]) {
      const refused = parseToolArguments('artifact_publish', bad);
      expect(refused.ok === false && refused.error, JSON.stringify(bad)).toBe(TOOL_ERRORS.publishPathOrFiles);
    }
  });

  it('artifact_create takes for each kind the source that kind has, and E2’s older names for handle and path', () => {
    // E2's create keeps parsing as it was written; P3-A's names and kinds beside it
    expect(ArtifactCreateInputSchema.parse({ id: 'dash', html_path: 'dashboard.html', title: 'Dashboard' })).toEqual({ id: 'dash', html_path: 'dashboard.html', title: 'Dashboard' });
    expect(ArtifactCreateInputSchema.safeParse({ handle: 'dash', content: '<p/>', title: 'D' }).success).toBe(true);
    expect(ArtifactCreateInputSchema.safeParse({ kind: 'design', title: 'D', files: { 'a.css': 'x' } }).success).toBe(true);
    expect(ArtifactCreateInputSchema.safeParse({ kind: 'presentation', title: 'D' }).success).toBe(true);
    expect(ArtifactCreateInputSchema.safeParse({ kind: 'file', path: 'r.pdf', title: 'R' }).success).toBe(true);
    for (const bad of [{ title: 'D' }, { title: 'D', path: 'a.html', content: 'x' }, { kind: 'file', title: 'D' }, { kind: 'design', title: 'D', path: 'a' }, { kind: 'document', title: 'D', files: {} }, { id: 'a', handle: 'b', content: 'x', title: 'D' }, { html_path: 'a', path: 'b', title: 'D' }]) {
      expect(ArtifactCreateInputSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});
