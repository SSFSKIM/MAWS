# Question sheet C6.1, M4: the live run's notes (2026-11-29)

The run of `test/live/sheet-remote.live.test.ts` (Concrete Steps 1 to 10 of
`docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md`) that passed whole, on a second Mac, under the load
rule (the run waited out an Actions job and started with the runner idle, load average 2.7). The execution document's "As run" table and Progress
take these values; this file keeps what the run saw beside them.

- **Head:** `3d0eaaeee` (the rig as run and as gated, static green on run 46293172347; the commit after it changes only
  this file). Built there with `pnpm install && pnpm build`. An earlier head, `ab2f5b3de`, passed whole too (its values
  in the last paragraph).
- **doperpowers:** `f89c328d` (pull request #642). The set's pin (`2594002a`, pull request #628) has no
  `sminos sheet surfaces`, so step 2 cannot run on it; `f89c328d` publishes the same `sminos/types/sheet` tree (git tree
  `5a7de10a9b9a`, as do C2's merge `42ab7915` and doperpowers' main today) and is the revision C4's live run used.
- **Model:** Haiku 5.5 through the Mac's own loopback gateway. Spend: US$0.0047 for this run, US$0.0125 for all four
  attempts together (the first stopped at step 2 on the pin's `sminos`; the second at step 7, the device not answering
  the endpoint's pings; the third, on `ab2f5b3de`, passed).

| step | size (bytes) | time (ms) |
|---|---|---|
| 4 · the view (median of three) | 1,924 | 1.6 |
| 5 · the body (median of three) | 230 | 1.0 |
| 6 · the put, to `ack` | 62 | 23.3 |
| 6 · the put, to `done` | 234 | 495.4 |
| 7 · the resend, to `ack` | 62 | 9.5 |
| 7 · the resend, to `done` | 234 | 530.2 |

A size is the UTF-8 length of the channel message as JSON (`result`, `ack`, `done`) before sealing; a time is from the
device's send to the message's arrival on its channel. The view's size is the model's three questions' and varies by
run. On `ab2f5b3de`: the view 3,133 bytes in 1.7 ms, the body 230 in 0.8, the put 62 in 24.4 to `ack` and 234 in 517.4
to `done`, the resend 62 in 26.8 and 234 in 465.4.

What each step showed: 1, `org-listed`, the page listening, `rl2.sheet` in the endpoint's `h2`; 2, one surface, local,
alive (and again after step 9); 3, `Added q1, q2, q3.` and the terminal's link line; 4, the snapshot one summary with
`open: 3`, the door `{known: true, available: true}`, one page, `q1, q2, q3`; 5, `{kind: 'text'}` equal to the README as
written; 6, `ack accepted`, the entry `applied`, the inbox's line `by: maws`, the feed `open: 2`, one envelope (the
plugin's prompt), the agent's reply quoting the answer, the lookup `delivered` and `answered`; 6a, after 15 s with no
request the spine `loaded` with the same `loadedAt` and no release logged, the agent's fourth question told on the feed
(`open: 3`) with no request sent (two `pong`s answered the endpoint's pings); 7, `ack accepted`, the entry `applied` with the first
put's verdict time, `closed.q1` unchanged, one envelope, no new turn in 15 s; 8, `summary: null`, `grade`, a new
subscription's snapshot empty, the summary told again; 9, the entry `queued` and the view's `q2` carrying it; 10, no
process names the scratch.
