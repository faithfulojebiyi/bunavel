// Streamable HTTP: the MCP endpoint at /mcp.
import { Bunavel } from 'bunavel';
import { AppModule } from './app.module';

const app = await Bunavel.create(AppModule);

app.enableShutdownHooks();

const server = await app.listen(Number(process.env.PORT ?? 3000));

console.log(`MCP server on ${server.url}mcp`);
