// The question sheet's C6.1 (docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md §P2, N9): the device class
// `machine.op`'s claim carries, and `HandlerOp` hands a handler, is org-protocol's `DeviceClass`, which `src/shared` does
// not import; this file holds the two literal pairs equal to it, at the type level and at run time.
import { describe, expect, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type { DeviceClass } from 'org-protocol';
import type { HandlerOp } from '../../src/shared/ipc/client';
import { ClaimClientClassSchema, MachineOpInputSchema } from '../../src/shared/ipc/schema/machine';

describe('the claim’s device class', () => {
  it('is org-protocol’s DeviceClass, in the claim’s schema and in a handler’s op', () => {
    expectTypeOf<z.infer<typeof ClaimClientClassSchema>>().toEqualTypeOf<DeviceClass>();
    expectTypeOf<NonNullable<z.infer<typeof MachineOpInputSchema>['claim']['clientClass']>>().toEqualTypeOf<DeviceClass>();
    expectTypeOf<NonNullable<HandlerOp['clientClass']>>().toEqualTypeOf<DeviceClass>();
    const classes: readonly DeviceClass[] = ['native-mac', 'web-cards'];
    expect(ClaimClientClassSchema.options).toEqual(classes);
  });
});
