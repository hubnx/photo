// A phone stops a page that takes too much memory and loads it again, without a word to anybody. The tab's own history entry
// outlives that, so it notes what such a stop would cost: a running job, or changes not saved yet. Nothing is kept once the tab is gone.

export type AtStake = 'job' | 'changes' | null;

/** Read at the start of a page: what the one before it had at stake when it was stopped. A page that is left for good takes its note away. */
export const lostInStop = (): AtStake => (history.state as { atStake?: AtStake } | null)?.atStake ?? null;

export function noteAtStake(atStake: AtStake): void {
  if (lostInStop() === atStake) return;
  try {
    history.replaceState(atStake && { atStake }, '');
  } catch {
    // Safari takes only so many in half a minute, and the job matters more than its note.
  }
}
