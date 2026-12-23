// What a session's mods had on screen, as MAWS keeps it across a restart of the app (the owner, 2026-12-23): the drawings
// around the message box and in the panes, the status lines and the look. One text a session, written and read by the
// renderer (engine-surface/saved-drawings.ts) and held by main (src/main/layout/mod-drawings.ts), which never reads it.
import * as z from 'zod';
import { SurfaceViewportSchema } from './surface';

export const SAVED_PLACES = ['AbovePrompt', 'AbovePromptList', 'BesidePrompt', 'SessionMode', 'PromptHint', 'Pane'] as const;
export const SAVED_TEXT_MAX = 768 * 1024; // characters, a session

export const SavedSiteSchema = z.object({
  component: z.enum(SAVED_PLACES),
  instanceId: z.string(),
  // the engine's own answer, read again as one: its elements' handles went with the engine, and what stood in its text
  // fields is left out, as it is of the journal
  tree: z.unknown(),
  props: z.record(z.string(), z.unknown()),
  asked: z.record(z.string(), z.unknown()).optional(),
  rewritten: z.boolean(),
  drawnBy: z.array(z.string()).optional(),
  clientModules: z.record(z.string(), z.string()).optional(),
  viewport: SurfaceViewportSchema.optional(),
});
export type SavedSite = z.infer<typeof SavedSiteSchema>;

export const SavedDrawingsSchema = z.object({
  version: z.literal(1),
  sites: z.array(SavedSiteSchema),
  status: z.array(z.object({ plugin: z.string(), text: z.string(), at: z.string() })),
  look: z.looseObject({ mod: z.string(), mode: z.enum(['light', 'dark']).nullable() }).optional(), // its sound left out: none starts by itself with the app
});
export type SavedDrawings = z.infer<typeof SavedDrawingsSchema>;
