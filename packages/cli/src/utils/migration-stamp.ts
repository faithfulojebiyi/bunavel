/** The prefix of a new migration's file name: `YYYYMMDDHHMMSS` in UTC, so names sort by age. */
export function migrationStamp(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');

  return (
    String(date.getUTCFullYear()) +
    two(date.getUTCMonth() + 1) +
    two(date.getUTCDate()) +
    two(date.getUTCHours()) +
    two(date.getUTCMinutes()) +
    two(date.getUTCSeconds())
  );
}
