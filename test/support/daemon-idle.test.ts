// The idle gate's load rule (./daemon-idle.ts, the architect's Rule B at 4.7), on windows CI recorded: a run is void on
// load only when its 1-minute peak reached 5 and its 30 s pair 4.7, so a burst no longer voids a measurement.
import { describe, expect, it } from 'vitest';
import { IDLE_RUN, invalidReasons } from './daemon-idle';

describe('the load rule: the 1-minute peak, and the 30 s pair guarding it', () => {
  // The boundary windows, each its 21 1-minute loads as the run's test-results JSON recorded them, copied literally.
  const VOID: Record<string, number[]> = {
    // daemon-idle-baseline at d0802b29d: Apple Intelligence's post-reboot app-content indexing, sustained (peak 9.5)
    '40789442114': [1.8896484375, 2.13134765625, 1.82470703125, 2.017578125, 1.822265625, 2.17724609375, 2.142578125, 2.03271484375, 2.27197265625, 2.44384765625, 2.2734375, 1.90673828125, 2.49658203125, 2.23583984375, 1.90771484375, 1.8388671875, 2.27587890625, 9.49951171875, 7.8232421875, 5.89501953125, 4.3125],
    // daemon-idle-baseline at 178eb02d8: the same indexer, sustained (peak 5.4)
    '40793346639': [2.1640625, 2.240234375, 2.7744140625, 2.2001953125, 2.1259765625, 2.27734375, 2.67431640625, 3.1962890625, 2.919921875, 3.025390625, 3.60205078125, 3.4091796875, 4.0615234375, 3.6875, 3.55810546875, 5.3896484375, 5.353515625, 4.13525390625, 3.4853515625, 2.84619140625, 2.98486328125],
    // daemon-idle-baseline at 7ff8f582, O2's landing record (peak 11.0)
    '40647561480': [3.34814453125, 3.38818359375, 3.49267578125, 4.10791015625, 3.61376953125, 3.75048828125, 3.0869140625, 3.3271484375, 3.3876953125, 3.43701171875, 3.21923828125, 5.12890625, 4.27587890625, 3.9345703125, 3.71875, 10.9697265625, 7.91015625, 8.37548828125, 8.02197265625, 5.86083984375, 4.5166015625],
  };
  const BURST: Record<string, number[]> = {
    // daemon-idle at 781b88cb, two bursts (peak 7.6)
    '40805962574': [2.2451171875, 2.287109375, 2.28125, 2.30615234375, 2.00537109375, 7.576171875, 5.240234375, 3.66748046875, 3.0966796875, 5.01708984375, 3.8955078125, 3.21484375, 3.12158203125, 2.59033203125, 2.56982421875, 2.58935546875, 2.919921875, 2.75341796875, 2.6767578125, 2.60693359375, 2.67431640625],
    // daemon-idle at 781b88cb (peak 6.4)
    '40809164967': [3.19140625, 2.64404296875, 2.30322265625, 2.2822265625, 3.2734375, 3.037109375, 2.6298828125, 2.3203125, 1.93603515625, 2.111328125, 2.51318359375, 2.28466796875, 1.8466796875, 1.986328125, 2.02880859375, 6.439453125, 4.66162109375, 3.35400390625, 3.09814453125, 2.568359375, 2.62646484375],
    // daemon-idle-floor at 36704c984, the runtime floor's fourth run, reclassified by its shape 2.5, 7.7, 5.4, 3.7, 2.7 (peak 7.7)
    '40502284016': [2.0322265625, 1.923828125, 1.92822265625, 2.00048828125, 2.455078125, 2.4345703125, 2.36328125, 2.51806640625, 7.68994140625, 5.35498046875, 3.7060546875, 2.69189453125, 2.28125, 2.1142578125, 1.7470703125, 1.6572265625, 1.619140625, 1.6298828125, 1.5732421875, 1.38525390625, 1.80810546875],
    // daemon-idle at d9419bb6: of every exempted window the highest 30 s pair, 4.15, the threshold's lower edge (peak 5.7)
    '40634705341': [3.25048828125, 3.32080078125, 4.12255859375, 4.0302734375, 5.740234375, 5.11376953125, 3.90576171875, 3.3427734375, 3.31396484375, 3.19189453125, 2.791015625, 2.44775390625, 1.9501953125, 2.017578125, 1.69287109375, 1.7802734375, 2.6181640625, 3.134765625, 2.5859375, 2.41650390625, 2.294921875],
  };
  const reasonsOf = (loads: number[]) => invalidReasons({ loads, measured: ['maws-supervisor'], lost: [], sessionEnded: false, mismatches: [] });

  it('voids the windows of sustained load', () => {
    for (const [run, loads] of Object.entries(VOID)) expect(reasonsOf(loads), run).toHaveLength(1);
  });

  it('passes the bursts, each of which the peak rule alone voided', () => {
    for (const [run, loads] of Object.entries(BURST)) {
      expect(Math.max(...loads), run).toBeGreaterThanOrEqual(IDLE_RUN.maxLoad);
      expect(reasonsOf(loads), run).toEqual([]);
    }
  });
});
