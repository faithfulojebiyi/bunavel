import type { ScheduledJob } from '../scheduled-job';

/** How a registry's job tells the registry it starts and, for a one-off timeout, finishes. */
export interface JobLifecycle {
  /** Before the job's timer starts; false keeps it from starting (the registry has shut down). */
  starting(job: ScheduledJob): boolean;
  /** After a run settles; `fired` when the run came from the job's timeout firing. */
  finished?(job: ScheduledJob, fired: boolean): void;
}
