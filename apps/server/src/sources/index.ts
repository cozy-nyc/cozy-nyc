import { config } from "../config.js";
import type { Repo } from "../db/repo.js";
import { tonightWindow } from "../time.js";
import { residentAdvisorSource } from "./ra.js";
import { seedSource } from "./seed.js";
import { ticketmasterSource } from "./ticketmaster.js";
import type { EventSource } from "./types.js";
import { eventbriteSource } from "./unsupported.js";

export function allSources(): EventSource[] {
  return [seedSource, ticketmasterSource(config.ticketmasterKey), residentAdvisorSource(config.ra), eventbriteSource];
}

/** Remembers when each source last ran, so `intervalMin` can be honoured. */
export interface IngestState {
  lastRun: Map<string, number>;
}

export const createIngestState = (): IngestState => ({ lastRun: new Map() });

function isDue(source: EventSource, state: IngestState, now: Date): boolean {
  const last = state.lastRun.get(source.id);
  if (last === undefined || !source.intervalMin) return true;
  return now.getTime() - last >= source.intervalMin * 60_000;
}

/**
 * Pulls tonight's events from every enabled source. One failing source doesn't
 * stop the others. Pass `state` to respect each source's `intervalMin`; without
 * it every source runs, which is what a one-shot ingest wants.
 */
export async function ingest(repo: Repo, sources: EventSource[], now = new Date(), state?: IngestState) {
  const window = tonightWindow(now);
  const counts: Record<string, number | string> = {};
  for (const source of sources.filter((s) => s.enabled)) {
    if (state && !isDue(source, state, now)) {
      counts[source.id] = "not due";
      continue;
    }
    try {
      const events = await source.fetchTonight(window);
      await repo.upsertEvents(events);
      counts[source.id] = events.length;
    } catch (err) {
      counts[source.id] = `error: ${(err as Error).message}`;
    }
    // Mark attempts, not just successes, so a blocked source doesn't retry every tick.
    state?.lastRun.set(source.id, now.getTime());
  }
  return counts;
}
