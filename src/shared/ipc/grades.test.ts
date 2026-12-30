// OX9's declaration, checked against the registry (P5 O1 M4; docs/doperpowers/plans/2026-10-27-p5-o1-seams.md, M4).
// The typecheck refuses a namespace or a mixed namespace's command with no grade; this file checks what the types
// cannot: that `internal` holds exactly the main-only commands, and that a name with no grade answers none.
import { describe, expect, it } from 'vitest';
import { MAIN_ONLY_COMMANDS } from './names';
import { commands } from './schema';
import { gradeOf } from './grades';

describe('every command of the registry', () => {
  it("grades a cross-session read by the content it answers, the endpoint keeping the caller's sessions", () => {
    // engine.sessions answers every live session's full status (its pending plan, its background tasks' descriptions)
    for (const name of ['engine.sessions', 'session.search', 'attention.list']) expect(gradeOf(name), name).toBe('view');
  });
});

describe('the routing classes', () => {
  // P5 O2 M5 (an O1 rubric line, settled with O10): a main-only command a remote caller reaches through the endpoint takes
  // its effect's grade, not `internal`, so the daemon's restart leaves the set
  it('give internal to exactly the main-only commands, less those the endpoint grades by effect', () => {
    const byEffectOfMainOnly = ['daemon.restart', 'daemon.restartEngineHost' /* P5 O16 M3b: Interfaces §D, as daemon.restart */, 'connectors.callback' /* P5 O7 M5c: a remote asker's relayed consent redirect, at `list` */, 'channel.history' /* P5 O8 M7b: the endpoint's view-filtered offer, at `view` */, 'sheet.uploadPart', 'files.writePart', 'files.writeOutsidePart', 'folder.writePart', 'folder.acted' /* RW9 F3: `machine.op` claims acts alone */];
    expect(Object.keys(commands).filter((name) => gradeOf(name) === 'internal').sort()).toEqual(MAIN_ONLY_COMMANDS.filter((name) => !byEffectOfMainOnly.includes(name)).sort());
    expect(gradeOf('daemon.status')).toBe('internal'); // RW11 H1
    expect(gradeOf('daemon.restart')).toBe('machine-admin');
    expect(gradeOf('daemon.restartEngineHost')).toBe('machine-admin');
  });
});

describe('gradeOf', () => {
  it('answers nothing for a name outside every declared namespace', () => {
    for (const name of ['probe.echo', 'constructor', 'toString.call', '__proto__.x', 'session', '.status', '']) {
      expect(gradeOf(name), name).toBeUndefined();
    }
  });

  it("answers nothing for a command a mixed namespace's map lacks", () => {
    expect(gradeOf('session.notYetGraded')).toBeUndefined();
    expect(gradeOf('session.constructor')).toBeUndefined();
  });
});
