import { afterEach, assert, test } from 'orca/testing'
import { listItems, parseRepository } from './gitee'
import type { Kind, State } from './protocol'

const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })
const input = { repository: 'owner/repo', kind: 'issues' as Kind, state: 'open' as State, page: 1 }
const issue = { number: 'I6AB12', title: '修复测试', state: 'open', user: { login: 'author' } }

test('parses repository names and real HTTPS/SSH remotes', () => {
  for (const value of ['owner/repo', ' owner/repo ', 'https://gitee.com/owner/repo.git',
    'https://GITEE.com/owner/repo/', 'git@gitee.com:owner/repo.git', 'ssh://git@gitee.com/owner/repo.git']) {
    assert.equal(parseRepository(value), 'owner/repo')
  }
  assert.equal(parseRepository('my-org/repo.name_1'), 'my-org/repo.name_1')
})

test('rejects foreign origins, credentials, nested paths and encoded traversal', () => {
  for (const value of ['', 'owner', 'a/b/c', '../repo', 'owner/..',
    'https://gitee.com.evil.test/a/b', 'https://user:secret@gitee.com/a/b',
    'https://gitee.com:443/a/b', 'http://gitee.com/a/b', 'git@other.test:a/b',
    'ssh://user@gitee.com/a/b', 'https://gitee.com/a/b?access_token=secret',
    'https://gitee.com/a/b#fragment', 'a/%2e%2e', 'a/b\\c', 'a/b\nc']) {
    assert.equal(parseRepository(value), null)
  }
})

test('validates panel input before any network access', async () => {
  globalThis.fetch = async () => { assert.fail('invalid input reached network') }
  for (const bad of [null, {}, { ...input, kind: 'files' }, { ...input, state: 'merged' },
    { ...input, repository: 'evil.test/a/b' }, ...[0, -1, 1.5, '1', NaN, Infinity, 2147483648].map(page => ({ ...input, page }))]) {
    await assert.rejects(listItems(bad as typeof input, null), /无效/)
  }
})

test('uses header auth, fixed origin and no redirects; preserves issue number', async () => {
  globalThis.fetch = async (url, options) => {
    assert.equal(String(url), 'https://gitee.com/api/v5/repos/owner/repo/issues?state=open&page=1&per_page=20')
    assert.equal(options?.redirect, 'error')
    assert.equal(options?.credentials, 'omit')
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer secret-token')
    return Response.json([{ ...issue, html_url: 'https://evil.test' }], { headers: { total_page: '2' } })
  }
  assert.deepEqual(await listItems(input, 'secret-token'), {
    items: [{ number: 'I6AB12', title: '修复测试', state: 'open', author: 'author',
      url: 'https://gitee.com/owner/repo/issues/I6AB12' }], hasNext: true, repository: 'owner/repo'
  })
})

test('public PR requests omit auth and normalize numeric numbers', async () => {
  globalThis.fetch = async (url, options) => {
    assert.equal(new Headers(options?.headers).has('Authorization'), false)
    assert.match(String(url), /\/pulls\?state=merged&page=2&per_page=20$/)
    return Response.json([{ ...issue, number: 42, state: 'merged', user: null }], { headers: { total_page: '2' } })
  }
  const result = await listItems({ ...input, kind: 'pulls', state: 'merged', page: 2 }, null)
  assert.equal(result.items[0].number, '42')
  assert.equal(result.items[0].author, '未知用户')
  assert.equal(result.hasNext, false)
})

test('reads Gitee single-quoted pagination links without following them', async () => {
  for (const [link, expected] of [["<https://gitee.com/next>; rel='next'", true],
    ['<https://gitee.com/last>; rel="last"', false]] as const) {
    globalThis.fetch = async () => Response.json([issue], { headers: { link } })
    assert.equal((await listItems(input, null)).hasNext, expected)
  }
  for (const length of [0, 20]) {
    globalThis.fetch = async () => Response.json(Array(length).fill(issue))
    assert.equal((await listItems(input, null)).hasNext, length === 20)
  }
})

test('returns Chinese errors without reflecting server or transport secrets', async () => {
  for (const status of [401, 403, 404, 429, 500, 302]) {
    globalThis.fetch = async () => new Response('secret-token', { status })
    await assert.rejects(listItems(input, 'secret-token'), error => {
      assert(error instanceof Error)
      assert(!error.message.includes('secret-token'))
      assert.match(error.message, /Gitee|仓库/)
      return true
    })
  }
  globalThis.fetch = async () => { throw new Error('secret-token') }
  await assert.rejects(listItems(input, 'secret-token'), /^Error: 无法连接 Gitee/)
})

test('rejects malformed API responses at the response boundary', async () => {
  for (const body of [{ message: 'secret-token' }, [null], [{ ...issue, number: 3 }],
    [{ ...issue, title: null }], [{ ...issue, number: '../evil' }]]) {
    globalThis.fetch = async () => Response.json(body)
    await assert.rejects(listItems(input, null), /格式无效/)
  }
  globalThis.fetch = async () => new Response('<html>secret-token</html>')
  await assert.rejects(listItems(input, null), /无法读取/)
})
