// The principal signed request state is bound to: a client's users never share one.
import { expect, test } from 'bun:test';
import type { AuthInfo } from 'bunavel/mcp';
import { stateBinding } from '../packages/mcp/src/execution/input-required';

const token = (value: string, extra?: Record<string, unknown>): AuthInfo => ({
  token: value,
  clientId: 'shared-client',
  scopes: [],
  expiresAt: 4_102_444_800,
  resource: 'https://api.example.com/mcp',
  extra,
});
const principal = (auth: AuthInfo | undefined, user?: unknown) =>
  stateBinding('tools/call', 'book', auth, user).principal;

test('tokens of one client with no subject: each its own principal', () => {
  expect(principal(token('alice'))).not.toBe(principal(token('bob')));
  expect(principal(token('alice'))).toBe(principal(token('alice')));
});

test('a subject is the principal, across tokens; subjects never collide', () => {
  expect(principal(token('t1', { sub: 'alice' }))).toBe(principal(token('t2', { sub: 'alice' })));
  expect(principal(token('t1', { sub: 'alice' }))).not.toBe(principal(token('t1', { sub: 'bob' })));
  // An empty subject names nobody: falls back to the token.
  expect(principal(token('t1', { sub: '' }))).not.toBe(principal(token('t2', { sub: '' })));
});

test("with no subject, the guard's user tells a client's users apart", () => {
  expect(principal(token('t1'), { id: 1 })).toBe(principal(token('t2'), { id: 1 }));
  expect(principal(token('t1'), { id: 1 })).not.toBe(principal(token('t1'), { id: 2 }));
});

test('a client id with a separator in it is not confused with another client and subject', () => {
  const a = { ...token('t', { sub: 'x' }), clientId: 'c:a' };
  const b = { ...token('t', { sub: 'a:x' }), clientId: 'c' };

  expect(principal(a)).not.toBe(principal(b));
});

test('no token: the user, else no principal', () => {
  expect(principal(undefined, { id: 7 })).toBe('7');
  expect(principal(undefined)).toBeUndefined();
});
