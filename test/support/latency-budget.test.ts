import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { budgetVerdict } from './latency-budget';

describe('a latency bound is asserted as named only on a quiet machine', () => {
  // Never consult the runner's real reservation.
  beforeEach(() => vi.stubEnv('CI_KIT_VM_RESERVATION', undefined));
  afterEach(() => vi.unstubAllEnvs());

  it('holds the bound under one runnable thread per core, and five times it at or past it', () => {
    expect(budgetVerdict('coldAttachMs', 3_200, 3_000, { load: 9.9, cores: 10 })).toEqual({ ceiling: 3_000, reason: null });
    expect(budgetVerdict('coldAttachMs', 3_200, 3_000, { load: 74.26, cores: 10 }).ceiling).toBe(15_000);
    expect(budgetVerdict('pingMaxMs', 20, 100, { load: 10, cores: 10 }).ceiling).toBe(500); // loaded even when met
  });

  describe('a guest beside the test is read at the verdict, not when the load was read', () => {
    const started = 1_700_000_000_750;
    const quiet = { load: 0.8, cores: 10 };
    let directory: string;
    let reservation: string;
    let released: string;
    const verdict = () => budgetVerdict('scm refresh', 200, 150, quiet, started, { CI_KIT_VM_RESERVATION: reservation });

    beforeEach(() => {
      directory = mkdtempSync(join(tmpdir(), 'maws-vm-budget-'));
      reservation = join(directory, 'vm-reserved');
      released = join(directory, 'vm-released');
    });
    afterEach(() => rmSync(directory, { recursive: true, force: true }));

    it('loosens for a reservation created after the start and still present at the verdict', () => {
      expect(verdict()).toEqual({ ceiling: 150, reason: null });
      writeFileSync(reservation, '');
      expect(verdict().ceiling).toBe(750);
    });

    it.each([1_700_000_000, 1_700_000_002])('loosens for a release at or after the start second (%s), even after the reservation is gone', (epoch) => {
      writeFileSync(reservation, '');
      writeFileSync(released, `${epoch}\n`);
      rmSync(reservation);
      expect(verdict().ceiling).toBe(750);
    });

    it('holds the tight bound for a release before the test started', () => {
      writeFileSync(released, '1699999999\n');
      expect(verdict()).toEqual({ ceiling: 150, reason: null });
    });
  });
});
