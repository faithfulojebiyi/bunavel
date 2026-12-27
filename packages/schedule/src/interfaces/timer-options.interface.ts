export interface TimerOptions {
  /** Registry name. Default `ClassName.method`. */
  name?: string;
  /** `false` registers the job without starting it; start it with `SchedulerRegistry.get(name).start()`. Default `true`. */
  enabled?: boolean;
}
