import { NYC_BOUNDS } from "@cozy/shared";
import { nycWallTimeToDate, type TimeWindow } from "../time.js";
import { lookupVenue } from "./nyc-venues.js";
import type { EventSource, NormalizedEvent } from "./types.js";

/**
 * Resident Advisor. There is no public API, so this reads the Apollo cache that
 * ra.co embeds in its own pages (`__NEXT_DATA__`) — the same data the page
 * renders from, no private endpoint involved.
 *
 * Two things to know before turning this on:
 *
 * 1. ra.co/events/* is behind DataDome bot protection. A plain server-side
 *    request gets a 403 CAPTCHA challenge instead of events, which we detect
 *    and report as a clear error rather than parsing the challenge page. Making
 *    that succeed would mean defeating bot detection, which this deliberately
 *    does not attempt: point it at a partner feed, or supply a session you are
 *    entitled to use via RA_COOKIE.
 * 2. The Event entity's field names are RA's internal schema and can change
 *    without notice. Every field is read defensively and anything missing
 *    something essential is dropped, so drift shows up as "0 events", not as
 *    corrupt rows.
 *
 * Off unless RA_ENABLED is set. See docs/DATA_SOURCES.md.
 */

const BASE = "https://ra.co";
const LISTING_PATH = "/events/us/newyork";
const MAX_PAGES = 3;
const PAGE_DELAY_MS = 1_500;

/** Identifies the crawler honestly. Browser spoofing is not the default on purpose. */
const DEFAULT_UA = "cozy-nyc/0.1 (+https://github.com/cozy-nyc; events aggregator)";

const NEXT_DATA = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/;
const CHALLENGE = /captcha-delivery\.com|geo\.captcha-delivery|datadome/i;

type Entity = Record<string, unknown>;
export type ApolloState = Record<string, Entity>;

/** Thrown when RA serves a bot challenge instead of the page. */
export class RaBlockedError extends Error {
  constructor(detail: string) {
    super(`ra.co served a bot challenge (${detail}). Needs a partner feed or an authorised session; see docs/DATA_SOURCES.md`);
    this.name = "RaBlockedError";
  }
}

const isRef = (v: unknown): v is { __ref: string } => !!v && typeof v === "object" && typeof (v as { __ref?: unknown }).__ref === "string";

/**
 * Follows Apollo's `{ __ref: "Type:id" }` indirection. Normalized entities only
 * ever reference each other, so nested objects (venue, artists, images) must be
 * resolved through the cache before their fields can be read.
 */
export function deref(state: ApolloState, v: unknown): Entity | null {
  if (isRef(v)) return state[v.__ref] ?? null;
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Entity) : null;
}

export function derefList(state: ApolloState, v: unknown): Entity[] {
  if (!Array.isArray(v)) return [];
  return v.map((x) => deref(state, x)).filter((x): x is Entity => !!x);
}

