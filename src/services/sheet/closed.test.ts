// A session's previous questions on this machine (the question sheet's C11; docs/doperpowers/specs/
// 2026-11-23-question-sheet-design.md, §3 "A closed question is kept whole"), read by the real service over a scratch home
// seeded from the pin's `mixed-video`, through the wire's handlers: which file is a closing's, what is left of a question
// with none, and that a captured body goes out only while the question asked under names it. And the pin's own closed
// files, the ones sminos wrote, each read whole.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startSheet, stopSheets, wired } from '../../../test/support/sheet-clients';
import { closeWhole, fixtureSession, rewriteState, seedRecord, SHEET_FIXTURES, type StoredState } from '../../../test/support/sheet-records';
import { readClosed, readClosedQuestion } from './closed';
import { recordIo } from './reader';

afterEach(stopSheets);

const SESSION = '5eed0000-0000-4000-8000-000000000045'; // mixed-video: q1, q2, and q3 with a text, an image and three recordings
const TEXT = '0d4d6c95334d7c788ba001a08253f64e92cef08eaceeece0635e371ea9855066';
const MP4 = 'e897f04dafca4f8208b128734f8ee6d895286132e5f8a6fbc0ff66292722fd45';
const at = (minute: number) => `2026-12-24T10:${String(minute).padStart(2, '0')}:00.000Z`;

// q1 answered with a pick and a note, q3 dismissed, q2 withdrawn, in that order
function started() {
  const sheet = startSheet((home) => {
    seedRecord(home, 'mixed-video');
    closeWhole(home, SESSION, 'q1', at(1), { picks: ['Tabs'], text: 'Tabs, but "Danger zone" stays last.', at: at(0) });
    closeWhole(home, SESSION, 'q3', at(2), 'dismissed');
    closeWhole(home, SESSION, 'q2', at(3), 'withdrawn');
  });
  const local = { client: sheet.client };
  return {
    ...sheet,
    file: (id: string) => join(sheet.home, 'sheet', SESSION, 'closed', `${id}.json`),
    list: async () => wired('sheet.closed', await sheet.handlers.get('sheet.closed')!({ session: SESSION }, local)).closed,
    question: async (id: string) => wired('sheet.closedQuestion', await sheet.handlers.get('sheet.closedQuestion')!({ session: SESSION, id }, local)).question,
    body: async (id: string, ref: string) => wired('sheet.closedBody', await sheet.handlers.get('sheet.closedBody')!({ session: SESSION, id, ref }, local)),
  };
}

