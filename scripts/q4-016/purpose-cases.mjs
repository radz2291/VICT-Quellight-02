const cutoffQuote = 'From now on I want this room for release ticket triage';
const cutoffContext = 'Background detail for this review. '.repeat(70).slice(0, 2000 - cutoffQuote.length - 2);

export const purposeScenario = Object.freeze({
  original: 'This room is for drafting the Lumen import review handoff.',
  intent: 'My goal for Lumen is a checklist that I give final approval to. Nadi checks wording only.',
  attunement: 'When you help me draft a handoff, first ask what I saw in one failed row before you suggest a check.',
  oneOff: 'I observed the import treating a header-only row as a data record.',
  limited: 'For this checklist only, use this room to test spreadsheet imports.',
  cutoffQuote,
  cutoffSource: cutoffContext + '.\n' + cutoffQuote + ' for this week only.',
  long: 'From now on I want this space to cover each of the import teams’ release readiness reviews including the weekly triage of compatibility reports and the design work for validation followup.',
  compactLong: 'From now on I want this space to cover each of the import teams’ release readiness reviews',
  redirect: 'I want this space to be where we review readiness across every import release from now on.',
});
