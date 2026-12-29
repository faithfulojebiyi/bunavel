// stdio: a client starts this file as a subprocess. stdout carries the protocol, so nothing
// else may print to it: the app logger is off, and diagnostics go to stderr.
import { Bunavel } from 'bunavel';
import { McpStdio } from 'bunavel/mcp';
import { AppModule } from './app.module';

const app = await Bunavel.createApplicationContext(AppModule, { logger: false });

console.error('notes MCP server on stdio');
await app.get(McpStdio).listen();
await app.close();
