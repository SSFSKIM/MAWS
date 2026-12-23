// How much of a pty's output its host keeps, and how far behind that lets a checkpoint of the page's emulator fall (C9
// Residue *PTY stream and flow control*, *Reattach checkpoint*). One place, because an exact reattach is this arithmetic:
// the host's ring must still reach the checkpoint when the next page attaches, whatever the program wrote after the last
// page stopped acknowledging.
const KiB = 1024;

// The host pauses a pty once this much of its output is unacknowledged (`src/pty-host/flow.ts`).
export const HIGH_WATERMARK = 256 * KiB;

// The host emits what it has read once this much is pending, sooner by time (`src/pty-host/table.ts`), and one read of a
// pty is at most libuv's stream buffer (macOS's pty master gives 1 KiB).
export const FLUSH_BYTES = 64 * KiB;
export const READ_BYTES_MAX = 64 * KiB;

// What a pty can have emitted past its last acknowledgement: just under the high watermark, then one chunk, which held
// under FLUSH_BYTES before its last read. That chunk pauses the pty, and a paused pty is not read. Never reached.
export const UNACKNOWLEDGED_MAX = HIGH_WATERMARK + FLUSH_BYTES + READ_BYTES_MAX;

// The last bytes of its output the host keeps per pty.
export const RING_BYTES = 2 * HIGH_WATERMARK;

// A checkpoint this far behind what was acknowledged is due to be taken again; below it, the ring reaches the checkpoint
// even after the pty has filled its whole allowance: (acknowledged - checkpoint) + UNACKNOWLEDGED_MAX <= RING_BYTES. It
// holds while the page is the reader that acknowledges. `mawsd` acknowledges everything while no app is attached, so what
// a program writes then is bounded by nothing, and past the ring the reattach is lossy.
export const CHECKPOINT_LAG_BYTES = RING_BYTES - UNACKNOWLEDGED_MAX;
