/** Which in-app notifications `list()` returns, newest first. */
export interface ListNotificationsOptions {
  /** true for unread only, false for read only. Default: both. */
  unread?: boolean;
  /** At most this many. Default 50, at most 500. */
  limit?: number;
  /** Only those older than this id: the last id of the previous page. */
  before?: string;
}
