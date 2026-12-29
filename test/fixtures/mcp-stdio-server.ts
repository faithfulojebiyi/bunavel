// An MCP server over stdio, started by the MCP stdio tests as a subprocess.
import { Bunavel, Module } from 'bunavel';
import { McpModule, McpStdio } from 'bunavel/mcp';
import { Notes } from './mcp-notes';

@Module({
  imports: [McpModule.forRoot({ name: 'notes', version: '1.0.0', path: false })],
  providers: [Notes],
})
class AppModule {}

const app = await Bunavel.createApplicationContext(AppModule, { logger: false });

await app.get(McpStdio).listen();
await app.close();
