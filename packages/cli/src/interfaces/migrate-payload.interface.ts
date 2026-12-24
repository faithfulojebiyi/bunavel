/** What `bunavel migrate` hands its runner (as JSON in argv: no secrets, the URL goes by env). */
export interface MigratePayload {
  action: 'up' | 'rollback' | 'reset' | 'status';
  /** The migrations folder, absolute. */
  dir: string;
  table: string | null;
  steps: number | null;
  force: boolean;
}
