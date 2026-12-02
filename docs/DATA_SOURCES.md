# Event data sources

As of Nov 2026. Re-check terms before turning anything on.

| Source | Access | NYC "tonight" search? | Status in code |
|---|---|---|---|
| **Seed** | Ours | Yes | ✅ On. Made-up `[demo]` events at real venues so dev is never empty |
| **Ticketmaster Discovery API v2** | Free key, 5,000 calls/day, 5 req/s | Yes (geoPoint + radius + date range) | ✅ On when `TICKETMASTER_API_KEY` is set. Covers big venues, concerts, comedy, sports |
| **Resident Advisor** | **No public API.** Reads the Apollo cache ra.co embeds in its own pages | Yes, but unofficial and bot-blocked | ⚠️ Implemented, **off** unless `RA_ENABLED` is set. See [Resident Advisor](#resident-advisor) below |
| **Eventbrite** | Public API, but event search was shut off in Feb 2020 | No. Only events by known organizer/venue ID | ⛔ Stub. Feasible with a curated list of NYC organizer IDs |
| **Promoter / user submissions** | Ours | Yes | Phase 1. Probably the best source for underground events RA lists |
| **NYC Open Data / NYC Parks events** | Free | Yes, but many have no coordinates | Phase 1 candidate (needs geocoding) |
| SeatGeek, Dice, Shotgun, Partiful, Bandsintown, Songkick | Varies: closed, partner-only, or artist-centric | Mostly no | Investigate in Phase 1 |

## Adding a source

1. Create `apps/server/src/sources/<name>.ts` that exports an `EventSource`.
2. Keep normalization in a pure function (`normalizeX(raw) → NormalizedEvent | null`) and unit-test it with a captured payload.
3. Drop events outside `NYC_BOUNDS` or without coordinates.
4. Set `popularity` (0–1) from whatever signal the source has (RSVPs, interested counts, sell-through). Use 0.3 if there's none.
5. Register it in `sources/index.ts` and gate it on its API key.

## Resident Advisor

`apps/server/src/sources/ra.ts`. Reads `__NEXT_DATA__` from `ra.co/events/us/newyork`
— the Apollo cache the page itself renders from — rather than any private
endpoint. Hourly (`intervalMin: 60`), independent of `INGEST_INTERVAL_MIN`.

**It will not return events as-is.** As of Nov 2026 `ra.co/events/*` sits behind
DataDome bot protection: a plain server-side request gets `403` and a
`captcha-delivery.com` CAPTCHA page. The source detects that and fails with
`RaBlockedError`, so ingest logs `ra: error: ra.co served a bot challenge ...`
and every other source carries on. Defeating that protection is deliberately
out of scope. To get real data:

- ask RA for a partner feed and point the source at it, or
- set `RA_COOKIE` to a session you are entitled to use.

Either way it stays a ToS question — check RA's terms before turning it on.
`ra.co/music` (reviews, news, podcasts) is *not* blocked, if editorial content
is ever wanted for the News Stand panel.

Notes for whoever picks this up:

- **Refs, not values.** Apollo normalizes every entity with an id into its own
  cache slot, so `venue`, `artists`, `genres` and images arrive as
  `{ "__ref": "Venue:119" }`. Read them with `deref` / `derefList`, or you store
  the literal string `[object Object]` instead of a venue name.
- **Don't match query keys exactly.** ROOT_QUERY keys embed their arguments
  verbatim (`eventListings({"filters":...,"pageSize":20})`), so an exact-string
  lookup breaks when RA changes a default. `collectEvents` takes every
  `__typename === "Event"` entity instead and lets the window/bounds filters
  discard the rest.
- **Times have no offset.** `startTime` looks like `2026-11-19T23:00:00.000`,
  venue-local. `raTimeToIso` converts it as New York wall time (DST-aware);
  `new Date()` would read it in the server's own zone.
- **Field names are RA's internal schema** and can change without notice.
  Everything is read defensively and an event missing anything essential is
  dropped, so drift shows up as "0 events", never as corrupt rows.
- **Coordinates.** RA listings often carry only a venue name, so
  `sources/nyc-venues.ts` maps names to approximate coordinates. Events at
  venues not in that table are dropped and the names logged — add them.

## Heat signals worth adding later
- Check-ins ("I'm here") and RSVPs on cozy itself.
- Source popularity (RA's "interested" count if we get a feed).
- Recency-weighted comment velocity (already partly in).
- Opt-in aggregate foot traffic, much later.

## Map data (not events)

| Data | Source | In repo |
|---|---|---|
| Borough boundaries (shoreline-clipped) | [NYC Open Data gthc-hcne](https://data.cityofnewyork.us/d/gthc-hcne) | `packages/shared/src/geo/nyc-boroughs.json`, simplified with mapshaper |
| Subway lines | [MTA Subway Service Lines, data.ny.gov s692-irgq](https://data.ny.gov/d/s692-irgq) | `packages/shared/src/geo/subway-lines.json`, simplified to 4% |
| Subway stations | [MTA Subway Stations, data.ny.gov 39hk-dx4f](https://data.ny.gov/d/39hk-dx4f) | `packages/shared/src/geo/subway-stations.json` |
| Subway diagram (the map you see) | `NYC_subway-4D.svg`, supplied by the project owner. It looks like the Wikimedia Commons diagram of that name, which is under a Creative Commons share-alike licence: **confirm the author and licence and add an on-page credit before launch.** It is a redrawing, not the MTA's own copyrighted map artwork | `apps/web/src/assets/map-base.svg` (land and parks, recoloured grey as in the Figma mockup) and `map-subway.svg` (everything else), with the title and legend removed |
| Station positions on the diagram | Read off the artwork by eye and paired with the MTA station coordinates above | `apps/web/src/map/controlPoints.ts` |
