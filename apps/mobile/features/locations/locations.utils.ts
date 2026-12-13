/** "just now" (< 1 min), "N min ago", "N h ago". Future/invalid times read as "just now". */
export function formatUpdatedAgo(observationEpoch: number | null | undefined, nowMs: number): string | null {
  if (observationEpoch === null || observationEpoch === undefined || !Number.isFinite(observationEpoch)) {
    return null;
  }
  const minutes = Math.floor((nowMs - observationEpoch * 1000) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.floor(minutes / 60)} h ago`;
}
