/** Parse "1.2.3" into numeric parts; a non-numeric or missing part counts as 0. */
function parts(v: string): number[] {
  return v
    .trim()
    .split('.')
    .map((p) => {
      const n = parseInt(p, 10);
      return Number.isFinite(n) ? n : 0;
    });
}

/** Compare dotted numeric versions: negative if a < b, 0 if equal, positive if a > b. Missing parts are 0 ("1.2" = "1.2.0"). */
export function compareVersions(a: string, b: string): number {
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** True when the running version is older than the server's minimum (no minimum or unknown version: false). */
export function isOutdated(current: string | null | undefined, min: string | null | undefined): boolean {
  if (!current || !min) return false;
  return compareVersions(current, min) < 0;
}
