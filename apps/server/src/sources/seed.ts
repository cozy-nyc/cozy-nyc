import { SEED_VENUES } from "./nyc-venues.js";
import type { EventSource, NormalizedEvent } from "./types.js";

const NAMES = ["Late Shift", "Night Swim", "Basement Hours", "Slow Burn", "Afterglow", "Open Floor", "Low End Theory", "Midnight Mass"];

// Deterministic per-night pseudo-randomness so restarts don't reshuffle the map.
function hash(s: string): number {
  let h = 2166136261;
  for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (h >>> 0) / 2 ** 32;
}

/**
 * Made-up events at real NYC venues so the map is never empty in dev.
 * Titles are prefixed "[demo]" and the UI badges source=seed.
 * Venues and their (approximate) coordinates live in nyc-venues.ts.
 */
export const seedSource: EventSource = {
  id: "seed",
  enabled: true,
  async fetchTonight(window) {
    const night = window.start.toISOString().slice(0, 10);
    return SEED_VENUES.map((v, i): NormalizedEvent => {
      const r = hash(`${night}:${v.name}`);
      const QUARTER = 15 * 60_000;
      const offset = Math.round(((2 + r * 5.5) * 3_600_000) / QUARTER) * QUARTER; // 7pm–12:30am
      const startsAt = new Date(window.start.getTime() + offset);
      const endsAt = new Date(startsAt.getTime() + Math.round((2 + r * 4) * 4) * QUARTER);
      return {
        source: "seed",
        sourceId: `${night}-${i}`,
        title: `[demo] ${NAMES[Math.floor(r * NAMES.length)]} @ ${v.name}`,
        venueName: v.name,
        lng: v.lng,
        lat: v.lat,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        url: null,
        imageUrl: null,
        genres: v.genres,
        popularity: hash(`${night}:${v.name}:pop`),
      };
    });
  },
};
