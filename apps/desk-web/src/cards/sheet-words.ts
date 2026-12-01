// The words the phone's sheet adds around the app's own components (the question sheet's C6.3,
// docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md V24 and §Q6): the session's address when it is not on the
// person's cards, the part's `unavailable` state, a pairing that is another person's, the two notes for an act that was
// not applied, and why a Send was not sent. The components draw their own words (`SHEET_WORDS`) and their own "Not sent."
// above each reason here, so a reason is the reason alone. The owner sees these on the built screens (M6); a change they
// ask for is made here.
export const SHEET_CARDS_WORDS = {
  // V24: the session's address, where the member's listings do not name that session on that machine
  notOnCards: 'This session is not on your cards.',
  notOnCardsHint: { before: 'Answer its questions in its terminal: ', command: 'sminos sheet', after: '.' },
  // V24: the part's `unavailable` state, and a door the machine says is not available, in Send's place
  unavailable: 'This Mac cannot show its sheets right now.',
  // V23a: the Device panel, for a browser whose device record is another member's than the one signed in
  otherPerson: 'This browser is paired as another person. Forget that pairing to use it as you.',
  // §Q6: an act a whole view shows was not applied (its question still open, its queued line gone)
  notApplied: (id: string) => `Your answer to ${id} was not applied.`,
  notDismissed: (id: string) => `${id} was not dismissed.`,
  // §Q6's outcome table: each a reason alone
  sent: {
    passkey: 'The passkey was not confirmed.',
    notShown: 'This card is not shown whole on this phone.',
    noRoom: 'This browser has no room to keep the Send.',
    notHeld: 'This Send is no longer held on this phone.',
    notConnected: 'Not connected to this Mac.',
    noWord: 'This Mac has not said what became of it.',
    expired: 'This Mac did not take it in time.',
    refused: {
      class: 'This phone may not answer this session.',
      'step-up': 'This Mac did not accept the passkey’s approval.',
      'read-only': 'This Mac is read-only.',
      'state-too-old': 'This phone’s copy of the org is too old for this Mac.',
      malformed: 'This Mac could not read it.',
      removed: 'This session is no longer yours.',
      unavailable: 'This Mac cannot take it now.',
    } as Record<string, string>,
    otherRefusal: (reason: string) => `This Mac refused it (${reason}).`,
  },
} as const;

/** A refusal's reason as the sheet's note says it. */
export const refusedReason = (reason: string): string => SHEET_CARDS_WORDS.sent.refused[reason] ?? SHEET_CARDS_WORDS.sent.otherRefusal(reason);
