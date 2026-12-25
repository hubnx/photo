// A phone stops a page that takes too much memory and loads it again, without a word to anybody. The tab's own history entry
// outlives that, so a job is noted there for as long as it runs. Nothing is kept once the tab is gone.

/** Read at the start of a page: the one before it was stopped in the middle of a job. A page that is left takes its note away. */
export const wasStoppedAtWork = (): boolean => (history.state as { isWorking?: boolean } | null)?.isWorking === true;

export function noteWork(isWorking: boolean): void {
  if (wasStoppedAtWork() === isWorking) return;
  try {
    history.replaceState(isWorking ? { isWorking } : null, '');
  } catch {
    // Safari takes only so many in half a minute, and the job matters more than its note.
  }
}
