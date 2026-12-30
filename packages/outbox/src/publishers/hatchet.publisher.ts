import { NonRetryableMessageError } from '../errors';
import type { OutboxMessage } from '../interfaces/outbox-message.interface';
import type { OutboxPublisherFactory } from '../interfaces/outbox-publisher.interface';
import { loadHatchet } from '../utils/peers';

export interface HatchetPublisherOptions {
  /**
   * What to run for a topic: a `defineTask()` or `defineWorkflow()` contract. Messages of other
   * topics are pushed as events.
   */
  tasks?: Readonly<Record<string, { readonly name: string }>>;
  /** Event key. Default: the topic. */
  key?: (message: OutboxMessage) => string;
  /** The task's input or the event's payload, an object. Default: the message's payload. */
  payload?: (message: OutboxMessage) => unknown;
}

/**
 * Publish through `@bunavel/hatchet`'s client (loaded at boot, only when used). A topic in
 * `tasks` runs that task or workflow. Any other message is pushed as an event, which triggers
 * the tasks that list its key in `onEvents`, and nothing if none does.
 *
 * A message can be published twice: give the task an `idempotency`, on something in its input or
 * on `additional_metadata.outbox_message_id`, which goes along with both. A run Hatchet refuses
 * because it already has one with that key counts as published. A payload that isn't an object,
 * or doesn't match the task's schema, is dead-lettered.
 */
export function hatchetPublisher(options: HatchetPublisherOptions = {}): OutboxPublisherFactory {
  const { tasks = {}, key, payload } = options;

  return {
    kind: 'hatchet',
    async create(resolve) {
      const { Hatchet, HatchetValidationError, IdempotencyCollisionError } = await loadHatchet();
      const hatchet = resolve(Hatchet);

      if (!hatchet) throw new Error('hatchetPublisher: HatchetModule is not registered');

      return {
        async publish(message) {
          const { topic } = message;
          const data = payload ? payload(message) : message.payload;

          if (typeof data !== 'object' || data === null || Array.isArray(data))
            throw new NonRetryableMessageError(
              `hatchetPublisher: the payload of "${topic}" must be an object (set \`payload\` to make one)`,
            );

          const sent = { additionalMetadata: { outbox_message_id: message.id } };

          if (!Object.hasOwn(tasks, topic)) {
            await hatchet.push(key ? key(message) : topic, data as never, sent);

            return;
          }

          try {
            await hatchet.runNoWait(tasks[topic] as never, data as never, sent);
          } catch (error) {
            // Published before, by a relay that stopped before it could mark the message.
            if (error instanceof IdempotencyCollisionError) return;

            if (error instanceof HatchetValidationError)
              throw new NonRetryableMessageError(`hatchetPublisher: ${error.message}`, {
                cause: error,
              });

            throw error;
          }
        },
      };
    },
  };
}
