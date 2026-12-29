import type { JsonRpcNotification, LoggingLevel } from '../interfaces/protocol.interface';
import type { McpCall } from './mcp-call';

/** Log levels, least severe first. */
const LEVELS: readonly LoggingLevel[] = [
  'debug',
  'info',
  'notice',
  'warning',
  'error',
  'critical',
  'alert',
  'emergency',
];

/** A progress notification for `call`, or undefined when the client asked for none. */
export function progressNotification(
  call: McpCall,
  progress: number,
  total?: number,
  message?: string,
): JsonRpcNotification | undefined {
  const token = (call.params._meta as Record<string, unknown> | undefined)?.progressToken;

  if (token === undefined) return undefined;

  return {
    jsonrpc: '2.0',
    method: 'notifications/progress',
    params: {
      progressToken: token,
      progress,
      ...(total !== undefined && { total }),
      ...(message !== undefined && { message }),
    },
  } as JsonRpcNotification;
}

/** A log notification for `call`, or undefined below the level the client asked for. */
export function logNotification(
  call: McpCall,
  level: LoggingLevel,
  data: unknown,
  logger?: string,
): JsonRpcNotification | undefined {
  const wanted = call.logLevel;

  if (wanted === undefined || LEVELS.indexOf(level) < LEVELS.indexOf(wanted)) return undefined;

  return {
    jsonrpc: '2.0',
    method: 'notifications/message',
    params: { level, data, ...(logger !== undefined && { logger }) },
  } as JsonRpcNotification;
}
