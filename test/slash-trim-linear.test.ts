// Trimming a URL path's trailing slashes is linear, however long a run of slashes it holds
// mid-path (`/\/+$/` backtracks quadratically on one).
import { expect, test } from 'bun:test';
import { buildUrl } from '../packages/client/src/utils/build-url';
import { LocalSigner } from '../packages/storage/src/disks/local-signer';

const run = '/'.repeat(50_000);

const quick = (work: () => void) => {
  const started = performance.now();

  work();

  expect(performance.now() - started).toBeLessThan(250);
};

test('the generated client joins a base with a long run of slashes quickly', () => {
  expect(buildUrl(new URL('https://x.com/api//'), '/users', undefined).pathname).toBe('/api/users');
  quick(() => buildUrl(new URL(`https://x.com${run}x`), '/users', undefined));
});

test("LocalDisk's url with a long run of slashes is read quickly", () => {
  expect(new LocalSigner('/files//', 'x'.repeat(32)).path).toBe('/files');
  quick(() => new LocalSigner(`/files${run}x`, 'x'.repeat(32)));
});
