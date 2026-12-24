/** Whether the app runs in production: `NODE_ENV` or `BUN_ENV` is `production` (as the migrator reads it). */
export function isProduction(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV === 'production' || env.BUN_ENV === 'production';
}
