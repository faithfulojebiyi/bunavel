/** One row of the migrations table. */
export interface MigrationRecord {
  readonly name: string;
  readonly batch: number;
  readonly appliedAt: Date;
}
