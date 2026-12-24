import type { ChannelName } from './notifications.types';
import type { RoutableNotifiable } from './interfaces/routable-notifiable.interface';

/**
 * A recipient that isn't a model of yours: routes given by channel.
 *
 *   await notifications.send(
 *     new AnonymousNotifiable({ mail: 'ops@acme.dev', slack: env.OPS_SLACK_WEBHOOK }),
 *     new DeployFinished(release),
 *   );
 */
export class AnonymousNotifiable implements RoutableNotifiable {
  private readonly routes = new Map<string, unknown>();

  constructor(routes: Partial<Record<ChannelName, unknown>> = {}) {
    for (const [channel, route] of Object.entries(routes)) this.route(channel, route);
  }

  /** Reach `channel` at `route` (an address, a number, a URL, `{ type, id }`...). */
  route(channel: ChannelName, route: unknown): this {
    this.routes.set(channel, route);

    return this;
  }

  routeNotificationFor(channel: string): unknown {
    return this.routes.get(channel);
  }
}
