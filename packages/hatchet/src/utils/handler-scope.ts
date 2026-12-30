import { AsyncLocalStorage } from 'node:async_hooks';

/** Set while a task's handler runs, for the runs it triggers and waits for. */
export const handlerScope = new AsyncLocalStorage<{ durable: boolean }>();
