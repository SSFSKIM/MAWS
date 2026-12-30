// X2 `intent.*` names without their schemas, which the preload bridges (`../names.ts`). Exactly the keys of
// `../schema/intent.ts`, pinned at compile time in `../schema.ts` and per namespace in `../schema.test.ts`. RW6.
export const commands = ['intent.begin', 'intent.start', 'intent.send', 'intent.cancel', 'intent.end', 'intent.again', 'intent.wait', 'intent.close', 'intent.boxed', 'intent.seen', 'intent.words', 'intent.list', 'intent.startChat', 'intent.startTake', 'intent.startOver', 'intent.starts', 'intent.unkept'] as const;

export const events = ['intent.changed', 'intent.gone', 'intent.startChanged', 'intent.startGone'] as const;
