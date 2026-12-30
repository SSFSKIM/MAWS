// `maws project`'s words (docs/doperpowers/plans/2026-11-10-project-registry.md, Interfaces §K): the command a refusal
// tells the person to run on the other machine, and the code a machine's or lane B's refusal is. What each verb prints is
// src/mawsd/maws-cli.test.ts's.
import { describe, expect, it } from 'vitest';
import { actRefusal, runThere } from './maws-words';

describe('a request aimed at another machine', () => {
  it('names the command to run there', () => {
    expect(runThere({ verb: 'add', path: '/srv/scrape' })).toBe('maws project add /srv/scrape');
    expect(runThere({ verb: 'add', path: '/srv/my scrape', into: 'prj-1', name: "Bob's" })).toBe(`maws project add '/srv/my scrape' --into prj-1 --name 'Bob'\\''s'`);
    expect(runThere({ verb: 'add', path: '/srv/scrape', own: true })).toBe('maws project add /srv/scrape --new');
    expect(runThere({ verb: 'link', path: '/srv/scrape', into: null })).toBe('maws project link /srv/scrape --none');
    expect(runThere({ verb: 'remove', path: '/srv/scrape' })).toBe('maws project remove /srv/scrape');
  });
});

describe('a refusal of a project act', () => {
  it('takes the code its words start with, from the machine or through lane B, else the error code', () => {
    expect(actRefusal({ code: 'invalid_input', message: 'unknown-project: abc is in no verified projects record' })).toEqual({ ok: false, code: 'unknown-project', text: 'unknown-project: abc is in no verified projects record' });
    expect(actRefusal({ code: 'internal', message: 'session.projects.link: refused not-offered by machine mini', issues: { refusal: 'not-offered' } })).toEqual({ ok: false, code: 'not-offered', text: 'session.projects.link: refused not-offered by machine mini' });
    expect(actRefusal({ code: 'host_unavailable', message: 'Not sent: mini doesn’t answer' })).toEqual({ ok: false, code: 'host_unavailable', text: 'Not sent: mini doesn’t answer' });
  });
});
