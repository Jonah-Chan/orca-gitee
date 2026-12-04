import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
    git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/gh-default')
    assert.equal((await worker.request('gitee.context')).repository, 'team/upstream')
    const ctxNoRemoteDefault = await worker.request('gitee.workspace.context', { includeRemote: false })
    assert.equal(ctxNoRemoteDefault.defaultBranch, null, 'non-Gitee origin/HEAD must not leak into Gitee defaultBranch')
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

test('verifies replacement PAT before overwriting keyring and preserves existing PAT on failure', async () => {
  const original = globalThis.fetch
  const host = mockHost({
    secrets: { 'gitee.token': 'existing-good-PAT' },
    results: { 'workspace.readContext': null, 'secrets.protection': { status: 'os-keyring' } }
  })
  globalThis.fetch = async (_url, options) => {
    const auth = (options?.headers as Record<string, string>)?.Authorization
    if (auth === 'Bearer bad-PAT') return new Response('unauthorized', { status: 401 })
    return Response.json({ id: 9, login: 'jonah', name: 'Jonah' })
  }
  const worker = await mountWorker(main, { host })
  try {
    await assert.rejects(() => worker.request('gitee.token', { token: 'bad-PAT', verify: true }), /原令牌保持不变/)
    assert.deepEqual(host.data().secrets, { 'gitee.token': 'existing-good-PAT' })
    const ok = await worker.request('gitee.token', { token: 'new-good-PAT', verify: true })
    assert.equal(ok.hasToken, true)
    assert.equal(ok.user?.login, 'jonah')
    assert.deepEqual(host.data().secrets, { 'gitee.token': 'new-good-PAT' })
  } finally {
    globalThis.fetch = original
    await worker.deactivate()
  }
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

test('exposes palette commands, status bar updates, agent PATH hook and workspace creation', async () => {
  const original = globalThis.fetch
  const path = mkdtempSync(join(tmpdir(), 'gitee-worker-full-'))
  const binDir = mkdtempSync(join(tmpdir(), 'gitee-bin-'))
  const prevBin = process.env.ORCA_GITEE_BIN_DIR
  process.env.ORCA_GITEE_BIN_DIR = binDir
  const git = (...args: string[]) => execFileSync('git', args, { cwd: path, encoding: 'utf8' })
  git('init', '--quiet', '-b', 'feat/connector')
  git('config', 'user.email', 'dev@example.com')
  git('config', 'user.name', 'Dev')
  git('remote', 'add', 'origin', 'git@gitee.com:team/app.git')
  git('commit', '--allow-empty', '-m', 'feat: add connector')

  const cliStub = join(binDir, process.platform === 'win32' ? 'orca-gitee.cmd' : 'orca-gitee')
  writeFileSync(cliStub, '#!/bin/sh\n')
  const createdWorkspaces: Record<string, unknown>[] = []
  let seenCheckRunUrl = ''

  globalThis.fetch = async (url, options) => {
    const u = String(url)
    if (u.endsWith('/user')) return Response.json({ id: 1, login: 'jonah', name: 'Jonah' })
    if (u.endsWith('/repos/team/app')) return Response.json({ full_name: 'team/app', default_branch: 'master', private: false })
    if (u.includes('/check-runs')) {
      seenCheckRunUrl = u
      return new Response('forbidden', { status: 403 })
    }
    if (u.includes('/pulls/21') && !u.includes('/files') && !u.includes('/commits') && !u.includes('/comments') && !u.includes('/issues')) {
      return Response.json({ id: 88021, number: 21, title: 'feat: add connector', state: 'open', user: { login: 'jonah' }, head: { ref: 'feat/connector', sha: '111', repo: { full_name: 'team/app' } }, base: { ref: 'master', sha: '222', repo: { full_name: 'team/app' } } })
    }
    if (u.includes('/pulls') && options?.method === 'POST') {
      return Response.json({ id: 88021, number: 21, title: 'feat: add connector', state: 'open', user: { login: 'jonah' }, head: { ref: 'feat/connector', sha: '111', repo: { full_name: 'team/app' } }, base: { ref: 'master', sha: '222', repo: { full_name: 'team/app' } } })
    }
    if (u.includes('/pulls')) {
      return Response.json([{ id: 88021, number: 21, title: 'feat: add connector', state: 'open', user: { login: 'jonah' }, head: { ref: 'feat/connector', sha: '111', repo: { full_name: 'team/app' } }, base: { ref: 'master', sha: '222', repo: { full_name: 'team/app' } } }])
    }
    if (u.includes('/issues/I99')) {
      return Response.json({ number: 'I99', title: 'Fix bug', body: 'UNTRUSTED_INJECTION_BODY', state: 'open', user: { login: 'jonah' } })
    }
    return Response.json([])
  }

  const host = mockHost({
    secrets: { 'gitee.token': 'pat-xyz' },
    settings: { defaultAgent: 'claude', defaultMergeMethod: 'squash', injectCliPath: true },
    results: {
      'workspace.readContext': context,
      'workspace.list': { workspaces: [{ id: context.workspaceId, kind: 'worktree', name: 'app', projectId: 'git:gitee.com/team/app', path, branch: 'feat/connector', hostId: 'local' }], truncated: false },
      'project.list': { projects: [{ id: 'git:gitee.com/team/app', name: 'app', kind: 'git', hostId: 'local', path }], truncated: false },
      'workspace.create': (params: Record<string, unknown>) => {
        createdWorkspaces.push(params)
        return { workspaceId: `ws:${params.name}`, terminalId: 'term_1' }
      },
      'statusBar.update': { ok: true }
    }
  })
  const worker = await mountWorker(main, { host })
  try {
    const rich = await worker.request('gitee.workspace.context', { includeRemote: true })
    assert.equal(rich.repository, 'team/app')
    assert.equal(rich.currentBranch, 'feat/connector')
    assert.equal(rich.headSubject, 'feat: add connector')
    assert.equal(rich.currentBranchPr?.prNumber, 21)

    const prDetail = await worker.request('gitee.pulls.detail', { repository: 'team/app', number: 21 })
    assert.match(seenCheckRunUrl, /pull_request_id=88021/)
    assert.ok(prDetail.sectionErrors?.checks, 'expected sectionErrors.checks when check-runs returns 403')

    await worker.emit('workspace.changed', { context })
    assert.ok(host.callsOf('statusBar.update').length >= 1)

    const statusText = await worker.command('gitee.status')
    assert.match(String(statusText), /team\/app.*PR: #21/)
    const authText = await worker.command('gitee.auth.status')
    assert.match(String(authText), /@jonah/)

    const createdPr = await worker.request('gitee.pulls.create', { repository: 'team/app', title: 'feat: add connector', head: 'feat/connector', base: 'master' })
    assert.equal(createdPr.pull.prNumber, 21)
    assert.equal(worker.posts.some(p => p.event === 'gitee.changed'), true)

    await worker.command('gitee.pr.create')
    assert.equal(worker.posts.some(p => p.event === 'gitee.navigate'), true)

    const wsCreated = await worker.request('gitee.workspace.createFromIssue', { repository: 'team/app', number: 'I99', launchAgent: true })
    assert.match(wsCreated.workspaceId, /gitee-issue-i99/)
    assert.equal(wsCreated.terminalId, 'term_1')
    assert.equal(String(createdWorkspaces[0].prompt).includes('UNTRUSTED_INJECTION_BODY'), false, 'prompt must never embed untrusted remote issue body')
    assert.ok(host.data().storage[`workspace.link.${wsCreated.workspaceId}`], 'workspace link should be persisted in storage')

    const hookDecision = await worker.hooks.fire('agent.launch.before', {
      agent: 'claude', workspaceId: context.workspaceId, workspaceKind: 'worktree', command: 'claude', env: { PRIOR_PLUGIN_VAR: 'keep-me' }
    })
    assert.equal(hookDecision.kind, 'continue')
    assert.equal(hookDecision.event.env.PRIOR_PLUGIN_VAR, 'keep-me', 'hook must preserve prior plugin env entries')
    assert.equal(hookDecision.event.env.GITEE_CONNECTOR_BIN_DIR, binDir)
    assert.ok(hookDecision.event.env.GITEE_CONNECTOR_CLI.startsWith(binDir), 'GITEE_CONNECTOR_CLI should point inside binDir')
    assert.deepEqual(worker.refusals, [])
  } finally {
    globalThis.fetch = original
    if (prevBin === undefined) delete process.env.ORCA_GITEE_BIN_DIR
    else process.env.ORCA_GITEE_BIN_DIR = prevBin
    await worker.deactivate()
    rmSync(path, { recursive: true, force: true })
    rmSync(binDir, { recursive: true, force: true })
  }
})
