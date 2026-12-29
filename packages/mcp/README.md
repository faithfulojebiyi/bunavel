# @bunavel/mcp

> An internal part of [`bunavel`](../bunavel/README.md), not published on its own: install `bunavel` and import this module from the `bunavel` entry named below.

Model Context Protocol servers for bunavel: tools, resources and prompts from decorated provider
methods, served over Streamable HTTP and stdio, for revision `2026-07-28` and the 2025 revisions.
No dependencies.

## Install

```sh
bun add bunavel
```

`bunavel` re-exports it as `bunavel/mcp`, and its test client as `bunavel/mcp/testing`.

## Example

```ts
import { Injectable, Module } from 'bunavel';
import { McpModule, Tool } from 'bunavel/mcp';
import { z } from 'zod';

@Injectable()
class Weather {
  @Tool({ description: 'The forecast for a city', inputSchema: z.object({ city: z.string() }) })
  forecast({ city }: { city: string }) {
    return `Sunny in ${city}`;
  }
}

@Module({
  imports: [McpModule.forRoot({ name: 'weather', version: '1.0.0' })],
  providers: [Weather],
})
export class AppModule {}
```

The endpoint is at `/mcp`. For stdio, boot an application context and call
`app.get(McpStdio).listen()`.

See the [MCP documentation](../../docs/content/docs/mcp/overview.mdx).
