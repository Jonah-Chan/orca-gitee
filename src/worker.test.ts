import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, hostError, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

const context = { workspaceId: 'identity:opaque', branch: 'main', displayName: 'same name', terminals: [] }

test('matches the opaque focused id and prefers origin, falling back to other Gitee fetch remotes', async () => {
  const path = mkdtempSync(join(tmpdir(), 'gitee workspace ; '))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: path, encoding: 'utf8' })
  git('init', '--quiet')
  git('remote', 'add', 'upstream', 'git@gitee.com:team/upstream.git')
  git('remote', 'add', 'origin', 'https://gitee.com/team/origin.git')
  const host = mockHost({ results: {
    'workspace.readContext': context,
    'workspace.list': { workspaces: [
      { id: 'other', kind: 'worktree', name: 'same name', path: '/not-the-focus', branch: 'main', hostId: 'local' },
      { id: context.workspaceId, kind: 'worktree', name: 'same name', path, branch: 'main', hostId: null }
    ], truncated: false }
  } })
  const worker = await mountWorker(main, { host })
  try {
    assert.deepEqual(await worker.request('gitee.context'), { repository: 'team/origin', hasToken: false })
    git('remote', 'set-url', 'origin', 'https://github.com/team/project.git')
    assert.equal((await worker.request('gitee.context')).repository, 'team/upstream')
    git('remote', 'remove', 'upstream')
    git('remote', 'set-url', 'origin', 'mirrors/project')
    assert.equal((await worker.request('gitee.context')).repository, null)
    git('remote', 'remove', 'origin')
    assert.equal((await worker.request('gitee.context')).repository, null)
    // Ordinary non-Git folders also have no repository suggestion.
    rmSync(join(path, '.git'), { recursive: true })
    assert.equal((await worker.request('gitee.context')).repository, null)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    rmSync(path, { recursive: true, force: true })
  }
})

test('does not guess a workspace or run local Git for remote and WSL paths', async () => {
  for (const [hostId, path] of [
    ['ssh:server', '/missing'], ['runtime:other', '/missing'],
    ['local', '\\\\wsl.localhost\\Ubuntu\\repo'], [null, '//WSL$/Ubuntu/repo']
  ] as const) {
    const host = mockHost({ results: {
      'workspace.readContext': context,
      'workspace.list': { workspaces: [{ id: context.workspaceId, kind: 'worktree', name: 'repo', branch: 'main', hostId, path }], truncated: false }
    } })
    const worker = await mountWorker(main, { host })
    assert.deepEqual(await worker.request('gitee.context'), { repository: null, hasToken: false })
    await worker.deactivate()
  }
  for (const focused of [null, { branch: 'main', displayName: 'repo', terminals: [] }, context]) {
    const host = mockHost({ results: {
      'workspace.readContext': focused,
      'workspace.list': { workspaces: [], truncated: true }
    } })
    const worker = await mountWorker(main, { host })
    assert.equal((await worker.request('gitee.context')).repository, null)
    if (!focused || !('workspaceId' in focused)) assert.equal(host.callsOf('workspace.list').length, 0)
    await worker.deactivate()
  }
})

test('stores and deletes PAT only in OS encrypted secrets and returns only its presence', async () => {
  const host = mockHost({ results: {
    'workspace.readContext': null, 'secrets.protection': { status: 'os-keyring' }
  } })
  const worker = await mountWorker(main, { host })
  assert.deepEqual(await worker.request('gitee.token', { token: '  example-PAT  ' }), { hasToken: true })
  assert.deepEqual(host.data().secrets, { 'gitee.token': 'example-PAT' })
  assert.deepEqual(await worker.request('gitee.context'), { repository: null, hasToken: true })
  for (const token of ['has space', 'abc\nxyz', '中文']) {
    await assert.rejects(() => worker.request('gitee.token', { token }), /ASCII/)
  }
  assert.deepEqual(await worker.request('gitee.token', { token: ' ' }), { hasToken: false })
  assert.deepEqual(host.data(), { storage: {}, settings: {}, secrets: {} })
  assert.deepEqual(worker.logs, [])
  assert.deepEqual(worker.posts, [])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('translates secret failures without returning the secret or raw host error', async () => {
  const host = mockHost({ secrets: { 'gitee.token': 'existing' }, results: {
    'secrets.protection': { status: 'unavailable' },
    'secrets.get': () => { throw hostError('action_failed', 'leaked-PAT') }
  } })
  const worker = await mountWorker(main, { host })
  await assert.rejects(() => worker.request('gitee.token', { token: 'new-PAT' }), /无法更新访问令牌/)
  await assert.rejects(() => worker.request('gitee.list', { repository: 'a/b', kind: 'issues', state: 'open', page: 1 }), /无法读取访问令牌/)
  assert.deepEqual(host.data().secrets, { 'gitee.token': 'existing' })
  host.respond('secrets.protection', { status: 'os-keyring' })
  host.respond('secrets.set', () => { throw hostError('action_failed', 'new-PAT') })
  await assert.rejects(() => worker.request('gitee.token', { token: 'new-PAT' }), /无法更新访问令牌/)
  assert.deepEqual(worker.logs, [])
  await worker.deactivate()
})

test('lists through the shared API using the saved PAT, without returning it', async () => {
  const original = globalThis.fetch
  const host = mockHost({ secrets: { 'gitee.token': 'example-PAT' } })
  const worker = await mountWorker(main, { host })
  globalThis.fetch = async (url, options) => {
    assert.equal(String(url), 'https://gitee.com/api/v5/repos/team/repo/issues?state=closed&page=2&per_page=20')
    assert.equal((options?.headers as Record<string, string>).Authorization, 'Bearer example-PAT')
    return new Response('[]', { status: 200 })
  }
  try {
    assert.deepEqual(await worker.request('gitee.list', { repository: 'team/repo', kind: 'issues', state: 'closed', page: 2 }),
      { repository: 'team/repo', items: [], hasNext: false })
    assert.deepEqual(worker.logs, [])
    assert.deepEqual(worker.posts, [])
  } finally {
    globalThis.fetch = original
    await worker.deactivate()
  }
})
