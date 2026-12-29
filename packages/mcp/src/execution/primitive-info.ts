import type { RouteInfo } from '@bunavel/http';
import type { RequestStateSigner } from '../utils/request-state';

/** What a call is for. A read through a resource template is a `resource` call. */
export type McpCallKind = 'tool' | 'resource' | 'prompt';

/** @internal What the explorer gives every context of one primitive. */
export interface PrimitiveInfo {
  kind: McpCallKind;
  name: string;
  route: RouteInfo;
  signer: RequestStateSigner | undefined;
}
