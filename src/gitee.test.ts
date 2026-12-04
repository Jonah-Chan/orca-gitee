import { afterEach, assert, test } from 'orca/testing'
import {
  createBranch, createIssue, createIssueComment, createPull, createPullComment, createRelease,
  getCurrentUser, getFileContent, getIssue, getPull, getRepository, listCheckRuns, listItems,
  listPullFiles, managePullReviewers, mergePull, parseRepository, resolvePullComment,
  reviewPull, searchIssues, setIssueLabels, testPull, updateIssue, updatePull
} from './gitee'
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

test('creates and updates issues using Gitee owner-scoped endpoints with repo in body', async () => {
  const seen: { method?: string; url: string; body?: unknown }[] = []
  globalThis.fetch = async (url, options) => {
    seen.push({ method: options?.method, url: String(url), body: options?.body ? JSON.parse(String(options.body)) : undefined })
    if (options?.method === 'POST' && String(url).endsWith('/issues')) {
      return Response.json({ ...issue, body: '详细描述', labels: [{ name: 'bug', color: 'f00' }] })
    }
    if (options?.method === 'PATCH') {
      return Response.json({ ...issue, state: 'closed', body: '已解决' })
    }
    if (String(url).includes('/comments')) {
      return Response.json({ id: 99, body: '收到', user: { login: 'dev' }, created_at: '2026-12-04', updated_at: '2026-12-04' })
    }
    if (String(url).includes('/labels')) {
      return Response.json([{ name: 'bug', color: 'f00' }])
    }
    return Response.json({ ...issue, body: '正文' })
  }
  const created = await createIssue({ repository: 'team/app', title: '修复测试', body: '详细描述', labels: ['bug'] }, 'pat-1')
  assert.equal(created.issue.number, 'I6AB12')
  assert.equal(seen[0].url, 'https://gitee.com/api/v5/repos/team/issues')
  assert.deepEqual(seen[0].body, { repo: 'app', title: '修复测试', body: '详细描述', labels: 'bug' })

  const updated = await updateIssue({ repository: 'team/app', number: 'I6AB12', state: 'closed', body: '已解决' }, 'pat-1')
  assert.equal(updated.issue.state, 'closed')
  assert.equal(seen[1].url, 'https://gitee.com/api/v5/repos/team/issues/I6AB12')
  assert.deepEqual(seen[1].body, { repo: 'app', body: '已解决', state: 'closed' })

  const comment = await createIssueComment({ repository: 'team/app', number: 'I6AB12', body: '收到' }, 'pat-1')
  assert.equal(comment.comment.id, 99)
  const labels = await setIssueLabels({ repository: 'team/app', number: 'I6AB12', labels: ['bug'], mode: 'add' }, 'pat-1')
  assert.deepEqual(labels.labels, ['bug'])
  const fetched = await getIssue({ repository: 'team/app', number: 'I6AB12' }, 'pat-1')
  assert.equal(fetched.issue.body, '正文')
})

