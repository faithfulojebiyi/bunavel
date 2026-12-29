// RFC 6570 matching for resource templates.
import { describe, expect, test } from 'bun:test';
import { UriTemplate } from '../packages/mcp/src/utils/uri-template';

describe('UriTemplate', () => {
  test.each([
    ['notes://{id}', 'notes://42', { id: '42' }],
    ['notes://{id}', 'notes://a%20b', { id: 'a b' }],
    ['notes://{id}', 'notes://1/2', null],
    ['file:///{+path}', 'file:///a/b/c.txt', { path: 'a/b/c.txt' }],
    ['repo://{owner}/{repo}/issues', 'repo://me/app/issues', { owner: 'me', repo: 'app' }],
    ['search://items{?q,page}', 'search://items?q=hi&page=2', { q: 'hi', page: '2' }],
    ['search://items{?q,page}', 'search://items', {}],
    ['img://{name}{.ext}', 'img://cat.png', { name: 'cat', ext: 'png' }],
    ['path://root{/seg*}', 'path://root/a', { seg: ['a'] }],
    ['tags://{list*}', 'tags://a,b,c', { list: ['a', 'b', 'c'] }],
    // A variable ends at the first separator; before a final {.x} or {/x}, at the last.
    ['log://{year}-{month}-{day}', 'log://2026-12-27', { year: '2026', month: '12', day: '27' }],
    ['x://{a}.{b}.json', 'x://1.2.json', { a: '1', b: '2' }],
    ['img://{name}{.ext}', 'img://a.b.png', { name: 'a.b', ext: 'png' }],
    ['files://root{/path*}', 'files://root/a/b', { path: ['a', 'b'] }],
    ['files://root{/path*}', 'files://root/a', { path: ['a'] }],
    ['v://x{.parts*}', 'v://x.a.b', { parts: ['a', 'b'] }],
    // A decoded value can't bring back a separator, or be . or ..
    ['file:///docs/{name}', 'file:///docs/%2e%2e%2f%2e%2e%2fetc%2fpasswd', null],
    ['file:///docs/{name}', 'file:///docs/%2e%2e', null],
    ['file:///docs/{name}', 'file:///docs/a%20b', { name: 'a b' }],
    ['file:///{+path}', 'file:///a%2fb', { path: 'a/b' }],
    // Query parameters: each optional, in any order, unknown ones ignored.
    ['notes://search{?q,page}', 'notes://search?q=a', { q: 'a' }],
    ['notes://search{?q,page}', 'notes://search?page=2', { page: '2' }],
    ['notes://search{?q,page}', 'notes://search?page=2&q=a&utm=x', { q: 'a', page: '2' }],
    ['notes://search{?q,page}', 'notes://search/more', null],
    ['x://{a,b}', 'x://1,2', { a: '1', b: '2' }],
    ['files://{+dir}/{name}.txt', 'files://a/b/c.d.txt', { dir: 'a/b', name: 'c.d' }],
    ['files://{+dir}/{name}.txt', 'files://a.txt', null],
    ['m://{id}{;v}', 'm://7;v=2', { id: '7', v: '2' }],
    [
      'repo://{owner}/{repo}{?ref}',
      'repo://me/app?ref=main',
      { owner: 'me', repo: 'app', ref: 'main' },
    ],
    ['repo://{owner}/{repo}{?ref}', 'repo://me/app', { owner: 'me', repo: 'app' }],
    ['x://{+dir}/{name}{?q}', 'x://a/b?q=http://c/d', { dir: 'a', name: 'b', q: 'http://c/d' }],
    ['x://h{?tag*}', 'x://h?tag=a', { tag: ['a'] }],
    ['code://{c:3}', 'code://abc', { c: 'abc' }],
    ['code://{c:3}', 'code://abcd', null],
    ['notes://{id}', 'notes://a%00b', null],
    ['notes://{id}', 'notes://a%0Ab', null],
    ['file:///{+path}', 'file:///a/../../etc/passwd', null],
    ['file:///{+path}', 'file:///a/%2e%2e/etc', null],
    ['file:///{+path}', 'file:///a/b..c/d', { path: 'a/b..c/d' }],
    ['file:///base/{+path}', 'file:///base//etc/passwd', null],
    ['file:///{+path}', 'file:////etc/passwd', null],
    ['x://{+a}//{b}///c', 'x://p//q///c', { a: 'p', b: 'q' }],
    ['x://host/base{/segs*}', 'x://host/base//etc/passwd', null],
    ['fetch://page{?url}', 'fetch://page?url=https://x.dev/a?b=1', { url: 'https://x.dev/a?b=1' }],
    ['s://i{?q}', 's://i?q=a;b', { q: 'a;b' }],
    ['file:///{+path}', 'file:///%2Fetc', null],
    ['files://{+dir}/{name}/meta', 'files://a/b/c/meta', { dir: 'a/b', name: 'c' }],
    ['files://{+dir}/{name}/{version}', 'files://a/b/c/1', { dir: 'a/b', name: 'c', version: '1' }],
    ['file:///base/{+path}', 'file:///base/%2Fetc%2Fpasswd', null],
    ['file://{+path}', 'file:///etc', { path: '/etc' }],
    ['x://a{?q}', 'x://a;q=1', {}],
    ['x://{id}{;v}{?q}', 'x://5?q=2', { id: '5', q: '2' }],
    ['x://{id}{;v}{?q}', 'x://5;v=1?q=2', { id: '5', v: '1', q: '2' }],
    ['x://{+path}{;v}{?q}', 'x://a/b?q=2', { path: 'a/b', q: '2' }],
    ['x://{id}{?q}{&r}', 'x://5&r=1', { id: '5', r: '1' }],
    ['n://h;p/{id}{;v}{?q}', 'n://h;p/abc?q=1', { id: 'abc', q: '1' }],
    ['n://{+path}{?q}{&r}', 'n://a&b/c?q=1', { path: 'a&b/c', q: '1' }],
    ['x://a{?q:3}', 'x://a?q=abcdef', null],
    ['x://a{?q}', 'x://a?q=%00', null],
    ['x://i{?q,tags*}', 'x://i?q=a,b&tags=c', { q: 'a,b', tags: ['c'] }],
  ])('%s matches %s', (template, uri, expected) => {
    expect(new UriTemplate(template).match(uri)).toEqual(expected);
  });

  test('variable names', () => {
    expect(new UriTemplate('a://{x}/{+y}{?p,q}').variableNames).toEqual(['x', 'y', 'p', 'q']);
  });

  test.each([
    'notes://{id',
    'notes://id}',
    'notes://{a b}',
    'notes://fixed',
    '',
    'x://{a}{b}',
    'x://{+a}{b}',
    'x://{?q}/rest',
    'x://{__proto__}',
    'x://{a}/{a}',
    'x://{id:3*}',
    'x://{id:0}',
    'x://h{/a,b}',
    'x://h{.a,b}',
  ])('rejects %p', (template) => {
    expect(() => new UriTemplate(template)).toThrow(TypeError);
  });
});

describe('matching time', () => {
  test.each([
    ['files://{+dir}/{+name}.txt', `files://${'/'.repeat(60_000)}`],
    ['a://{+x}/{+y}/{+z}.txt', `a://${'/'.repeat(60_000)}`],
    ['a://{x}.{y}.json', `a://${'.'.repeat(60_000)}`],
  ])('%s is linear', (template, uri) => {
    const started = performance.now();

    new UriTemplate(template).match(uri);
    expect(performance.now() - started).toBeLessThan(250);
  });
});
