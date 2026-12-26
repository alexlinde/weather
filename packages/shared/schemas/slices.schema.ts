import { z } from 'zod';

// ---------------------------------------------------------------------------
// Vertical slice: the facts of one slice (`X-Facts` header of
// GET /api/radar/cross-section/{ts}.bin) and suggested lines
// (GET /api/radar/slices/suggest). SI units, null = unknown or none; heights
// are above sea level unless the name says `_agl_` (above ground level).
// ---------------------------------------------------------------------------

const num = z.number().nullable();
const flag = z.boolean().nullable();

export const SectionFactsSchema = z.object({
  v: z.literal(1),
  max_dbz: num,
  max_height_m: num,
  max_agl_m: num,
  max_dist_km: num,
  top18_m: num,
  top30_m: num,
  top50_m: num,
  echo_fraction: num,
  /** Lowest height radar covers above the ground, along the line. */
  beam_min_agl_m: num,
  beam_median_agl_m: num,
  beam_max_agl_m: num,
  blind_fraction: num,
  freezing_m: num,
  flags: z.object({
    overhang: flag,
    bright_band: flag,
    aloft_only: flag,
    /** The strongest echo looks like a terrain return or clutter, not a storm. */
    terrain_return_suspect: flag,
  }),
});
export type SectionFacts = z.infer<typeof SectionFactsSchema>;

export const SliceKindSchema = z.enum(['core', 'across', 'band', 'place_terrain', 'place_flow']);
export type SliceKind = z.infer<typeof SliceKindSchema>;

export const SliceSuggestionSchema = z.object({
  id: z.string(),
  kind: SliceKindSchema,
  lat1: z.number(),
  lon1: z.number(),
  lat2: z.number(),
  lon2: z.number(),
  length_km: z.number(),
  max_dbz: num,
  top18_m: num,
  score: z.number(),
});
export type SliceSuggestion = z.infer<typeof SliceSuggestionSchema>;

/** Suggestions are checked one by one, so one of an unknown kind doesn't lose the others. */
export const SliceSuggestResponseSchema = z.object({
  timestamp: z.string(),
  suggestions: z.array(z.unknown()),
});
