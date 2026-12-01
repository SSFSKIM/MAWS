# Question sheet, C6.3 — the look kit (2026-11-30)

> **For:** the owner's look at the phone's sheet before C6.3 lands (`docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md`, M6; acceptance clause B19). The landing's pull request is not merged until the owner's yes is in that document's Progress.

Two parts: the built screens, which a rig photographs on any Mac with no person and no phone; and a sitting on the owner's own phone, for what only a real phone shows.

## The built screens

The rig is `apps/desk-web/e2e-hub/cards-sheet.shots.ts`, run by its own config (nothing in the gate names it). It drives the built page on desk-web's local harness (the hub's local runner, MAWS's real endpoint, the machine's real sheet service over invented records) in Playwright's WebKit, the engine of the phone's browser, and in Chromium, each at a phone's viewport (390 × 844 CSS pixels at 3×, touch, no hover), light theme. Every record, title and word in the pictures is invented. From a checkout of the branch, its dependencies installed:

    pnpm build && pnpm --filter desk-web build
    pnpm --filter desk-web exec playwright install webkit chromium    # once, where Playwright's own browsers are missing
    SHOTS_OUT=<a new directory> DESK_E2E_CHANNEL=chromium \
      pnpm --filter desk-web exec playwright test -c playwright.sheet-shots.config.ts

Each picture is `<browser>-<nn>-<scene>.png`, `<browser>` being `webkit` or `chromium`; `_shots-<browser>.json` beside them lists each scene's title, whether it was reached, and the commit. A scene that could not reach its state leaves `_miss-<browser>-<nn>-<scene>.png` instead, and the run goes on.

| nn | scene | what it shows | look for |
|---|---|---|---|
| 01 | `board` | The cards list: each session whose questions wait, with its count. "Release 2.4" counts its three questions and one permission | a session with only sheet questions sits on the board like any other |
| 02 | `session-cards` | "Release 2.4" opened: the permission's request card above the session's sheet of three questions | how the sheet follows the request cards |
| 03 | `sheet-draft` | The same sheet, its first question answered in draft (an option picked, not sent) | the picked option, the recommended mark, the question's description lines |
| 04 | `send-foot` | The Send's foot, with two answers in draft ("Send 2 answers"), one of them typed | where Send sits at the sheet's end, and its label |
| 05 | `options-preview` | A card whose options carry previews: the recommended option's preview, under the options at this width | the preview's box and its code block on a phone |
| 06 | `reference-open` | A question's references, one of them (lines of a source file) open; its body is fetched from the Mac only when opened | the line numbers and the text at this width |
| 07 | `queued-take-back` | A stopped session's answer, sent: "Queued. The session is stopped and gets this when it resumes.", with Take back | the queued state and Take back |
| 08 | `pending-receipt` | A long typed answer, accepted and not yet delivered: its receipt, cut as the phone carries it, and "Accepted. Not delivered yet." | the receipt's cut |
| 09 | `too-large-card` | A question too large for the phone ("Too large to show on this device."), beside one that fits | that the sentence reads as a card's state, not a fault |
| 10 | `too-large-reference` | A reference too large for the phone, opened | the same sentence in a reference's place |
| 11 | `unavailable` | A session's cards while the Mac cannot show its sheets: "This Mac cannot show its sheets right now." | the sentence (V24's, the owner's to approve) |
| 12 | `unreadable` | A sheet written by a newer sminos: "This sheet was written by a newer sminos." | the components' own sentence on the phone |
| 13 | `not-on-your-cards` | A session's address that the person's cards do not name: "This session is not on your cards." and "Answer its questions in its terminal: `sminos sheet`." | the title and the hint (V24's, the owner's to approve) |
| 14 | `not-sent-refused-bound` | A Send held while the Mac was busy, sent again after its question changed: "Not sent: The sheet changed since this was shown. Nothing was sent.", the draft kept on its card with "You wrote this before the question changed." | the note and the kept draft |

The sentences of V24 and §Q6 (scenes 11, 13 and 14, and the Device panel's "This browser is paired as another person. Forget that pairing to use it as you.", not pictured) are the owner's to approve or change; a change is made in `apps/desk-web/src/cards/sheet-words.ts` or desk-web's layout, never in the components, and the rig is run again.

One exception, by the owner's ruling of 2026-12-01 on scene 08: a cut receipt ends with an ellipsis on the phone and in the app alike, so that change is made in the shared components (`OutcomeCard`, the transcript row, the page's outline) and `src/shared/sheet/words.ts`. The mark is drawn only; every receipt a record, a part or a delivery carries stays the text's first 80 code points with no mark in it. It is drawn only where the text is known to have run past them: the whole text is held, or the phone's part says so beside the receipt (`receiptCut`, set where the endpoint cuts the pending outcome). A closed question's receipt, which sminos writes alone, draws none (the tracker's row of 2026-12-01).

## The sitting on the real phone

Arranged by the coordinator with the owner; it needs no one else.

**Set up, before the owner is asked.**

1. Deploy the branch's build to the hub's staging deployment, and nowhere else: `pnpm build && pnpm --filter desk-web build`, then `deploy --config deploy/staging.json --assets <the checkout>/apps/desk-web/dist`, as `apps/desk-hub/deploy/README.md` gives it ("Deploying the hub"). Production is not touched.
2. On the second Mac: a MAWS build of the branch whose `mawsd` runs with its endpoint enrolled in the staging org (the README's step 5, "Enroll each of the owner's machines"), and a sminos with the sheet. Its endpoint's `h2` lists `rl2.sheet-cards` (`mawsd status`, or the endpoint's log at the channel's admission).
3. On that Mac, a scratch terminal session in a scratch project, with the sheet's setting on, owned by the owner's member, that has taken the sheet and asked three questions in one call: one with options and a recommended one, one whose options carry previews, one that references a file of the project. Nothing of the owner's own projects is used.

**With the owner.**

4. The owner opens the staging hub on the phone, signs in, adds it to the Home Screen, and pairs the phone from the Device panel (the README's step 4, "Pair the phone"; the staging sitting there gives each tap). The phone was asked for a passkey once, at pairing.
5. The board shows the scratch session with "3 waiting". A push for it arrived when the questions were asked, or arrives for the next one (step 9).
6. The owner opens the session: three cards, in the order asked. Opens the reference: its text.
7. Answers the first question and sends: **one passkey sheet** for the Send; the card reads queued, then accepted; the session's agent receives the answer; the board reads "2 waiting".
8. Dismisses the second: **one passkey sheet, at the press**. Answers the third and, before the session takes it, presses Take back: **one passkey sheet, at the press**; the card is a draft again.
9. Locks the phone. On the Mac, the session asks one more question. **One push** arrives on the locked phone, once; tapping it lands on the session's cards with the new question.
10. Types a long answer in the text field and sends it, over the phone's cellular connection (Wi-Fi off), noting the time from the gesture to "Accepted".

**What to look at there**, which no picture shows:

- The passkey's own sheet for each act: one gesture per Send, and one at once for a lone Dismiss and a lone Take back (the owner's ruling "Ask at once"), and how that feels in use.
- The page as the phone's browser and its installed web app draw it: the safe areas, the keyboard over the text field, the text field growing as it is typed into.
- A push arriving with the phone locked, once per ask, and its tap landing on the session.
- The time from the gesture to "Accepted" over a cellular relay.

**After.** The scratch session is closed and its project removed on the Mac; the phone's pairing on staging is the owner's to keep or forget. What the owner asks to change is made on the branch and the rig is run again; their yes, with its date, goes into Progress.
