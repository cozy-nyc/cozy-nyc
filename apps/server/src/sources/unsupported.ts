import type { EventSource } from "./types.js";

/**
 * Placeholder for a source we want but can't legitimately pull from yet.
 * See docs/DATA_SOURCES.md before filling it in.
 *
 * - Eventbrite: public event search was shut off in 2020. The API only
 *   returns events for known organizer/venue IDs, so this would need a
 *   curated list of NYC organizers.
 */
export const eventbriteSource: EventSource = {
  id: "eventbrite",
  enabled: false,
  async fetchTonight() {
    return [];
  },
};
