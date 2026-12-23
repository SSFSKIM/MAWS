# Tool rows that say what happened

Status: approved by the owner on 2026-12-23 ("Build it"), messages in two lines as drawn. Picture: [mockups/tool-rows.html](../../../mockups/tool-rows.html) (Today and New, dark and light, every row opens).

## Purpose

The owner supervises many sessions and no longer reads code. A row of the transcript has to answer three things without being opened: what was done, whether it went well, and who else is involved. Today a closed run counts calls ("Ran 7 commands") while each call carries a good sentence nobody sees, a failure is the same grey as a success, and the tools the owner uses to direct other sessions read "Used MessageAgent" and open to JSON.

Sources: Claude Desktop's sentences and outcome words, T3 Code's outcome of the whole turn. Neither makes a failure visible while the work is folded; MAWS does.

## Binding

1. **One quiet line stays the unit.** No cards, opens in place at full height, marks in the gutter. Earlier rulings hold: no "exit 0", two parts at most in a run's line, a refusal is never folded, a finished thought keeps its time, runs keep the first call's id.
2. **A run's line says what was done**, in the words of its calls, never only a count: up to two calls, those that changed something first, then checks, then reading. After it, facts read from the results: lines changed, a test result, the number of steps.
3. **A failure is red only while it stands.** A failed call that a later call of the same kind and subject repaired is marked inside the opened run and not on its line. One that stands names its reason on the run's line and in the turn's last line, and pressing it goes to the call. The reason is the first line that says something, not "Exit code 1".
4. **A message shows the message.** Direction in the gutter, who (each name opens the session), its state, and the first two lines; the row opens to all of it. Delivery is mentioned only when it failed or is held. A message that arrives has the same shape. Wrapping tags never show.
5. **State is live only where it is useful and never rewrites history.** A session's present state shows on the newest row that names it; older rows show it on pointing. A list says when it was made.
6. **Lists are lists**: sessions (state, name, what it does, project or machine, age; Open and Message on pointing), machines (online or since when, sessions working and open, whether this project is there, New session here), agents (outcome, name, the report's first line or what it does now, time), web results, found sessions.
7. **Unknown tools** read the title or description the model gave, then the server and tool. Opened: the fields as a table, raw data one press further.
8. **Parsing is lenient.** Several of these tools return plain text whose wording changes with a plugin. A result that does not parse shows its input well and its text as it came. Structured results win when present. Nothing is guessed.
9. The words of a line stay one function shared by the line, find and copy.
10. **The turn's last line gives outcomes**: time, files and lines, tests, pull request, what still fails. It no longer repeats the run above it.

The to-human view keeps its fold and its summaries; opened, it shows these rows.

## Provisional

- Consecutive agent starts share one row, open while any works.
- Consecutive calls that return pictures share one row with up to four small pictures.
- Known commands read as what they did (a pull request opened, a commit, a task put on the owner's board, a test run), from the command and its output together, and never claim success the output contradicts.
- A row's live label holds at least two seconds; seconds show from five.

## Acceptance

- On ten real sessions of the owner, no closed line reads only "Ran N commands" or "Used <tool>" when a call in it has a description, title or known shape.
- Every standing failure of a finished turn is named in red in its last line; a repaired one is not.
- Sending, listing sessions, listing machines, starting, searching and stopping sessions show no JSON when opened, on this engine's and plugin's present formats, and their raw text on an unknown format.
- Folded rows mount no result bodies; long-transcript scrolling and the row anchoring tests stay green.

## Progress

- 2026-12-23: approved; the build starts from this commit.
- 2026-12-23: built as bound on `ux-tool-rows`, over `ux-staging-8`; one whole-branch review, its findings fixed.

## Outcomes & Retrospective

**Built.** Every binding point and every provisional one. Added on the way, from what the app already holds and with no read of its own: how a pull request or a board task a line names stands now.

**Held against real sessions.** Eleven were read through the model, not in the app. A closed line reads "Ran a command" only where the call has no description, title or known shape.

**What the build settled**
- A failure is repaired only by steps known to have gone through. A pipe, a `;` or a `||` hides a step's result, and a check over fewer files, or one step of several, answers nothing. This leaves some repaired failures red; the other error hides one that stands.
- A check whose exit code a pipe took fails by its own words ("error TS", "Build failed", a printed exit code). Where they say nothing, the line keeps the model's words and the call repairs nothing.
- An exit code is not always a verdict: a search or a listing that found nothing, a pipe closed early and a watcher's end are none.
- An agent whose own turn is over while work it started goes on is still working, and its row says on what, in the agents' card's words: both read the session's task graph, since the events say such an agent finished.
- A pull request, a merge and a board task are rows of their own, whatever run they were made in, since they go on standing.
- A refused call keeps its exact command; a relay to a listed session goes through this session's MessageAgent.

**What differs from the picture**
- A failed call that stands alone has no ✕: its words are red already. The mark is inside an opened run.
- Names carry no `@`. A listed session's "held" reason is the line's title. An agent alone is its own line, not a list of one.
- An inbound message says how long after the question it came, and keeps Reply.

**Left**
- A message opens and closes with no motion.
- A send's own `summary` is shown nowhere.
- A background command stopped after the last turn reads "in the background" when it is read from the file, since its end is only a queued notice.
- Facts are copied with a line but not searched.

**Looking back.** Reading outcomes from a command line needed a model of it (which step ran, whose exit code this is) rather than patterns over its text; the first version compared words, and the review found six ways it could hide a failure. Reading real sessions found more wrong lines than the tests did.
