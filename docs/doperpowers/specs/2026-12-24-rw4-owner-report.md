# The owner above the link: report

Delivery 2 of [One remote runtime](2026-12-24-rw4-remote-runtime-design.md), in two pull requests: the ready mark, the record and the view states first (`rw4-owner`), then access taken away and the reasons (`rw4-reasons`).

## What a person sees now

Every tab of a session on another machine has a state. The line above it says it when there is something to say, for app sessions and terminal sessions alike.

| The tab's state | When | What the line says | What acts |
|---|---|---|---|
| Current | The machine said that everything up to now was delivered | Nothing | Everything the person may do there |
| Catching up | Its subscription was answered and is not through | "Catching up with X…", once it lasts a second | A message can be sent. A waiting request cannot be answered yet: it may have been answered elsewhere |
| Last known, the connection is lost | At once at the loss | "Reconnecting to X…" once the link says so, 2 s after the loss | A message is held for the next connection, as before. Requests cannot be answered |
| Last known, the machine stopped sending it | The machine ended it, or lost its own service for it, while the link is up | "X stopped sending this session’s updates", or "X answers, but the service that runs its sessions doesn’t" | Nothing. The window asks again at most every 5 s, and at once at the next connection |
| Current, but what waits is not known | The machine could not read the session's waiting requests | "X couldn’t say what waits for an answer here" | Everything but answers |
| Unverified | A machine of before the mark | What it said before this change | What acted before this change |
| Gone: access was taken away | The machine or the org removed it, or this Mac signed out | Its own words, in the middle of the tab (below) | Nothing. The content is gone from every window |

- After a reconnect the tab on screen and the feed of waiting requests are asked for first, the rest after them or after 1 s, whichever comes first. One slow session holds up no other.
- No tab waits out an old timer. Each wait is over when the link comes up, or when a probe finds it healthy.
- A session's history no longer waits for every other open session of its machine.
- Two windows on one terminal session each say their own state, since each has its own subscription.

When a tab is gone, main refuses every read of that session, one on its way included, and it is no longer in lists of what waits, in search results or in question sheets. It is asked for once more when the link returns and each time its tab comes on screen; the words stay until the machine gives it. Unsent messages, notes on a request, answers on a sheet and unsaved edits are the person's and stay, also through a sign-out. They go when another member signs in on this Mac, who would otherwise find them in the box.

## The reasons, word for word

X is the machine's name. The first that applies is said.

