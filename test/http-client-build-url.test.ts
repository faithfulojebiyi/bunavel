// buildUrl joins a base path and a request path in linear time, however many slashes either has.
import { expect, test } from 'bun:test';
import { buildUrl } from '../packages/http-client/src/utils/build-url';

test('slashes where the base and the path meet collapse to one', () => {
  expect(buildUrl('https://api.x.com/v1///', '///users', undefined, undefined).pathname).toBe(
    '/v1/users',
  );
  expect(buildUrl('https://api.x.com/v1', 'users', undefined, undefined).pathname).toBe(
    '/v1/users',
  );
  // Slashes elsewhere stay as they are.
  expect(buildUrl('https://api.x.com/a//b/', 'c//d', undefined, undefined).pathname).toBe(
    '/a//b/c//d',
  );
});

test('a long run of slashes mid-path is not quadratic', () => {
  const run = '/'.repeat(50_000);
  const started = performance.now();
  const url = buildUrl(`https://api.x.com${run}x`, `${run}y`, undefined, undefined);

  expect(url.pathname.endsWith('x/y')).toBe(true);
  expect(performance.now() - started).toBeLessThan(250);
});
