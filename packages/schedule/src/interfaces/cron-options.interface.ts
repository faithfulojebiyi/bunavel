export interface CronOptions {
  /** Registry name. Default `ClassName.method`. */
  name?: string;
  /** IANA time zone, e.g. `"UTC"` or `"America/New_York"`. Default: system local. */
  timeZone?: string;
  /** Also run once immediately when the scheduler starts. */
  runOnInit?: boolean;
  /** `false` registers the job without starting it; start it with `SchedulerRegistry.get(name).start()`. Default `true`. */
  enabled?: boolean;
}
