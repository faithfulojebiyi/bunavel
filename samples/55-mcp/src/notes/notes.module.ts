import { Module } from 'bunavel';
import { NotesMcp } from './notes.mcp';
import { NotesService } from './notes.service';

@Module({ providers: [NotesService, NotesMcp] })
export class NotesModule {}
