import { afterEach, describe, expect, it, vi } from "vitest";
import type { Repo } from "../src/db/repo.js";
import {
  collectEvents,
  deref,
  normalizeRaEvent,
  parseApolloState,
  RaBlockedError,
  raTimeToIso,
  residentAdvisorSource,
  type ApolloState,
} from "../src/sources/ra.js";
import { createIngestState, ingest } from "../src/sources/index.js";
import type { EventSource } from "../src/sources/types.js";
import { tonightWindow } from "../src/time.js";

/**
 * Shaped after a real ra.co payload: Apollo normalizes every entity with an id
 * into its own cache slot and references it as `{ __ref: "Type:id" }`, so
 * `venue`, `artists` and `genres` are refs, not inline objects. (Reading them
 * without dereferencing is what makes a naive scraper emit `{"__ref": ...}`.)
 */
const STATE: ApolloState = {
  ROOT_QUERY: {
    __typename: "Query",
    'eventListings({"filters":{"areas":{"eq":8}},"pageSize":20})': { __typename: "EventListingsConnection", data: [{ __ref: "Event:1811111" }] },
  },
  "Event:1811111": {
    __typename: "Event",
    id: "1811111",
    title: "Sunday Service: Anthony Naples",
    date: "2026-11-19T00:00:00.000",
    startTime: "2026-11-19T23:00:00.000",
    endTime: "2026-11-20T04:00:00.000",
    contentUrl: "/events/1811111",
    attending: 250,
    venue: { __ref: "Venue:119" },
    images: [{ __ref: "Image:55" }],
    genres: [{ __ref: "Genre:7" }],
    artists: [{ __ref: "Artist:943" }],
  },
  "Venue:119": { __typename: "Venue", id: "119", name: "Nowadays", contentUrl: "/clubs/119" },
  "Image:55": { __typename: "Image", id: "55", filename: "https://static.ra.co/images/events/flyer.jpg" },
  "Genre:7": { __typename: "Genre", id: "7", name: "House" },
  "Artist:943": { __typename: "Artist", id: "943", name: "Anthony Naples" },
};

const page = (state: unknown) =>
  `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { apolloState: state } })}</script></body></html>`;

// The actual body ra.co returns for /events/us/newyork, trimmed.
const CHALLENGE_PAGE =
  `<html><head><title>ra.co</title></head><body><p id="cmsg">Please enable JS and disable any ad blocker</p>` +
  `<script data-cfasync="false">var dd={'rt':'c','cid':'AHrlqAAAAAMAwAbJIB4WAlwASFCbKg==','host':'geo.captcha-delivery.com'}</script>` +
  `<script data-cfasync="false" src="https://ct.captcha-delivery.com/c.js"></script></body></html>`;

interface Call {
  url: string;
  headers: Record<string, string>;
}

