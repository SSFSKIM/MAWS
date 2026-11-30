// The entrypoint MAWS's launches run under (X6: the engine host sets `CLAUDE_CODE_ENTRYPOINT` to it). The engine writes
// it into its live-session registry record and into each record of the session's transcript, so it tells MAWS's own
// process from a terminal's (`cli`) in the registry (src/engine-host/fs/holders.ts), and who wrote a transcript last
// (src/services/sheet/last-writer.ts, the question sheet's C5, F37). Every fixture was recorded under it.
export const OWN_ENTRYPOINT = 'sdk-ts';
