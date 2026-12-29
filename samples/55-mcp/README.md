# 55 · MCP

A notes server for AI assistants over the Model Context Protocol. `NotesMcp` is an ordinary
provider whose decorated methods are the server's tools (`add`, `search`, `remove`), resources
(`notes://recent` and `notes://{id}`, with completion of ids) and a `summarize` prompt. `remove`
asks the user to confirm through a multi round-trip request on clients that support it. Changes to
notes notify clients subscribed to the resources.

The same app is served two ways: over Streamable HTTP at `/mcp` (`src/main.ts`), and over stdio
for clients that start it as a subprocess (`src/stdio.ts`).

## Run it

```sh
bun src/main.ts        # http://localhost:3000/mcp
bun test               # drives it with bunavel/mcp/testing, in both protocol eras
```

To try it with the MCP Inspector, run `bunx @modelcontextprotocol/inspector` and connect to
`http://localhost:3000/mcp` (Streamable HTTP), or choose stdio with the command `bun` and the
argument `src/stdio.ts`.

## Use it from a client

Clients that start servers as subprocesses take a command, for example:

```json
{
  "mcpServers": {
    "notes": { "command": "bun", "args": ["run", "/path/to/samples/55-mcp/src/stdio.ts"] }
  }
}
```

Over stdio, stdout carries the protocol: the app's logger is off and diagnostics go to stderr.
