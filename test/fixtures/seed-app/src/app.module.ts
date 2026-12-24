// The app `bunavel seed` boots in test/cli-migrate.test.ts: its SqlModule connection is
// SEED_APP_DB (when set), and GreetingService is what the seeders get() from it.
import { Injectable, Module } from 'bunavel';
import { SqlModule } from 'bunavel/sql';

@Injectable()
export class GreetingService {
  greet(name: string): string {
    return `hello ${name}`;
  }
}

const db = process.env.SEED_APP_DB;

@Module({
  imports: db ? [SqlModule.forRoot(db)] : [],
  providers: [GreetingService],
})
export class AppModule {}
