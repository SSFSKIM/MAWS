# Hosted Messages: execution report

Spec: [2026-12-27-hosted-messages-design.md](2026-12-27-hosted-messages-design.md). Acceptance 1 to 11 were the execution's; staging (12) and production (13) follow below.

## What was built

**The machine's half**, PR #1311, on master as d8daad2a04, off by default then; on since #1343.

- `src/shared/inbox-store/`: the record shapes and the press lines, the one seam between the machine and the page.
- `src/services/messages/inbox.ts` makes the records from what the Messages service counted; the service gained `inbox` (what is shown now, the records, a read by name, a door's reply).
- `src/mawsd/inbox-seam.ts`: the switch, and the mark by which an idle spine is left unloaded.
- `src/endpoint/inbox/kind.ts`: the kind. `src/endpoint/message/door.ts`: the words door's waits and refusals, taken out of the `message` kind's press so that both use one.
- `press-check.ts` and `rl10/press.ts` ask the machine's ownership beside leave to converse, held words among them.

**The page**, branch `hosted-messages-page`.

- The local page's list and project view, shared (`src/renderer/src/messages/`), over a store of the hosted copy (`apps/fleet-web/src/places/messages/`). Messages first, Questions and Tasks beside it where some machine syncs them, no Channels.
- `src/shared/store-client/copy.ts` can hold a kind's records by name until asked for them, reads records and presses side by side, and publishes each press's answer as it is read. The MAWS app uses this client too.
- Fleet View's inbox, its mount, its addresses and the pushes of the `message` kind are gone from the site.

## Acceptance

| Item | Seen by | Run |
|---|---|---|
| 1 | `apps/fleet-web/e2e/messages.spec.ts`, "the site opens on Messages…"; it also follows an open question's link to its sheet | 52098949688 |
| 2 | the same, "7,000 messages of 9 MB…" | 52098949688 |
| 3 | the same, "with its Mac away…"; `store.test.ts` and `copy.test.ts` for the answered mark before a new head | 52098949688 |
| 4 | the same, "Mark all read names what the list held…" | 52098949688 |
| 5 | the same, "an agent's HTML, script link and diagram…" | 52098949688 |
| 6, 10 | `test/endpoint/inbox-store.local.test.ts`, "6 and 10": built daemons on the hub's local runtime | 52063667713 |
| 7 | the same file, "7" | 52063667713 |
| 8 | the same file, "8, 9 and 11", with `press-check.test.ts`, `rl10/press.test.ts` and the store's own press suites | 52063667713 |
| 9, 11 | the same file, "8, 9 and 11" | 52063667713 |

The app’s own Inbox over the changed message view: `e2e:layout`, run 52095976792, on the commit before the second review’s fixes, which change nothing the app draws. The page’s runs are on b73a83218c; what follows it is documents alone.

Pictures of the page at 1280 and 390 px, beside the local page's, were taken on CI and compared by eye; they are outside the repository.

## What differs from the approved text

- **Two rules went as section 3 was rewritten**, and the design's owner has since kept them out, in the spec's words: a reply whose message the machine no longer holds is still delivered, and refusing a Reply to an open question is the page's.
- **Reply words:** a machine with one owner sends only the words of replies made since that owner was its only one. A page shows a reply whose words are held back by its time and state, and says where they are.
- **A read's receipt** names the messages the machine could mark, not all it was asked to.
- **A held reply's reason**, sminos's sentence, is in the head.
- **Messages leave the hub** up to 75 minutes before their thirty days.

## Reviews

Each landing had two rounds at high. The machine's: nine findings, then six; the page's: seven, then four. What was not fixed:

- three rows of `docs/tech-debt-tracker.md` (Hosted Messages, #1295);
- a reply in flight at the door while a machine's owners change from two to one is taken as the remaining one's;
- a reply kept while a rebuilt index lacks its message reads as read on the Messages lists, but the app's session list can show that session unread until it is opened.

## Staging (acceptance 12, 2026-12-28)

The deployed hub and site behind the real sign-in; one enrolled Mac with its own daemon, sminos 1.151.0 and real Claude Code sessions, the model alone scripted; a browser with a software passkey.

| What | Seen |
|---|---|
| The list after sign-in | 1.4 s after the sign-in's answer |
| Read on the Mac's local page, then on the site | 2.8 s |
| Read on the site, then on the local page | 8.6 s |
| A reply to a running session, and to a stopped one | once each, with its quote; the stopped one was started for it, where the machine's sminos policy lets it be, and otherwise the site says that it is held and why |
| A reply to one of four unread messages | the other three stayed unread |
| A question with one answer and one with several, with text | the live session heard both; the page followed in 3 s |
| A picture in an answer | on the Mac's own sheet, byte for byte the store's |
| A task: Done with a note, and Defer | applied; the session that asked was told of Done |
| A reply, an answer and a Done pressed with the Mac's daemon stopped | "waiting for ‹Mac›", all applied within a minute of its start |
| An answer and a Defer pressed with sminos stopped and the daemon up | applied once sminos ran |

It showed two faults, both mended in #1328: a session the app had never seen had no title, no project and no unread mark; and every row of Questions read "Session ‹id›".

A stopped session is only started for a reply if sminos is installed as a plugin in that machine's settings. One given on a command line alone is started without it, does not hear the reply, and the site still says "You replied".

## Production (acceptance 13, 2026-12-28)

Both of the owner's Macs send their messages, questions and tasks. The kinds were switched on by hand, the first Mac in the morning and the second at 17:41 KST, the same day on the owner's word; #1343 (e0263d7ed9) turns them on in the build.

| What | Seen |
|---|---|
| Messages, by project and day, each Mac's journal against the list the hub took | 48 of 48, and 193 of 193 |
| Tasks, each Mac's own board against that list | every open one there (3 and 19), none more than the board has (4 and 200 with the closed) |
| Open questions, each Mac's sheets against that list | none on one Mac; 2 on one sheet on the other, there |
| The owner on their phone, 18:00 to 20:17 | 46 reads, 4 replies and 7 answers, each applied by its Mac; the Macs' own unread counts fell with the reads |
| A subagent's message in a terminal session (#1312) | in the Mac's journal 1 s after it was sent, listed once and unread, its list sent to the hub 11 s later |

What was compared is which records there are, not their words, whose digests the hub checks. The unread counts on the page itself were not read beside the Macs' own: the one paired browser is the owner's phone.

**A switch in the service's file does not hold.** A packaged app's launch writes that file whole, so opening MAWS on the first Mac dropped the three variables, the kinds said they were off, and its lists were gone from the page for half an hour. Until a build held the default, the variables stood in the login session's launchd domain, which a launch leaves alone and a reboot clears. Since 2026-12-29 both Macs run such a build with none set, and the comparison above, made again, matched.

## Not verified

- A Mac that sleeps: its daemon was stopped instead.
- The app's own window beside the site: its service is the local page's, which was compared.
- A Linux host as the machine. Nothing in the kind asks the platform, and the process suite ran on Linux, but no enrolled host has run it.
- The refused reply's Dismiss and "Edit and send again" were clicked in a browser once, while the pictures were taken; the lasting tests of them are the store's own.
- The notifications prompt, which headless Chromium does not show.
- An idle machine loads its spine when messages reach thirty days, once an hour at most; nobody has measured what that costs on a machine in use.

## Slips on the way

- The first landing's PR body held a closing word beside the ticket's number, and the ticket closed as it landed; the design session opened it again.
- One worker stood three hours in a command that never started. Nothing was lost.
