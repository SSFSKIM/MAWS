import { describe, expect, it } from 'vitest';
import { record, status } from '../../../../../test/support/builders';
import { FULL_MAWS_TOOL_SET } from '@shared/maws/tool-set'; // the question sheet's C7
import { mawsToolsRows } from './model';

// Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, A4 and §H): Session info's Engine section names the
// set of a session MAWS is running; for a session with no engine status, which MAWS may never have launched, it guesses
// none. The question sheet's C7 (the flip): the set is the launch's, as its status says it, and the record's (absent: the
// full set) only where an older host's status says none.
describe("Session info's MAWS tools rows", () => {
  it('names every group and MAWS’s question for a running session at the full set', () => {
    expect(mawsToolsRows(record('s'), status('s'))).toEqual([
      { label: 'MAWS tools', value: 'Artifacts, Documents, Dashboards, Auxiliary' },
      { label: 'Question tool', value: 'MAWS' },
    ]);
  });

  it('names the groups that are on, and the engine’s question as Default', () => {
    const rec = record('s', { mawsTools: { artifacts: true, documents: false, dashboards: true, auxiliary: false, question: 'engine' } });
    expect(mawsToolsRows(rec, status('s'))).toEqual([
      { label: 'MAWS tools', value: 'Artifacts, Dashboards' },
      { label: 'Question tool', value: 'Default' },
    ]);
  });

  it('says None when every group is off', () => {
    const rec = record('s', { mawsTools: { artifacts: false, documents: false, dashboards: false, auxiliary: false, question: 'maws' } });
    expect(mawsToolsRows(rec, status('s'))[0]).toEqual({ label: 'MAWS tools', value: 'None' });
  });

  it('draws no rows for a session with no engine status', () => {
    expect(mawsToolsRows(record('s'), null)).toEqual([]);
  });

  // The question sheet's C7: a record's set with MAWS's question whose launch is served the engine's (a sheet's resume, or the flip)
  it('names the set the launch is served over the record’s: a record with MAWS’s question and a launch served Default', () => {
    const rec = record('s', { mawsTools: { ...FULL_MAWS_TOOL_SET } });
    expect(mawsToolsRows(rec, { ...status('s'), mawsTools: { ...FULL_MAWS_TOOL_SET, question: 'engine' } })).toEqual([
      { label: 'MAWS tools', value: 'Artifacts, Documents, Dashboards, Auxiliary' },
      { label: 'Question tool', value: 'Default' },
    ]);
    expect(mawsToolsRows(record('s'), { ...status('s'), mawsTools: { artifacts: false, documents: false, dashboards: false, auxiliary: true, question: 'engine' } })).toEqual([
      { label: 'MAWS tools', value: 'Auxiliary' },
      { label: 'Question tool', value: 'Default' },
    ]);
  });

  it('names MAWS’s question for a launch that keeps it, whatever the record says, and the record’s set for a status with none', () => {
    const rec = record('s', { mawsTools: { ...FULL_MAWS_TOOL_SET, question: 'engine' } });
    expect(mawsToolsRows(rec, { ...status('s'), mawsTools: FULL_MAWS_TOOL_SET })[1]).toEqual({ label: 'Question tool', value: 'MAWS' });
    const older = status('s');
    expect(older).not.toHaveProperty('mawsTools'); // an older host's status
    expect(mawsToolsRows(rec, older)[1]).toEqual({ label: 'Question tool', value: 'Default' });
    expect(mawsToolsRows(record('s'), older)[1]).toEqual({ label: 'Question tool', value: 'MAWS' });
  });
});