/** First of `keys` holding a non-empty string. */
function str(e: Entity | null, ...keys: string[]): string | null {
  for (const k of keys) {
    const v = e?.[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return null;
}

/** First of `keys` holding a finite number (RA sends some numbers as strings). */
function num(e: Entity | null, ...keys: string[]): number | null {
  for (const k of keys) {
    const v = e?.[k];
    const n = typeof v === "string" ? Number(v) : v;
    if (typeof n === "number" && Number.isFinite(n)) return n;
  }
  return null;
}

const HAS_OFFSET = /(?:Z|[+-]\d{2}:?\d{2})$/;

/**
 * RA timestamps are venue-local and frequently carry no offset
 * ("2026-11-19T22:00:00.000"). Those are New York wall time for NYC listings,
 * so convert them DST-correctly rather than letting `new Date` read them as
 * whatever the server's zone happens to be.
 */
export function raTimeToIso(raw: string | null): string | null {
  if (!raw) return null;
  if (HAS_OFFSET.test(raw)) {
    const d = new Date(raw);
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(raw);
  if (!m) return null;
  const [, y, mo, d, h, min] = m;
  // Offsets only change on the hour, so adding the minutes afterwards is safe.
  const onTheHour = nycWallTimeToDate(Number(y), Number(mo), Number(d), Number(h ?? 0));
  return new Date(onTheHour.getTime() + Number(min ?? 0) * 60_000).toISOString();
}

/** Pulls `props.apolloState` out of a Next.js page, or explains why it can't. */
export function parseApolloState(html: string): ApolloState {
  const m = NEXT_DATA.exec(html);
  if (!m) {
    if (CHALLENGE.test(html)) throw new RaBlockedError("no __NEXT_DATA__, challenge markers present");
    throw new Error("ra.co page has no __NEXT_DATA__ script (page layout changed?)");
  }
  const data = JSON.parse(m[1]!) as { props?: { apolloState?: unknown } };
  const state = data.props?.apolloState;
  if (!state || typeof state !== "object") throw new Error("ra.co __NEXT_DATA__ has no props.apolloState");
  return state as ApolloState;
}

/**
 * Every Event in the cache, rather than the events under one ROOT_QUERY key.
 * The query keys embed their arguments verbatim
 * (`eventListings({"filters":...,"pageSize":20})`), so matching them exactly
 * breaks the moment RA changes a default. The window and bounds filters below
 * discard anything extra that the page happened to cache.
 */
export function collectEvents(state: ApolloState): Entity[] {
  return Object.entries(state)
    .filter(([key, v]) => key.startsWith("Event:") && v?.__typename === "Event")
    .map(([, v]) => v);
}

/**
 * One RA event to our shape, or null if it can't be placed on the map.
 * Pure, so it can be tested against a captured payload.
 */
export function normalizeRaEvent(state: ApolloState, raw: Entity): NormalizedEvent | null {
  const id = str(raw, "id");
  const title = str(raw, "title", "name");
  const startsAt = raTimeToIso(str(raw, "startTime", "startsAt", "date"));
  if (!id || !title || !startsAt) return null;

  const venue = deref(state, raw.venue);
  const venueName = str(venue, "name") ?? "Unknown venue";
  const known = lookupVenue(venueName);

  // RA sometimes carries coordinates on the venue; our table covers the rest.
  const loc = deref(state, venue?.location) ?? venue;
  const lng = num(loc, "longitude", "lng", "lon") ?? known?.lng ?? null;
  const lat = num(loc, "latitude", "lat") ?? known?.lat ?? null;
  if (lng === null || lat === null) return null;
  if (lng < NYC_BOUNDS.west || lng > NYC_BOUNDS.east || lat < NYC_BOUNDS.south || lat > NYC_BOUNDS.north) return null;

  const path = str(raw, "contentUrl");
  const flyer =
    str(deref(state, raw.flyerFront), "filename", "url") ??
    str(derefList(state, raw.images)[0] ?? null, "filename", "url") ??
    str(raw, "flyerFront", "imageUrl");
  const genres = derefList(state, raw.genres)
    .map((g) => str(g, "name"))
    .filter((g): g is string => !!g)
    .map((g) => g.toLowerCase());

  // RA's "interested" count is the only popularity signal on a listing. The
  // divisor is a guess at a busy night; 0.3 matches the no-signal prior used
  // by the other sources.
  const attending = num(raw, "attending", "interestedCount");

  return {
    source: "ra",
    sourceId: id,
    title,
    venueName,
    lng,
    lat,
    startsAt,
    endsAt: raTimeToIso(str(raw, "endTime", "endsAt")),
    url: path ? new URL(path, BASE).toString() : null,
    imageUrl: flyer,
    genres: genres.length ? genres : (known?.genres ?? []),
    popularity: attending === null ? 0.3 : Math.min(1, attending / 500),
  };
}

/** Same overlap rule the API uses: started before the window ends, not over when it begins. */
function overlapsWindow(e: NormalizedEvent, window: TimeWindow): boolean {
  const start = new Date(e.startsAt).getTime();
  const end = e.endsAt ? new Date(e.endsAt).getTime() : start + 4 * 3_600_000;
  return start < window.end.getTime() && end > window.start.getTime();
}

export interface RaOptions {
  enabled: boolean;
  /** A session cookie you are entitled to use, if you have one. */
  cookie?: string | null;
  userAgent?: string | null;
}

export function residentAdvisorSource(opts: RaOptions): EventSource {
  return {
    id: "ra",
    enabled: opts.enabled,
    // RA listings change a few times a day at most, and this is an unofficial
    // read of someone else's site: once an hour is plenty.
    intervalMin: 60,
    async fetchTonight(window) {
      const bySourceId = new Map<string, NormalizedEvent>();
      const unplaceable = new Set<string>();

      for (let page = 1; page <= MAX_PAGES; page++) {
        const url = `${BASE}${LISTING_PATH}${page > 1 ? `?page=${page}` : ""}`;
        const res = await fetch(url, {
          headers: {
            "User-Agent": opts.userAgent || DEFAULT_UA,
            Accept: "text/html,application/xhtml+xml",
            "Accept-Language": "en-US,en;q=0.9",
            ...(opts.cookie ? { Cookie: opts.cookie } : {}),
          },
        });
        if (res.status === 403 || res.status === 401) throw new RaBlockedError(`HTTP ${res.status}`);
        if (!res.ok) throw new Error(`ra.co ${res.status} for ${url}`);

        const state = parseApolloState(await res.text());
        const raw = collectEvents(state);
        if (!raw.length) break;

        let added = 0;
        for (const e of raw) {
          const n = normalizeRaEvent(state, e);
          if (!n) {
            const name = str(deref(state, e.venue), "name");
            if (name) unplaceable.add(name);
            continue;
          }
          if (!overlapsWindow(n, window) || bySourceId.has(n.sourceId)) continue;
          bySourceId.set(n.sourceId, n);
          added++;
        }
        // A page of nothing new means we've run past tonight into later dates.
        if (added === 0) break;
        if (page < MAX_PAGES) await new Promise((r) => setTimeout(r, PAGE_DELAY_MS));
      }

      if (unplaceable.size) {
        const names = [...unplaceable].join(", ");
        console.warn(`[ra] dropped events at ${unplaceable.size} venue(s) with no coordinates: ${names}. Add them to nyc-venues.ts.`);
      }
      return [...bySourceId.values()];
    },
  };
}
