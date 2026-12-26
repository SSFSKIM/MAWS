# Files on the local page: videos that play as they load, and the files a message links

**The owner's words** (2026-12-25, to the Messages page's session): "message page -- do we have file links? also check task page -- videos are very slow and not being opened". Answered the same day: a file link would open "the picture, video, text or Markdown file on the page, as linked files on the Tasks page do", and a video would start "playing as it loads, with no overall time limit".

## What was wrong with the videos

Pressing a video on `/tasks` waited for the whole of it, twice over. `mawsd` ran `sminos task file <id>` into a copy of its own, with ten seconds for the run; then the page fetched that copy whole into memory before it drew the player. Measured on the owner's Mac on 2026-12-25 (load average about 600):

| | |
| --- | --- |
| `sminos task file`, 31 MB / 44 MB / 61 MB | 7.5 s / 13.6 s / 21.1 s |
| the same for a file of 1.4 KB, and for an id that does not exist | 14.2 s, 7.6 s: the command's start is most of it |

So a video past some 35 MB never came, the page said it could not be shown, and nothing on the card asked again. One task held five videos, 232 MB. Every one of them begins with its index, so a player can start on its first megabyte.

## Three changes

1. **A file is read where sminos keeps it.** The Task Board's B7 (Y19) had every byte come through the command, so that MAWS depended on nothing under the sminos home. The place is part of sminos's published set (`types/tasks/README.md`: `$SMINOS_HOME/tasks/files/<id>.<extension>`, a linked copy `<id>.linked`, "never changed after it is written"), so reading it there leans on the same contract the board's records do. The service opens it without following a link, holds it as an open file and answers pages from it: no copy, no command, no bytes of the held copies' bound. The command stays for a file not found there, and its limit is now on silence (30 s with nothing printed), not on the whole. This serves the app's board and every picture as well.
2. **A video is played from an address.** The page asks for one with its credential and gives it to the `<video>`, which reads it in ranges as it plays.
3. **What failed can be asked for again.** A file that could not be had just now, or a video that did not play, offers "Try again". Bytes that are gone stay so.

## An address for an element

A `<video>` or `<img>` cannot send the pairing's credential, and the page keeps no cookie. So `mawsd` answers a paired page's request with `/media/<ticket>`, as the sealed frame's tickets work (`frames.ts`): 32 random bytes; at most 32 a browser, the least lately read dropped; all of a browser's gone at its unpair; never counted as the browser's use, never logged. `src/mawsd/sheet-page/media.ts` holds them.

The page's four rules (the question sheet's composite, §8.2) hold:

- **Host and Origin**: the address is served on the page's own Host and refuses another's Origin. The two requests that make one are writes: exactly the page's Origin, then the credential, and the pairing asked for again once the file was had.
- **Pairing**: the ticket is the capability, and it is worth nothing once its browser is unpaired. It never leaves the page: the standing `Referrer-Policy` is `no-referrer`.
- **No document**: a file goes out as one of the seven picture and video kinds its bytes begin as, as `text/plain`, or as bytes to save with an attachment's header, with `nosniff`. An HTML or SVG file is text.
- The policy gains `media-src 'self'` beside `blob:`.

A range of a picture or video is answered at most one megabyte at a time. A player left paused stops reading; were its answer the rest of the file, the server's stall watch would end the connection ten seconds later and say so in the log.

The question sheet's own videos (its C9) and the app keep the whole-file road; `AttachedFileHost.stream` is there for them to take.

## A message's file link

On `/messages` a link to a file, or an image by its path, opens on the page. Everywhere else a message is drawn (Fleet's inbox) it stays its plain name.

- **Which files.** `POST /api/messages/file` names a message of the journal and the link's path, and the service opens the file only if that message's own words link it, by the rule the app already has for the files a transcript names (`linkPaths`, `src/shared/files/named.ts`). A path only mentioned, or changed on the way, opens nothing. The path is absolute or begins with `~`.
- **What opens.** A picture or a video at full size; text up to 1 MB in the reader the Task Board has for linked copies, a Markdown file drawn and any other as it stands, at the line the link names (`#L42`); for anything else, or longer text, a Download. A video of any size plays. An HTML file shows its source.
- **As it is now.** A board's linked copy is the file as it was when the task was written; a message keeps none, so its link opens the file as it is at the press, and the reader says when it last changed. A file since deleted or moved says it is no longer there, and a folder that it is one.
- It is read a page at a time, opened for each and closed again, and only while it is the very file the press found (its device and inode).
- A link written as a `file:` address stays its plain name on the page, whose Markdown reads none as a path (2 of the 7,921 entries in the owner's journal have one; 1,623 link a path).

## Acceptance

1. A 60 MB video on a task starts within about a second of its press on the owner's Mac, and playing goes on past the first megabyte.
2. After a failed try the card can be asked again without leaving it.
3. Each kind of file a message links opens as above, and a path the message does not link opens nothing, whoever asks.
4. The two asking routes and the address refuse another Host and another Origin; the address answers nothing once its browser is unpaired.