describe('a session’s previous questions', () => {
  // `withdrawn` holds, on both sides, a file a step left for q1, which is still open: it is in no list and opens nothing
  it('reads every closed file of the pin whole, as sminos wrote it; a question closed with none, by its short form; and nothing of one still open', async () => {
    const seen = { whole: 0, start: 0, open: 0 };
    for (const name of readdirSync(SHEET_FIXTURES)) {
      const session = fixtureSession(name);
      for (const side of ['before', 'after'] as const) {
        const home = join(SHEET_FIXTURES, name, side);
        const record = join(home, 'sheet', session);
        if (!existsSync(join(record, 'state.json'))) continue;
        const state = JSON.parse(readFileSync(join(record, 'state.json'), 'utf8')) as StoredState;
        const ids = Object.keys(state.closed);
        expect((await readClosed(home, session, recordIo))!.map((line) => line.id).sort(), `${name} ${side}`).toEqual(ids.sort());
        for (const id of ids) {
          const where = `${name} ${side} ${id}`;
          const got = await readClosedQuestion(home, session, id, recordIo);
          const file = join(record, 'closed', `${id}.json`);
          if (!existsSync(file)) {
            expect(got, where).toMatchObject({ kept: 'start', id });
            seen.start += 1;
            continue;
          }
          const { how, at, question, answer } = JSON.parse(readFileSync(file, 'utf8')) as { how: string; at: string; question: { references: object[] }; answer?: { picks: string[]; text: string; images: string[]; at: string } };
          const references = question.references.map((reference) => expect.objectContaining(reference));
          expect(got, where).toMatchObject({ kept: 'whole', id, how, at, question: { ...question, references }, ...(answer !== undefined && { answer: { picks: answer.picks, text: answer.text, images: answer.images, at: answer.at } }) });
          seen.whole += 1;
        }
        for (const { id } of state.questions) {
          expect(await readClosedQuestion(home, session, String(id), recordIo), `${name} ${side} ${String(id)}, open`).toBeNull();
          if (existsSync(join(record, 'closed', `${String(id)}.json`))) seen.open += 1;
        }
      }
    }
    for (const [what, n] of Object.entries(seen)) expect(n, `the pin holds a question read as ${what}`).toBeGreaterThan(0);
  });

  it('lists every closed question, the one closed last first, and opens each to the question and the answer its file holds', async () => {
    const { list, question } = started();
    expect((await list())!.map(({ id, how, receipt }) => [id, how, receipt])).toEqual([['q2', 'withdrawn', undefined], ['q3', 'dismissed', undefined], ['q1', 'answered', 'Tabs']]);
    const answered = await question('q1');
    expect(answered).toMatchObject({ kept: 'whole', how: 'answered', answer: { picks: ['Tabs'], text: 'Tabs, but "Danger zone" stays last.', at: at(0) } });
    expect(answered!.kept === 'whole' && answered!.question.options.map((option) => option.label)).toEqual(['Sidebar', 'Tabs', 'One page']);
    expect(await question('q9')).toBeNull();
  });

  it('takes no file of another closing: one a step left before it died, whose question an earlier sminos closed later, is the short form, and names no body', async () => {
    const { home, file, question, body } = started();
    writeFileSync(file('q3'), JSON.stringify({ ...JSON.parse(readFileSync(file('q3'), 'utf8')), how: 'answered', at: at(1), answer: { key: 'maws-left-behind', picks: ['Yes'], text: '', images: [], at: at(1), by: 'maws' } }));
    expect(await question('q3')).toMatchObject({ kept: 'start', how: 'dismissed', at: at(2) });
    expect((await question('q3'))).not.toHaveProperty('answer');
    expect(await body('q3', TEXT)).toEqual({ kind: 'gone' });
    writeFileSync(file('q1'), '{"v": 1, "id": "q1"'); // nor one that does not read
    expect(await question('q1')).toMatchObject({ kept: 'start', answer: { picks: ['Tabs'], text: 'Tabs, but "Danger zone" stays last.' } });
    // the line the model was told, cut inside an escape: the note's start, marked
    rewriteState(home, SESSION, (state) => ({ ...state, closed: { ...state.closed, q1: { ...(state.closed.q1 as object), answer: '"Which layout?" → Tabs. Their text: "Tabs, but \\"Danger\\u00' } } }));
    expect(await question('q1')).toMatchObject({ answer: { picks: ['Tabs'], text: 'Tabs, but "Danger…' } });
  });

  it('serves a captured text only under the question whose file names it, never a recording, and nothing at all to a remote caller', async () => {
    const { handlers, claim, body } = started();
    expect(await body('q3', TEXT)).toMatchObject({ kind: 'text' });
    expect(await body('q1', TEXT)).toEqual({ kind: 'gone' });
    expect(await body('q3', MP4)).toEqual({ kind: 'gone' });
    const remote = claim('native-mac');
    expect(await handlers.get('sheet.closed')!({ session: SESSION }, remote)).toEqual({ closed: null });
    expect(await handlers.get('sheet.closedQuestion')!({ session: SESSION, id: 'q1' }, remote)).toEqual({ question: null });
    expect(await handlers.get('sheet.closedBody')!({ session: SESSION, id: 'q3', ref: TEXT }, remote)).toEqual({ kind: 'gone' });
  });
});