/** Stubs fetch with a fresh Response per call (a body can only be read once) and records the requests. */
function stubFetch(body: string, status = 200): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: { headers?: Record<string, string> }) => {
    calls.push({ url: String(url), headers: init?.headers ?? {} });
    return new Response(body, { status });
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("apollo cache reading", () => {
  it("dereferences refs and ignores dangling ones", () => {
    expect(deref(STATE, { __ref: "Venue:119" })).toMatchObject({ name: "Nowadays" });
    expect(deref(STATE, { __ref: "Venue:nope" })).toBeNull();
    expect(deref(STATE, undefined)).toBeNull();
  });

  it("collects Event entities without depending on the query key's arguments", () => {
    expect(collectEvents(STATE).map((e) => e.id)).toEqual(["1811111"]);
    expect(collectEvents({ "Review:1": { __typename: "Review", id: "1" } })).toEqual([]);
  });

  it("reports a DataDome challenge as blocked, not as a parse failure", () => {
    expect(() => parseApolloState(CHALLENGE_PAGE)).toThrow(RaBlockedError);
    expect(() => parseApolloState("<html><body>hello</body></html>")).toThrow(/no __NEXT_DATA__ script/);
  });
});

describe("raTimeToIso", () => {
  it("reads offset-less RA times as New York wall time, both sides of DST", () => {
    expect(raTimeToIso("2026-11-19T22:30:00.000")).toBe("2026-11-20T03:30:00.000Z"); // EST, -5
    expect(raTimeToIso("2026-07-11T22:30:00.000")).toBe("2026-07-12T02:30:00.000Z"); // EDT, -4
  });

  it("honours an explicit offset and rejects junk", () => {
    expect(raTimeToIso("2026-11-19T22:30:00Z")).toBe("2026-11-19T22:30:00.000Z");
    expect(raTimeToIso("tomorrow")).toBeNull();
    expect(raTimeToIso(null)).toBeNull();
  });
});

describe("normalizeRaEvent", () => {
  it("maps an event, following the venue, flyer and genre refs", () => {
    const e = normalizeRaEvent(STATE, STATE["Event:1811111"]!)!;
    expect(e).toMatchObject({
      source: "ra",
      sourceId: "1811111",
      title: "Sunday Service: Anthony Naples",
      venueName: "Nowadays",
      url: "https://ra.co/events/1811111",
      imageUrl: "https://static.ra.co/images/events/flyer.jpg",
      genres: ["house"],
      startsAt: "2026-11-20T04:00:00.000Z",
      popularity: 0.5,
    });
    expect(e.lng).toBeCloseTo(-73.9152);
    expect(e.lat).toBeCloseTo(40.7036);
  });

  it("prefers coordinates RA supplies over the venue table", () => {
    const state: ApolloState = {
      ...STATE,
      "Venue:119": { __typename: "Venue", id: "119", name: "Nowadays", location: { latitude: 40.5, longitude: -74 } },
    };
    const e = normalizeRaEvent(state, state["Event:1811111"]!)!;
    expect(e.lat).toBeCloseTo(40.5);
  });

  it("drops events it cannot place, or that fall outside NYC", () => {
    const unknownVenue: ApolloState = { ...STATE, "Venue:119": { __typename: "Venue", id: "119", name: "Some Warehouse" } };
    expect(normalizeRaEvent(unknownVenue, unknownVenue["Event:1811111"]!)).toBeNull();

    const berlin: ApolloState = {
      ...STATE,
      "Venue:119": { __typename: "Venue", id: "119", name: "Berghain", location: { latitude: 52.51, longitude: 13.44 } },
    };
    expect(normalizeRaEvent(berlin, berlin["Event:1811111"]!)).toBeNull();

    const noTime = { ...STATE["Event:1811111"]!, startTime: null, date: null };
    expect(normalizeRaEvent(STATE, noTime)).toBeNull();
  });

  it("falls back to the venue's usual genres and a neutral popularity", () => {
    const bare = { ...STATE["Event:1811111"]!, genres: [], attending: null };
    const e = normalizeRaEvent(STATE, bare)!;
    expect(e.genres).toEqual(["house", "techno"]);
    expect(e.popularity).toBe(0.3);
  });
});

describe("residentAdvisorSource", () => {
  const window = tonightWindow(new Date("2026-11-20T02:00:00Z")); // 9pm EST

  it("is off unless enabled, and refreshes hourly when on", () => {
    expect(residentAdvisorSource({ enabled: false }).enabled).toBe(false);
    expect(residentAdvisorSource({ enabled: true }).intervalMin).toBe(60);
  });

  it("fetches and normalizes tonight's listings", async () => {
    const calls = stubFetch(page(STATE));
    const events = await residentAdvisorSource({ enabled: true }).fetchTonight(window);
    expect(events).toHaveLength(1);
    expect(events[0]!.sourceId).toBe("1811111");
    // Stops once a page adds nothing new instead of walking every page.
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toBe("https://ra.co/events/us/newyork");
    expect(calls[1]!.url).toBe("https://ra.co/events/us/newyork?page=2");
    expect(calls[0]!.headers["User-Agent"]).toMatch(/cozy-nyc/);
  });

  it("surfaces a bot challenge as a clear error", async () => {
    stubFetch(CHALLENGE_PAGE, 403);
    await expect(residentAdvisorSource({ enabled: true }).fetchTonight(window)).rejects.toThrow(RaBlockedError);
  });

  it("sends a cookie when one is configured", async () => {
    const calls = stubFetch(page({}));
    await residentAdvisorSource({ enabled: true, cookie: "datadome=abc" }).fetchTonight(window);
    expect(calls[0]!.headers.Cookie).toBe("datadome=abc");
  });
});

describe("ingest scheduling", () => {
  const repo = { upsertEvents: vi.fn() } as unknown as Repo;
  const hourly: EventSource = { id: "ra", enabled: true, intervalMin: 60, fetchTonight: vi.fn().mockResolvedValue([]) };
  const everyTick: EventSource = { id: "ticketmaster", enabled: true, fetchTonight: vi.fn().mockResolvedValue([]) };

  it("holds a source to its own interval while the others run every tick", async () => {
    const state = createIngestState();
    const t0 = new Date("2026-11-20T02:00:00Z");
    expect(await ingest(repo, [hourly, everyTick], t0, state)).toEqual({ ra: 0, ticketmaster: 0 });

    const t15 = new Date(t0.getTime() + 15 * 60_000);
    expect(await ingest(repo, [hourly, everyTick], t15, state)).toEqual({ ra: "not due", ticketmaster: 0 });

    const t60 = new Date(t0.getTime() + 60 * 60_000);
    expect(await ingest(repo, [hourly, everyTick], t60, state)).toEqual({ ra: 0, ticketmaster: 0 });
  });

  it("runs every source when no state is passed, and keeps one failure local", async () => {
    const broken: EventSource = { id: "ra", enabled: true, intervalMin: 60, fetchTonight: vi.fn().mockRejectedValue(new Error("boom")) };
    expect(await ingest(repo, [broken, everyTick], new Date("2026-11-20T02:00:00Z"))).toEqual({ ra: "error: boom", ticketmaster: 0 });
  });
});
