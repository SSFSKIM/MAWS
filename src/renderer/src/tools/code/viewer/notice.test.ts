// UX wave U6b-4b (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4b-links.md, M3; Interfaces §C, "The sentences a person
// reads"): the classifier of a failed read, for the failures no drawn case holds. The rest are drawn: outside the
// folders, a machine not reached, the grade refusals and a failure that names no cause by viewer.test.tsx, a file or
// folder not there by ExternalRow.test.tsx and viewer.test.tsx. Each failure is what the window meets: the files service's plain errors (code `internal`, the
// message alone), the route's codes, `refusalError`'s `refused <code> by machine <name>`, and U6f's answers for the
// outside act ("Not opened: " and the machine's sentence, or UC-7's sentence with its refusal).
import { describe, expect, it } from 'vitest';
import { failureWords, refusalWords } from '@shared/ipc/remote-unavailable';
import { NOT_KEPT_REFUSAL } from '@shared/files/outside';
import { classifyFailure, failureOf, type FileFailure, type NoticeCause } from './notice';

const OUTSIDE = "path outside the session's directories";
const ASK = 'Ask the agent to copy the file into this session’s folders to see it here.';
const OTHER_FILE = 'This file could not be opened.';

const plain = (message: string): FileFailure => ({ code: 'internal', message, refusal: null });
const refusedBy = (code: string, machine = 'studio'): FileFailure => ({ code: 'internal', message: `files.read: refused ${code} by machine ${machine}`, refusal: code });
const act = (sentence: string): FileFailure => failureOf({ code: 'internal', message: failureWords('files.readOutside', sentence) });
const actRefused = (refusal: string, code: 'internal' | 'host_unavailable' = 'internal'): FileFailure =>
  failureOf({ code, message: refusalWords('files.readOutside', 'studio', refusal), issues: { refusal } });

// what main answers when the other machine's ledger kept no answer for the outside act, asked again once (U6f, decision 4):
// the services' words, under main's refusal word (src/main/lane-b/remote-outcomes.ts)
const notKept = failureOf({ code: 'internal', message: 'the answer was not kept: ask again', issues: { refusal: NOT_KEPT_REFUSAL } });

const studio = (mine: boolean | null) => ({ machine: 'studio', mine });

const held = { machine: 'studio', mine: true, terminal: true } as const; // a session a terminal runs there

type Row = [string, FileFailure, { machine: string | null; mine: boolean | null; terminal?: boolean; away?: string; gone?: string }, 'file' | 'folder', NoticeCause, readonly string[], boolean];

// [what, failure, where, subject, cause, lines, retry]
const ROWS: Row[] = [
  ['a grade refusal means nothing on this Mac', refusedBy('grade'), { machine: null, mine: true }, 'file', 'other', [OTHER_FILE], false],

  // another machine, the plain read
  ['outside there, the plain read', plain(OUTSIDE), studio(true), 'file', 'outside', ['This file is outside the folders this session works in on studio.', ASK], false],
  ['in a worktree of the session’s that was removed', plain(OUTSIDE), { ...studio(true), gone: 'This worktree was removed' }, 'file', 'not-found', ['This worktree was removed'], false],
  ['the same on this Mac', plain('not found: /w/a.ts'), { machine: null, mine: null, gone: 'This worktree was removed' }, 'file', 'not-found', ['This worktree was removed'], false],
  ['grade, a session a terminal runs there: no Retry, which could not help', refusedBy('grade'), held, 'file', 'not-offered', ['A terminal on studio runs this session, and MAWS there sends no files for it.', 'Open it in MAWS on studio.'], false],
  ['a link that closed mid-call', refusedBy('closed'), studio(true), 'file', 'other', [OTHER_FILE], false],

  // another machine, the outside act (U6f): its answer leads with "Not opened: "
  ['the act ran and found no file', act('not found: /elsewhere/gone.md'), studio(true), 'file', 'not-found', ['No file at this path on studio.'], false],
  ['the act refused at grade is the act’s sentence, not the read’s', actRefused('grade'), studio(true), 'file', 'said', [refusalWords('files.readOutside', 'studio', 'grade')], false],
  ['the act not sent, the machine offline', actRefused('offline', 'host_unavailable'), studio(true), 'file', 'unreachable', ['studio doesn’t answer.'], true],
  ['the machine removed', actRefused('offline', 'host_unavailable'), { ...studio(true), away: 'studio was removed' }, 'file', 'unreachable', ['studio was removed.'], true],
  // the branch review: an answer the machine did not keep, twice, is asked for again by Retry
  ['the act’s answer not kept', notKept, studio(true), 'file', 'other', [OTHER_FILE], true],
];

describe('classifyFailure', () => {
  it.each(ROWS)('%s', (_, failure, where, subject, cause, lines, retry) => {
    const notice = classifyFailure(failure, { ...where, subject });
    expect(notice).toMatchObject({ cause, lines, retry, copyPath: cause === 'outside' });
    // the command's own words, drawn small, only under the generic failure, where they are the one clue to the cause (the
    // word cut, N11); none under a notice that names its cause, nor under UC-7's sentence, which is the message already
    expect(notice.detail).toBe(cause === 'other' ? failure.message : '');
  });
});