| What is known, and who said it | The words | Where |
|---|---|---|
| This Mac has no network (the system says so) | This Mac is offline | The line above the tab, cards, lists; at once |
| The machine answered in another major version of the protocol. It says so before it proves who it is, so nothing but words rests on it | Connecting to X got an answer this MAWS can’t read. MAWS may need an update on one of the two Macs | The same; at once |
| The connection was lost less than a minute ago | Reconnecting to X… | As before |
| The first attempt is not answered yet | Connecting to X… | As before |
| The machine doesn't answer, and the hub's sign-in of this Mac has run out (the hub's own refusal) | X doesn’t answer directly, and this Mac’s hub sign-in has expired. Sign in again in Settings | After the minute |
| The machine doesn't answer, and the hub no longer takes this account | X doesn’t answer directly, and the hub no longer admits this account | After the minute |
| Neither answers | Neither X nor the hub answers | After the minute |
| Nothing more is known, a bare close included | X doesn’t answer | After the minute |
| The machine answers, its service for the session doesn't | X answers, but the service that runs its sessions doesn’t | The session's tab and its closed controls; at once |
| The machine ended the session's stream and gave no reason | X stopped sending this session’s updates | The same |
| The machine refuses a session it never opened here | X can’t open this session | The same; after 8 s, since a session just started there is refused until it is placed |
| The machine took this person's access to one session away | X no longer lets you open this session | In the middle of the tab |
| The machine removed this Mac | This Mac is no longer allowed on X | In the middle of the tab |
| This Mac signed out | This Mac is signed out. Sign in to open this session | In the middle of the tab |
| The org removed this Mac | This Mac was removed from the org | In the middle of the tab |
| The machine left the person's machines | X is no longer one of your machines | In the middle of the tab |

None is shown while either route works.

- **"X is offline" became "X doesn’t answer"** where a tab, a card or a list says why. Whether the machine is on, nobody here knows. The sentences of controls ("Send is unavailable while X is offline") and the chip "offline" keep the word: they name the state, not its cause. So the two can stand together: the line says "X doesn’t answer" and the closed Send's tip "… while X is offline". The word is in about twenty sentences, in main, the window, the task board and the sheet, so they were left; one phrase for both is a wording change of its own.
- **A route's own failure is not told apart** ("refused", "timed out", "the hub says it isn't connected"). None of it is proven, and a person can do nothing different with it.

## What the spec left open, and what was decided

- **The mark** is a message of its own on a subscription, `ready {sub, at, unknown?}`, for a peer that lists `rl2.ready-mark`; each side lists it and each side checks. The endpoint sends it once per opening and once per resume, in the subscription's own order, after its events and its state parts. It comes when nothing changed.
- **A part that cannot be read does not hold the mark back.** `unknown` names it, the endpoint reads it again after 1, 4 and 15 s, and a new mark follows when it has it. Only the waiting requests change what the window offers.
- **The machine's own service going away** is a pause with the reason `service`, sent at once; the next mark ends it. An end says why in `why`: `service`, or `not-running` for a session with no launch, which is the idle stream it was.
- **The mark is about the session's own stream.** Its waiting requests come by a feed of the whole machine. So on a machine that sends the mark, main calls a view current only once that feed has caught up on the same channel too, or says that the requests are not known if the feed failed.
- **State at once, words later.** At a loss the state and the closed answers are immediate. The words wait for the link's own 2 s, so a short drop does not flash a line.
- **The 1 s for the background** is a bound, not a delay: background views go when the ones on screen were served or failed.
- **History reads** that the link failed to carry are asked again by main while the link is up. A window asks again only after the machine came up again, so the two never double.
- **A send** is still held through a loss. It closes when the machine is reachable and stopped vouching for the session, since nobody could see what it did.

- **Whose word takes access away.** The machine's `removed`; its `grade` on a subscription it had granted; five `grade` refusals in a row where it had not on this connection, since a machine that is still placing a session, or has just restarted, refuses it the same way; the link's own refusal; the machine leaving the roster. A changed enrollment (another org, member or device) empties the roster first, so nothing read as the one before is carried over.

## Machines of before this

A machine without the capability is `unverified`: its tabs look and act as they did, nothing says "current", and no answer is closed for want of a mark. The old end of a stream (`unavailable`, no reason given) stays the idle stream for an app session. One thing did change for them too: a terminal session whose machine ended its subscription closes its controls at once, where it was after 2 s.

An older app on a machine of after this gets no mark and no new reasons: the endpoint sends them only to a peer that listed the capability.

## Measured

The 2 s drop of delivery 1, by the same rig on hosted Macs, 30 of each: milliseconds from the route's return until a person can act, median / 95th percentile / longest. "Before" is [delivery 1's result](2026-12-24-rw4-reconnect-report.md).

| Session, route, how the route failed | Before (`e306d1b5ef`) | With the owner (`ec0ab93903`) |
|---|---|---|
| Terminal session, direct, refuses | 325 / 401 / 447 | 321 / 411 / 666 |
| Terminal session, direct, accepts and drops | 323 / 474 / 475 | 328 / 431 / 446 |
| Terminal session, relay, refuses | 369 / 444 / 499 | 330 / 363 / 378 |
| Terminal session, relay, accepts and drops | 421 / 557 / 558 | 326 / 523 / 543 |
| App session, direct, refuses | 411 / 592 / 928 | 399 / 665 / 944 |
| App session, direct, accepts and drops | 537 / 990 / 1000 | 423 / 637 / 658 |
| App session, relay, refuses | 534 / 728 / 767 | 445 / 595 / 770 |
| App session, relay, accepts and drops | 540 / 930 / 973 | 537 / 660 / 705 |

The link itself is up after 227–324 ms at the median. What an app session still waits after that, about 0.2 s, is its stream's answer and its two reads, which RW5 replaces. No timer is left in it.

## For RW5

- The mark is there: `rl2.ready-mark`, on the stream, once per opening. A light opening ends with the same one, whatever it contains, and `unknown` can name a part that it left out because it could not be read.
- `RemoteView` (`src/shared/ipc/schema/remote.ts`) is what a window is told, by the event `remote.view`; `ownerOf(link).view(…)` in `src/main/machines/remote/owner.ts` is where a stream's subscription gets its state. A new opening that subscribes through it needs no state of its own.
- A read that belongs to a view asks `ownerOf(link).turn(first)` before it goes, and `retry(…)` when the link failed to carry it.
- Main takes a repair read of a part only if nothing newer of that part was published while it was out.

## What stays a list

A window keeps what it read of a session in many stores, one for each surface. Access taken away has to name each of them (`src/renderer/src/lane-b/access-forget.ts`). Main refuses every read and every tab of the session shows the words, so a store left out would hold content that nothing shows. A store that a surface outside the session's tabs reads must be added there. One store of what machines said, with one place to let go of it, would end the list; a reload of the page would too, but it would lose unsaved edits.
