import { Module } from 'bunavel';
import { McpModule } from 'bunavel/mcp';
import { NotesModule } from './notes/notes.module';

@Module({
  imports: [
    McpModule.forRoot({
      name: 'notes',
      version: '1.0.0',
      instructions: 'Search before adding a note, to avoid duplicates.',
    }),
    NotesModule,
  ],
})
export class AppModule {}
