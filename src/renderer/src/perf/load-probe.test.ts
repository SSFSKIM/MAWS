// perf-under-load M0 (board 951; Interfaces §A): the page counts in its own world, and only when the preload said the probe
// is on; `__maws_loadProbe.read()` answers what was counted, without stopping it.
import { afterEach, describe, expect, it } from 'vitest';
import { count, probing } from '@shared/perf/counters';
import { useTranscriptStore, type TranscriptEntry } from '../stores/transcript';
import { parseCacheOn, setParseCache } from '../transcript/view/markdown/parse-cache';
import { installLoadProbe } from './load-probe';

type ProbeWindow = Pick<Window, '__maws_loadProbeOn' | '__maws_loadProbe'>;

afterEach(() => {
  expect(probing()).toBe(false); // the cases below never leave the module counting for another file's tests
});

describe("the page's load probe", () => {
  it('puts nothing on the window and counts nothing unless the preload switched it on', () => {
    for (const on of [undefined, false, 'true', 1]) {
      const win: ProbeWindow = { __maws_loadProbeOn: on };
      installLoadProbe(win);
      expect(win.__maws_loadProbe).toBeUndefined();
      expect(probing()).toBe(false);
    }
  });

  it('switched on, counts from then and reads without stopping', () => {
    const win: ProbeWindow = { __maws_loadProbeOn: true };
    const stop = installLoadProbe(win);
    try {
      expect(probing()).toBe(true);
      count('ipc.listener.session.eventBatch');
      expect(win.__maws_loadProbe!.read().counters).toEqual({ 'ipc.listener.session.eventBatch': { n: 1, bytes: null } });
      count('ipc.listener.session.eventBatch');
      expect(win.__maws_loadProbe!.read().counters['ipc.listener.session.eventBatch']!.n).toBe(2);
    } finally {
      stop();
    }
    expect(win.__maws_loadProbe).toBeUndefined();
  });

  it('switched on, tells a listener each phase a transcript key moves to, and reads it now (perf-under-load M12)', () => {
    const win: ProbeWindow = { __maws_loadProbeOn: true };
    const stop = installLoadProbe(win);
    const entries = useTranscriptStore.getState().entries;
    const put = (key: string, phase: TranscriptEntry['phase']) => useTranscriptStore.setState({ entries: { ...useTranscriptStore.getState().entries, [key]: { phase } as TranscriptEntry } });
    try {
      expect(win.__maws_loadProbe!.transcriptPhase('m/a')).toBeNull(); // no entry yet
      const heard: string[] = [];
      const off = win.__maws_loadProbe!.onTranscriptPhase('m/a', (phase) => heard.push(phase));
      put('m/a', 'hydrating');
      put('m/b', 'hydrating'); // another key: not this listener's
      put('m/a', 'hydrating'); // the same phase again: no change
      put('m/a', 'live');
      off();
      put('m/a', 'hydrating');
      expect(heard).toEqual(['hydrating', 'live']);
      expect(win.__maws_loadProbe!.transcriptPhase('m/a')).toBe('hydrating');
    } finally {
      stop();
      useTranscriptStore.setState({ entries });
    }
  });

  it('switched on, turns the markdown parse cache off and on for the switch diagnostic (perf-under-load M18)', () => {
    const win: ProbeWindow = { __maws_loadProbeOn: true };
    const stop = installLoadProbe(win);
    try {
      expect(win.__maws_loadProbe!.parseCache()).toBe(true); // on by default; a call with no value only reads
      expect(win.__maws_loadProbe!.parseCache(false)).toBe(false);
      expect(parseCacheOn()).toBe(false);
      expect(win.__maws_loadProbe!.parseCache(true)).toBe(true);
      expect(parseCacheOn()).toBe(true);
      expect(win.__maws_loadProbe!.parseCacheSize()).toEqual({ entries: 0, chars: 0, objects: 0 }); // what it holds, for the diagnostic's memory reading
    } finally {
      stop();
      setParseCache(true);
    }
  });
});
