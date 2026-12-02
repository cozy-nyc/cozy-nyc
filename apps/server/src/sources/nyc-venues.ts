/**
 * NYC venues we know the position of, shared by the seed source (which invents
 * events at them) and the RA source (which needs coordinates for events RA
 * gives a venue name but no location for).
 *
 * Coordinates are approximate — good enough to put a dot on the right block,
 * not survey data. `genres` is the venue's usual booking, used as a fallback
 * when a source doesn't tag an event.
 */
export interface KnownVenue {
  name: string;
  lng: number;
  lat: number;
  genres: string[];
  /** Whether the seed source invents its demo events here. */
  seed?: boolean;
}

export const NYC_VENUES: KnownVenue[] = [
  // Venues the seed source books demo events at.
  { name: "Elsewhere", lng: -73.9235, lat: 40.7095, genres: ["electronic", "indie"] , seed: true },
  { name: "Nowadays", lng: -73.9152, lat: 40.7036, genres: ["house", "techno"] , seed: true },
  { name: "Good Room", lng: -73.9527, lat: 40.7268, genres: ["house", "disco"] , seed: true },
  { name: "Public Records", lng: -73.9881, lat: 40.6812, genres: ["ambient", "house"] , seed: true },
  { name: "Bossa Nova Civic Club", lng: -73.9277, lat: 40.6979, genres: ["techno"] , seed: true },
  { name: "House of Yes", lng: -73.9235, lat: 40.7069, genres: ["party", "performance"] , seed: true },
  { name: "Knockdown Center", lng: -73.9183, lat: 40.7155, genres: ["techno", "art"] , seed: true },
  { name: "Baby's All Right", lng: -73.9632, lat: 40.7099, genres: ["indie", "rock"] , seed: true },
  { name: "Bowery Ballroom", lng: -73.9935, lat: 40.7204, genres: ["indie", "rock"] , seed: true },
  { name: "Mercury Lounge", lng: -73.9866, lat: 40.7222, genres: ["rock"] , seed: true },
  { name: "Webster Hall", lng: -73.9893, lat: 40.7317, genres: ["pop", "hip-hop"] , seed: true },
  { name: "Blue Note", lng: -74.0006, lat: 40.7309, genres: ["jazz"] , seed: true },
  { name: "Village Vanguard", lng: -74.0016, lat: 40.736, genres: ["jazz"] , seed: true },
  { name: "Smalls Jazz Club", lng: -74.0027, lat: 40.7344, genres: ["jazz"] , seed: true },
  { name: "Comedy Cellar", lng: -74.0004, lat: 40.7302, genres: ["comedy"] , seed: true },
  { name: "Le Bain", lng: -74.008, lat: 40.7409, genres: ["house", "rooftop"] , seed: true },
  { name: "Apollo Theater", lng: -73.95, lat: 40.81, genres: ["soul", "hip-hop"] , seed: true },

  // Clubs that turn up on RA's New York listings, here for the coordinate
  // fallback. The seed source doesn't book these.
  { name: "Basement", lng: -73.9245, lat: 40.7045, genres: ["techno"] },
  { name: "Avant Gardner", lng: -73.923, lat: 40.7119, genres: ["electronic"] },
  { name: "Brooklyn Mirage", lng: -73.923, lat: 40.7122, genres: ["electronic"] },
  { name: "Mood Ring", lng: -73.9365, lat: 40.7013, genres: ["house", "disco"] },
  { name: "Jupiter Disco", lng: -73.9345, lat: 40.7055, genres: ["house", "disco"] },
  { name: "3 Dollar Bill", lng: -73.9333, lat: 40.706, genres: ["techno", "queer"] },
  { name: "Market Hotel", lng: -73.9403, lat: 40.6977, genres: ["indie", "electronic"] },
  { name: "Superior Ingredients", lng: -73.9637, lat: 40.7222, genres: ["house"] },
  { name: "The Sultan Room", lng: -73.923, lat: 40.7055, genres: ["electronic", "live"] },
  { name: "Black Flamingo", lng: -73.9545, lat: 40.7097, genres: ["house", "queer"] },
  { name: "TBA Brooklyn", lng: -73.9647, lat: 40.7128, genres: ["techno"] },
  { name: "Rash", lng: -73.9375, lat: 40.6988, genres: ["techno", "queer"] },
];

/**
 * Venue names vary between sources ("The Sultan Room" vs "Sultan Room",
 * "Baby's All Right" vs "Babys All Right"), so match on a flattened form:
 * lowercase, no punctuation, no leading "the", single spaces.
 */
export function venueKey(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/^the /, "");
}

/** The venues the seed source books, in their declared order. */
export const SEED_VENUES = NYC_VENUES.filter((v) => v.seed);

const BY_KEY = new Map(NYC_VENUES.map((v) => [venueKey(v.name), v]));

/** The venue we know by that name, or null. Callers drop events they can't place. */
export function lookupVenue(name: string | null | undefined): KnownVenue | null {
  if (!name) return null;
  return BY_KEY.get(venueKey(name)) ?? null;
}
