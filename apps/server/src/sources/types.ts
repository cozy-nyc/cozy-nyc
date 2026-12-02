import type { CozyEvent } from "@cozy/shared";
import type { TimeWindow } from "../time.js";

/** What every source adapter produces. The server adds id, heat and comment counts. */
export type NormalizedEvent = Omit<CozyEvent, "id" | "heat" | "commentCount"> & {
  /** 0..1 popularity signal from the source (RSVPs, "interested" counts, sell-through...). */
  popularity: number;
};

export interface EventSource {
  id: CozyEvent["source"];
  enabled: boolean;
  /**
   * Minutes to leave between runs of this source, for sources that shouldn't be
   * polled at the global ingest cadence (an unofficial scrape, a tight quota).
   * Omitted means "every ingest tick". Only honoured when `ingest` is given a
   * state object to remember the last run in.
   */
  intervalMin?: number;
  fetchTonight(window: TimeWindow): Promise<NormalizedEvent[]>;
}
