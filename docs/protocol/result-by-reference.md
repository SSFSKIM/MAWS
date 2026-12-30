# A result by reference

Contract X10 of [RW10](../doperpowers/specs/2026-12-30-rw10-supervision-depth-peers-design.md). For whoever carries something larger than a message. A reference **names** something. It never gives a right to it, and it is never a path.

## Whose, and which

The machine goes beside a reference. On it, the same member and device ask again, under the same enrollment. The machine judges the right again on every part, including the last. A cut link can change the channel; it cannot change any of these.

| What | What names it | What must still hold |
|---|---|---|
| A tool's result, a picture or a file in history | The conversation, branch, agent if any, and event in the window (X9's `omitted` names that event); for a block, its number too | [X8](whose-session.md)'s view of the conversation that produced it, not just of the session in the tab. The machine finds the row there. A spill belongs to that row and that conversation's own store, never to whoever can name the path in its text |
| A job's output | The conversation and the job the machine reported in it | The same view, and the same job. Stop is a separate press, on that job in the launch shown, where offered |
| A person's attachment | The intended session and message, and the attachment in it | The right for the act that takes the attachment. A question or a task keeps its own, narrower right |
| A file being saved | The save's session or [X7 binding](folder-binding.md) and the original save, including its checkout and expected hash | The right for that save. Its destination is still checked by the file service; no other file can be read or written with a part |

A read names the result and a byte offset. The answer says which version, how many bytes in all, where this part starts and how far it goes. A continuation names that same version. Never splice two versions: a change says **changed**, a missing result **gone**. A live tail can ask afresh for the latest end; it isn't a continuation. A caller without the right learns neither which is there nor how big it is.

**Reading a result.** With `rl2.results` and an engine host that offers `engine.results`, ask `history.window` for `results: true` to get the identity of each omitted event, including its digest and the picture size when known. `history.result` reads up to 512 KiB at a time (plus up to three bytes to finish a character). The first ask names the conversation the host admitted, which can be the verified successor of the one the reader asked for. A later page gives the returned `version` and advances by `length`, never by the requested amount. That version is for the same reader, device, enrollment, conversation, agent and item. Only the host can renew a lost reading, for that occurrence and version. The same live or ended ownership check as for the window applies before reading and again before releasing each part.

An older app gets its original window shape. Against an older machine, the new app keeps what is already in the rows, but cannot retrieve an omitted picture, spill or job by reference. Updating the app alone does not give the machine the new reader. A host restart loses the read cache, not the transcript: reopen a changed result rather than appending it to an older version.

## In the other direction

A part carries `{ id, sha256, bytes, offset, data }`: a fresh transfer id, the digest and length of the **whole** in bytes, the byte offset and this part's bytes in base64. The target and the act stay beside it, unchanged. Only the next offset advances it. An unfinished transfer is bounded, temporary and not an effect. A missing prefix, another version, a gap or a digest mismatch cannot commit anything.

**On a cut.** A read can continue when the link returns. While a save or terminal upload is sending its parts, the five seconds count from loss of the channel, not from the press. This includes the gap between a confirmed part and the next. A short cut can resume from the confirmed offset. Past that it abandons the prefix, says it was not saved and leaves the edit in the editor for another press. If the final operation might already have gone, it asks what happened instead; an unknown save must never be reported as not made.

For example, `rl2.save-parts` offers `files.writePart`, `files.writeOutsidePart` and `folder.writePart`. Each takes the corresponding save's fields with `part` **instead of** `content`. Never send an empty save to a machine that might ignore a new field.

```jsonc
// folder.writePart
{ "binding": "f1.…", "path": "/project/notes", "expectedHash": "…", "checkout": "…",
  "part": { "id": "…", "sha256": "…", "bytes": 5242880, "offset": 0, "data": "…" } }
// → { "status": "more", "offset": 2097152 }
// … the last part → the ordinary save's answer, including a conflict
```

A save takes at most 8 MiB of UTF-8, the editor's existing limit. Over that, “content too large”. Each part but the last is exactly 2 MiB. Before reserving memory the host checks the first part's grade, shape and declared whole length. The machine keeps at most two unfinished saves per device (16 MiB), 16 in all and 64 MiB in all, whichever comes first; “this machine is busy with other transfers” beyond either. An idle minute or a restart drops the prefix: “the unfinished transfer is gone”. No staging on disk.

Each part goes under X5. After a lost answer ask the original executor about that operation. Only the last part can do the save, once, with the **original** expected hash. It verifies the digest **before** the ordinary [journaled save](../../src/services/files/in-place.ts). A crash before that save touches the file leaves the old file whole. This is an in-place write, not a rename: after an interruption in the write, MAWS recovers from the journal before showing the file. Neither the ledger nor the client keeps a new copy of the text for recovery. A host that has lost the parts says so; an unknown effect stays unknown. Nothing waits to be sent on a later start.

**Terminal attachments.** `rl2.terminal-media` uses the same parts, once for the concatenated raw bytes of one to four images or PDFs. The metadata beside every part gives their names, types and lengths in order. A name is a label, never a source or destination path. The composer’s limits stay: 5 MiB per image, 32 MiB per PDF and 48 MiB encoded per message. Prefixes go to `endpoint.mediaPart`; only `sminos.mediaCommit` can ask the terminal to take the files. Both require converse on the same terminal and the launch shown at the press.

The receiving machine consumes the unfinished transfer only once the bridge’s admission check has returned with the channel and the right still current. An update or restart can discard any unfinished transfer. An older app cannot start a multipart transfer, and an older destination cannot take it: small single-message saves still work, but a larger edit must stay in the editor and the terminal picker says which machine to update. Changing versions must not turn a missing confirmation into a reason to send the files twice.

**After upgrading or rolling back.** Only the operation record, not the attachment bytes or caption text, is kept for recovery. A restarted app can recover the words only from a draft that was kept. An app from before terminal uploads skips an unfamiliar record (a commit with `caption: true`, or the separate `not-sent` caption). It cannot tell from a surviving draft whether the files went. Check the terminal before sending again; upgrading later cannot recreate a record that the older app rewrote away.

The operation on the message record is the final one. It is handed to sminos as an ordinary queued-turn media operation under that same id. The app asks about it even after a long cut or restart; a confirmation leaves only the words of the message, if any, to send. A caption is a second act on the original launch. After a long cut or a window restart, it takes a new press. That press names the launch then shown and never resends confirmed files.

All of it uses [X6](../doperpowers/specs/2026-12-27-rw7-report.md#x6-the-rules) on the shared connection. A part is at most 2 MiB before base64; one in flight per transfer, paced as bulk, in order. The act and its query share one flow, `act:<opId>`. The paced channel breaks even one such part into 8–128 KiB pieces, aiming for at most 15 ms extra in flight; typing need not wait for a whole 2 MiB part on a slow link. Older peers keep their safe single-message operations; a missing ability is a reason to update, not to try a wider read.
