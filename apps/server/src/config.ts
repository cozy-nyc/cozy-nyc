export const config = {
  port: Number(process.env.PORT ?? 8787),
  databaseUrl: process.env.DATABASE_URL || null,
  pgliteDir: process.env.PGLITE_DIR ?? ".pglite",
  ticketmasterKey: process.env.TICKETMASTER_API_KEY || null,
  // Resident Advisor is an unofficial read of ra.co and is off unless asked for.
  ra: {
    enabled: /^(1|true|yes)$/i.test(process.env.RA_ENABLED ?? ""),
    cookie: process.env.RA_COOKIE || null,
    userAgent: process.env.RA_USER_AGENT || null,
  },
  ingestIntervalMin: Number(process.env.INGEST_INTERVAL_MIN ?? 15),
};
