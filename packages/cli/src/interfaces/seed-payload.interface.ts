/** What `bunavel seed` hands its runner (as JSON in argv: no secrets, the URL goes by env). */
export interface SeedPayload {
  /** The seeders folder, absolute. */
  dir: string;
  /** Seeders named on the command line; empty for all. */
  only: string[];
  /** The root module file to boot, absolute, or null to run without the app. */
  module: string | null;
}