test('creates, updates, reviews, tests, comments, resolves and merges Pull Requests', async () => {
  const calls: { method?: string; url: string; body?: unknown }[] = []
  const rawPr = {
    number: 18, title: 'feat: connector', state: 'open', draft: false, mergeable: true,
    user: { login: 'dev' }, head: { ref: 'feat/x', sha: 'aaaa111' }, base: { ref: 'master', sha: 'bbbb222' },
    body: 'PR body', labels: [], assignees: [], testers: []
  }
  globalThis.fetch = async (url, options) => {
    const u = String(url)
    calls.push({ method: options?.method, url: u, body: options?.body ? JSON.parse(String(options.body)) : undefined })
    if (u.endsWith('/merge')) return Response.json({ merged: true, sha: 'cccc333', message: 'ok' })
    if (u.endsWith('/review') || u.endsWith('/test') || u.endsWith('/resolve') || u.endsWith('/assignees')) return new Response(null, { status: 204 })
    if (u.endsWith('/files')) return Response.json([{ filename: 'src/a.ts', status: 'modified', additions: 4, deletions: 1, patch: { diff: '@@ -1 +1 @@' } }])
    if (u.endsWith('/comments')) return Response.json({ id: 7, body: 'LGTM', user: { login: 'rev' }, path: 'src/a.ts', position: 3, resolved: false })
    return Response.json(rawPr)
  }
  const created = await createPull({ repository: 'team/app', title: 'feat: connector', head: 'feat/x', base: 'master', draft: true, pruneSourceBranch: true }, 'pat-1')
  assert.equal(created.pull.prNumber, 18)
  assert.deepEqual(calls[0].body, { title: 'feat: connector', head: 'feat/x', base: 'master', draft: true, prune_source_branch: true })

  await updatePull({ repository: 'team/app', number: 18, state: 'open', draft: false }, 'pat-1')
  const fetched = await getPull({ repository: 'team/app', number: 18 }, 'pat-1')
  assert.equal(fetched.pull.headRef, 'feat/x')
  const files = await listPullFiles({ repository: 'team/app', number: 18 }, 'pat-1')
  assert.equal(files.items[0].patch, '@@ -1 +1 @@')
  const cmt = await createPullComment({ repository: 'team/app', number: 18, body: 'LGTM', commitId: 'aaaa111', path: 'src/a.ts', position: 3 }, 'pat-1')
  assert.equal(cmt.comment.path, 'src/a.ts')
  assert.equal((await resolvePullComment({ repository: 'team/app', commentId: 7, resolved: true }, 'pat-1')).resolved, true)
  assert.equal((await reviewPull({ repository: 'team/app', number: 18, force: true }, 'pat-1')).reviewed, true)
  assert.equal((await testPull({ repository: 'team/app', number: 18 }, 'pat-1')).tested, true)
  await managePullReviewers({ repository: 'team/app', number: 18, role: 'assignees', action: 'add', users: ['alice', 'bob'] }, 'pat-1')
  const merged = await mergePull({ repository: 'team/app', number: 18, mergeMethod: 'squash', pruneSourceBranch: true }, 'pat-1')
  assert.equal(merged.merged, true)
  assert.equal(merged.sha, 'cccc333')
})

test('supports user, repo, branches, check-runs, contents, releases, search and guards writes', async () => {
  await assert.rejects(createPull({ repository: 'team/app', title: 'x', head: 'a', base: 'b' }, null), /私人令牌/)
  await assert.rejects(createPull({ repository: 'team/app', title: 'x', head: 'main', base: 'main' }, 'pat'), /不能相同/)
  await assert.rejects(mergePull({ repository: 'team/app', number: 1, mergeMethod: 'invalid' as 'merge' }, 'pat'), /合并方式无效/)
  await assert.rejects(getFileContent({ repository: 'team/app', path: '../secret' }, 'pat'), /路径无效/)

  globalThis.fetch = async (url) => {
    const u = String(url)
    if (u.endsWith('/user')) return Response.json({ id: 5, login: 'jonah', name: 'Jonah' })
    if (u.endsWith('/repos/team/app')) return Response.json({ full_name: 'team/app', default_branch: 'main', private: true, stargazers_count: 9, forks_count: 2, open_issues_count: 3 })
    if (u.endsWith('/branches')) return Response.json({ name: 'feat/new', commit: { sha: '123456' }, protected: false })
    if (u.includes('/check-runs')) return Response.json({ total_count: 1, check_runs: [{ id: 1, name: 'CI', status: 'completed', conclusion: 'success' }] })
    if (u.includes('/contents/README.md')) return Response.json({ path: 'README.md', name: 'README.md', sha: 's1', encoding: 'base64', content: Buffer.from('# Hello').toString('base64') })
    if (u.endsWith('/releases')) return Response.json({ id: 3, tag_name: 'v0.2.0', name: 'v0.2.0', target_commitish: 'main', prerelease: false })
    return Response.json([{ number: 'I1', title: 'hit', state: 'open', user: { login: 'u' }, repository: { full_name: 'team/app' } }])
  }
  assert.equal((await getCurrentUser('pat')).login, 'jonah')
  assert.equal((await getRepository('team/app', 'pat')).defaultBranch, 'main')
  assert.equal((await createBranch({ repository: 'team/app', branchName: 'feat/new', refs: 'main' }, 'pat')).name, 'feat/new')
  assert.equal((await listCheckRuns({ repository: 'team/app', ref: 'main' }, 'pat')).items[0].conclusion, 'success')
  assert.equal((await getFileContent({ repository: 'team/app', path: 'README.md' }, 'pat')).content, '# Hello')
  assert.equal((await createRelease({ repository: 'team/app', tagName: 'v0.2.0', targetCommitish: 'main' }, 'pat')).release.tagName, 'v0.2.0')
  assert.equal((await searchIssues({ q: 'hit', repository: 'team/app' }, 'pat')).items[0].number, 'I1')
})
