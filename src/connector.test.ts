import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createConnectorClient, readBridgeMeta } from './core/bridge-client.mjs'
import { runCli } from './core/cli.mjs'
import { createMcpDispatcher, startMcpStdioServer } from './core/mcp-server.mjs'
import { MCP_TOOLS } from './core/mcp-tools.mjs'
import * as main from './worker'

test('starts authenticated Unix socket bridge, rejects unauthorized callers, and serves RPC via OS secrets', async () => {
  const originalFetch = globalThis.fetch
  const stateDir = mkdtempSync(join(tmpdir(), 'orca-gitee-state-'))
  const prevState = process.env.ORCA_GITEE_STATE_DIR
  process.env.ORCA_GITEE_STATE_DIR = stateDir

  globalThis.fetch = async (url, options) => {
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer secret-keyring-pat')
    const u = String(url)
    if (u.endsWith('/user')) return Response.json({ id: 7, login: 'jonah', name: 'Jonah' })
    if (u.endsWith('/pulls') && options?.method === 'POST') {
      return Response.json({ number: 42, title: 'feat: bridge PR', state: 'open', user: { login: 'jonah' }, head: { ref: 'feat/a', sha: '111' }, base: { ref: 'master', sha: '222' } })
    }
    return Response.json([])
  }

  const host = mockHost({
    secrets: { 'gitee.token': 'secret-keyring-pat' },
    settings: { enableBridge: true },
    results: { 'workspace.readContext': null }
  })
  const worker = await mountWorker(main, { host })
  try {
    const meta = readBridgeMeta(stateDir)
    assert.ok(meta)
    assert.equal(existsSync(meta.mcpLauncherPath), true)
    assert.equal(existsSync(meta.cliPath), true)
    if (process.platform !== 'win32') {
      assert.equal(statSync(join(stateDir, 'bridge.json')).mode & 0o777, 0o600)
    }

    // Unauthorized request must get 401
    const unauthStatus = await new Promise<number>(resolveStatus => {
      const req = httpRequest({ socketPath: meta.socketPath, path: '/rpc', method: 'POST', headers: { Authorization: 'Bearer wrong' } }, res => {
        res.resume()
        resolveStatus(res.statusCode ?? 0)
      })
      req.end(JSON.stringify({ action: 'auth.status' }))
    })
    assert.equal(unauthStatus, 401)

    // Authorized client uses worker PAT without ever seeing PAT
    const client = createConnectorClient({ stateDir })
    const auth = await client.call('auth.status') as { hasToken: boolean; user: { login: string } }
    assert.equal(auth.hasToken, true)
    assert.equal(auth.user.login, 'jonah')
    assert.equal(JSON.stringify(auth).includes('secret-keyring-pat'), false)

    // Mutation through bridge notifies panel
    const created = await client.call('pulls.create', {
      repository: 'team/app', title: 'feat: bridge PR', head: 'feat/a', base: 'master'
    }) as { pull: { prNumber: number } }
    assert.equal(created.pull.prNumber, 42)
    assert.equal(worker.posts.some(p => p.event === 'gitee.changed'), true)
  } finally {
    globalThis.fetch = originalFetch
    if (prevState === undefined) delete process.env.ORCA_GITEE_STATE_DIR
    else process.env.ORCA_GITEE_STATE_DIR = prevState
    await worker.deactivate()
    assert.equal(readBridgeMeta(stateDir), null)
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test('MCP server exposes 44 tools with annotations, enforces schema validation, cancellation and framing', async () => {
  assert.equal(MCP_TOOLS.length, 44)
  for (const tool of MCP_TOOLS) {
    assert.ok(tool.annotations && typeof tool.annotations.readOnlyHint === 'boolean', `missing annotations on ${tool.name}`)
  }
  const calls: { action: string; input: unknown }[] = []
  const dispatch = createMcpDispatcher(async (action: string, input: unknown) => {
    calls.push({ action, input })
    if (action === 'context') return { repository: 'team/app', currentBranch: 'feat/x', hasToken: true }
    if (action === 'pulls.create') return { repository: 'team/app', pull: { number: '9', prNumber: 9, title: 'feat' } }
    if (action === 'pulls.test') return { repository: 'team/app', number: 9, tested: true }
    if (action === 'issues.create') throw new Error('测试失败路径')
    return { ok: true }
  })

  const init = (await dispatch({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }))!
  assert.equal(init.result.protocolVersion, '2025-06-18')
  assert.equal(init.result.serverInfo.name, 'orca-gitee')

  const list = (await dispatch({ jsonrpc: '2.0', id: 2, method: 'tools/list' }))!
  assert.equal(list.result.tools.length, 44)
  assert.ok(list.result.tools.some((t: { name: string }) => t.name === 'gitee_create_pull_request'))
  assert.ok(list.result.tools.some((t: { name: string }) => t.name === 'gitee_create_worktree_from_pull_request'))

  // Invalid review kind must be rejected BEFORE calling backend (zero writes!)
  const badReview = (await dispatch({
    jsonrpc: '2.0', id: 20, method: 'tools/call',
    params: { name: 'gitee_review_pull_request', arguments: { repository: 'team/app', number: 9, kind: 'request_changes' } }
  }))!
  assert.equal(badReview.result.isError, true)
  assert.equal(calls.length, 0)

  // Proto pollution & missing prompt arg must be rejected
  const protoPrompt = (await dispatch({ jsonrpc: '2.0', id: 21, method: 'prompts/get', params: { name: 'toString' } }))!
  assert.ok(protoPrompt.error)
  const missingArgPrompt = (await dispatch({ jsonrpc: '2.0', id: 22, method: 'prompts/get', params: { name: 'gitee_review_pr', arguments: {} } }))!
  assert.ok(missingArgPrompt.error)

  const created = (await dispatch({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'gitee_create_pull_request', arguments: { repository: 'team/app', title: 'feat', head: 'feat/x', base: 'master' } }
  }))!
  assert.equal(created.result.isError, undefined)
  assert.match(created.result.content[0].text, /"prNumber": 9/)

  const tested = (await dispatch({
    jsonrpc: '2.0', id: 4, method: 'tools/call',
    params: { name: 'gitee_review_pull_request', arguments: { repository: 'team/app', number: 9, kind: 'test' } }
  }))!
  assert.match(tested.result.content[0].text, /"tested": true/)

  const errCall = (await dispatch({
    jsonrpc: '2.0', id: 5, method: 'tools/call',
    params: { name: 'gitee_create_issue', arguments: { title: 'fail' } }
  }))!
  assert.equal(errCall.result.isError, true)
  assert.equal(errCall.result.content[0].text, '测试失败路径')

  const resRead = (await dispatch({ jsonrpc: '2.0', id: 6, method: 'resources/read', params: { uri: 'gitee://context' } }))!
  assert.match(resRead.result.contents[0].text, /team\/app/)
  const prompt = (await dispatch({ jsonrpc: '2.0', id: 7, method: 'prompts/get', params: { name: 'gitee_review_pr', arguments: { number: '9' } } }))!
  assert.match(prompt.result.messages[0].content.text, /number=9/)

  // Test NDJSON + Content-Type-before-Content-Length framing + cancellation of queued write
  for (const mode of ['ndjson', 'content-length'] as const) {
    const stdin = new PassThrough()
    const stdout = new PassThrough()
    let outText = ''
    stdout.on('data', chunk => { outText += chunk.toString('utf8') })
    const server = startMcpStdioServer({
      stdin, stdout,
      client: { call: async () => ({ repository: 'team/app' }) }
    })
    const reqJson = JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'ping' })
    stdin.write(mode === 'ndjson' ? `${reqJson}\n` : `Content-Type: application/vscode-jsonrpc; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(reqJson)}\r\n\r\n${reqJson}`)
    stdin.end()
    await server.waitIdle()
    assert.match(outText, /"id":10/)
  }

  // Queued write cancelled before execution must never run, AND in-flight call must receive live AbortSignal
  const executed: string[] = []
  let firstSignal: AbortSignal | undefined
  let releaseFirst!: () => void
  const firstGate = new Promise<void>(r => { releaseFirst = r })
  const cStdin = new PassThrough()
  const cStdout = new PassThrough()
  const cServer = startMcpStdioServer({
    stdin: cStdin, stdout: cStdout,
    client: {
      call: async (action: string, _input?: Record<string, unknown>, ctx?: { signal?: AbortSignal }) => {
        executed.push(action)
        if (action === 'issues.create') {
          firstSignal = ctx?.signal
          await firstGate
        }
        return { ok: true }
      }
    }
  })
  cStdin.write(JSON.stringify({ jsonrpc: '2.0', id: 101, method: 'tools/call', params: { name: 'gitee_create_issue', arguments: { title: 'first' } } }) + '\n')
  cStdin.write(JSON.stringify({ jsonrpc: '2.0', id: 102, method: 'tools/call', params: { name: 'gitee_merge_pull_request', arguments: { number: 9 } } }) + '\n')
  cStdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 102 } }) + '\n')
  await new Promise(r => setTimeout(r, 15))
  assert.ok(firstSignal && !firstSignal.aborted, 'in-flight MCP call must receive live AbortSignal')
  cStdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 101 } }) + '\n')
  await new Promise(r => setTimeout(r, 15))
  assert.equal(firstSignal?.aborted, true, 'notifications/cancelled must abort the forwarded AbortSignal')
  releaseFirst()
  cStdin.end()
  await cServer.waitIdle()
  assert.deepEqual(executed, ['issues.create'])
})

test('orca-gitee CLI runs PR, Issue, Repo, Search, Worktree, and install-cli commands cleanly', async () => {
  const seen: { action: string; input: unknown }[] = []
  const fakeClient = {
    call: async (action: string, input: unknown) => {
      seen.push({ action, input })
      if (action === 'context') return { repository: 'team/app', currentBranch: 'feat/x', defaultBranch: 'master', currentBranchPr: { prNumber: 12, number: '12', title: 'PR 12' } }
      if (action === 'pulls.list') return { repository: 'team/app', items: [{ number: '12', prNumber: 12, title: 'PR 12', state: 'open', draft: false, headRef: 'feat/x', baseRef: 'master', url: 'https://gitee.com/team/app/pulls/12' }], hasNext: false }
      if (action === 'pulls.create') return { repository: 'team/app', pull: { prNumber: 13, number: '13', title: 'New PR' } }
      if (action === 'pulls.merge') return { repository: 'team/app', number: 12, merged: true, sha: 'abc' }
      if (action === 'issues.create') return { repository: 'team/app', issue: { number: 'I88', title: 'Bug' } }
      if (action === 'workspace.createFromIssue') return { workspaceId: 'ws-1', branchName: 'gitee-issue-i88' }
      return { ok: true, action }
    }
  }
  const exec = async (args: string[]) => {
    let stdout = ''
    let stderr = ''
    const code = await runCli(args, {
      client: fakeClient,
      stdout: { write: (s: string) => { stdout += s } },
      stderr: { write: (s: string) => { stderr += s } }
    })
    return { code, stdout, stderr }
  }

  assert.equal((await exec(['pr', 'list', '--repo', 'team/app'])).code, 0)
  const prCreate = await exec(['pr', 'create', '--repo', 'team/app', '--title', 'New PR', '--head', 'feat/x', '--base', 'master', '--draft', '--prune', '--json'])
  assert.equal(prCreate.code, 0)
  assert.equal(JSON.parse(prCreate.stdout).pull.prNumber, 13)

  const prMerge = await exec(['pr', 'merge', '--method', 'squash', '--prune', '--json'])
  assert.equal(prMerge.code, 0)
  assert.equal(JSON.parse(prMerge.stdout).merged, true)
  const implicitMerge = seen.find(s => s.action === 'pulls.merge')
  assert.equal((implicitMerge?.input as { repository?: string })?.repository, 'team/app', 'implicit PR write must pin repository from context')

  const issueCreate = await exec(['issue', 'create', '--repo', 'team/app', '--title', 'Bug', '--labels', 'bug,p1', '--json'])
  assert.equal(issueCreate.code, 0)
  assert.equal(JSON.parse(issueCreate.stdout).issue.number, 'I88')

  const wt = await exec(['worktree', 'issue', 'I88', '--agent', 'claude', '--json'])
  assert.equal(wt.code, 0)
  assert.equal(JSON.parse(wt.stdout).workspaceId, 'ws-1')

  // Security & parsing regression checks
  assert.equal((await exec(['repo', 'view', 'team/app', '--json'])).code, 0)
  assert.equal((await exec(['pr', 'merge', '#12', '--squash', '--json'])).code, 0)
  assert.equal((await exec(['pr', 'review', '12'])).code, 1, 'pr review without explicit action must fail')
  assert.equal((await exec(['pr', 'merge', '--repo', 'other/repo'])).code, 1, 'omitted PR number with different --repo must fail')
  assert.equal((await exec(['pr', 'list', '--state', '--json'])).code, 1, 'missing flag value before --json must fail')
  assert.equal((await exec(['pr', 'list', '--page'])).code, 1, 'missing --page value must fail')
  assert.equal((await exec(['issue', 'label', 'I88'])).code, 1, 'issue label without --labels must fail')
  assert.equal((await exec(['pr', 'ready', '12', '--json'])).code, 0)
  assert.equal((await exec(['api', '/repos/team/app', '--json'])).code, 0)

  // Compound pr review with explicit PR number & no --repo must pin repository once for ALL writes
  const beforeReview = seen.length
  const compoundReview = await exec(['pr', 'review', '12', '--body', 'LGTM', '--approve', '--json'])
  assert.equal(compoundReview.code, 0)
  const reviewWrites = seen.slice(beforeReview).filter(s => s.action === 'pulls.comments.create' || s.action === 'pulls.review')
  assert.equal(reviewWrites.length, 2)
  assert.equal((reviewWrites[0].input as { repository?: string }).repository, 'team/app')
  assert.equal((reviewWrites[1].input as { repository?: string }).repository, 'team/app')

  const binDir = mkdtempSync(join(tmpdir(), 'orca-gitee-cli-install-'))
  try {
    const inst = await exec(['install-cli', '--dir', binDir, '--json'])
    assert.equal(inst.code, 0)
    const parsed = JSON.parse(inst.stdout)
    assert.equal(existsSync(parsed.shimPath), true)
    const ver = execFileSync(process.execPath, [parsed.target, '--version'], { encoding: 'utf8' }).trim()
    assert.equal(ver, '0.2.0')
    assert.ok(readFileSync(parsed.shimPath, 'utf8').includes('orca-gitee.mjs'))
  } finally {
    rmSync(binDir, { recursive: true, force: true })
  }
})

test('bridge binds caller cwd over Orca focused workspace and never replays mid-flight writes', async () => {
  const originalFetch = globalThis.fetch
  const stateDir = mkdtempSync(join(tmpdir(), 'orca-gitee-cwd-state-'))
  const repoA = mkdtempSync(join(tmpdir(), 'orca-gitee-repo-a-'))
  const repoB = mkdtempSync(join(tmpdir(), 'orca-gitee-repo-b-'))
  const prevState = process.env.ORCA_GITEE_STATE_DIR
  process.env.ORCA_GITEE_STATE_DIR = stateDir
  const initRepo = (dir: string, remote: string, branch: string) => {
    execFileSync('git', ['init', '--quiet', '-b', branch], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'dev@example.com'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Dev'], { cwd: dir })
    execFileSync('git', ['remote', 'add', 'origin', remote], { cwd: dir })
    execFileSync('git', ['commit', '--allow-empty', '-m', `commit in ${branch}`], { cwd: dir })
  }
  initRepo(repoA, 'git@gitee.com:team/repo-a.git', 'feat/a')
  initRepo(repoB, 'git@gitee.com:team/repo-b.git', 'feat/b')

  const seenUrls: string[] = []
  globalThis.fetch = async (url) => {
    seenUrls.push(String(url))
    return Response.json([])
  }

  const host = mockHost({
    secrets: { 'gitee.token': 'pat-live' },
    settings: { enableBridge: true },
    results: {
      'workspace.readContext': { workspaceId: 'ws-a', branch: 'feat/a', displayName: 'repo-a', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'ws-a', kind: 'worktree', name: 'repo-a', path: repoA, branch: 'feat/a', hostId: 'local' }], truncated: false }
    }
  })
  const worker = await mountWorker(main, { host })
  try {
    // Let initial workspace.changed statusBar refresh settle, then clear recorded URLs
    await worker.emit('workspace.changed', { context: { workspaceId: 'ws-a', branch: 'feat/a', displayName: 'repo-a', terminals: [] } })
    seenUrls.length = 0
    // Caller in repoB must query team/repo-b, NOT Orca focused team/repo-a
    const clientB = createConnectorClient({ cwd: repoB, stateDir })
    const res = await clientB.call('pulls.list', { state: 'open' }) as { repository: string }
    assert.equal(res.repository, 'team/repo-b')
    assert.deepEqual(seenUrls, ['https://gitee.com/api/v5/repos/team/repo-b/pulls?state=open&page=1&per_page=20'])

    // Aborted AbortSignal in MCP / client.call must abort before issuing any write
    const ctrl = new AbortController()
    ctrl.abort('cancelled')
    await assert.rejects(
      clientB.call('issues.create', { repository: 'team/repo-b', title: 'must not run' }, { signal: ctrl.signal }),
      /已取消/
    )
    assert.equal(seenUrls.length, 1, 'aborted write must never reach Gitee API')
  } finally {
    globalThis.fetch = originalFetch
    if (prevState === undefined) delete process.env.ORCA_GITEE_STATE_DIR
    else process.env.ORCA_GITEE_STATE_DIR = prevState
    await worker.deactivate()
    rmSync(stateDir, { recursive: true, force: true })
    rmSync(repoA, { recursive: true, force: true })
    rmSync(repoB, { recursive: true, force: true })
  }
})

test('pr checkout requires exact Gitee remote, verifies FETCH_HEAD, and refuses silent branch overwrite', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orca-gitee-checkout-'))
  const expectedSha = 'a'.repeat(40)
  const wrongSha = 'b'.repeat(40)
  const existingOtherSha = 'c'.repeat(40)
  const gitOps: string[][] = []
  const pullRes = {
    repository: 'team/app',
    pull: { prNumber: 7, number: '7', headRef: 'feat/pr', headRepo: 'team/app', headSha: expectedSha }
  }
  const fakeClient = { call: async () => pullRes }
  const runCheckout = async (fetchedSha: string, existingBranchSha: string | null, extraArgs: string[] = []) => {
    let stdout = ''
    let stderr = ''
    gitOps.length = 0
    const code = await runCli(['pr', 'checkout', '7', '--cwd', dir, '--json', ...extraArgs], {
      client: fakeClient,
      runGit: async (_cwd: string, args: string[]) => {
        gitOps.push(args)
        if (args[0] === 'rev-parse' && args[1] === 'FETCH_HEAD') return `${fetchedSha}\n`
        if (args[0] === 'rev-parse' && args[1] === '--verify') {
          if (existingBranchSha) return `${existingBranchSha}\n`
          throw new Error('not found')
        }
        return ''
      },
      stdout: { write: (s: string) => { stdout += s } },
      stderr: { write: (s: string) => { stderr += s } }
    })
    return { code, stdout, stderr }
  }
  try {
    execFileSync('git', ['init', '--quiet'], { cwd: dir })
    execFileSync('git', ['remote', 'add', 'origin', 'git@gitee.com:other/unrelated.git'], { cwd: dir })
    const wrongRemote = await runCheckout(expectedSha, null)
    assert.equal(wrongRemote.code, 1, 'checkout must reject unrelated remote')
    assert.equal(gitOps.length, 0, 'must not run git fetch on unrelated remote')

    execFileSync('git', ['remote', 'add', 'upstream', 'https://gitee.com/team/app.git'], { cwd: dir })
    const badSha = await runCheckout(wrongSha, null)
    assert.equal(badSha.code, 1, 'checkout must reject mismatched FETCH_HEAD SHA')
    assert.equal(gitOps.some(a => a[0] === 'checkout'), false, 'must not checkout mismatched SHA')

    const existingConflict = await runCheckout(expectedSha, existingOtherSha)
    assert.equal(existingConflict.code, 1, 'checkout must refuse to overwrite existing branch without --force')
    assert.equal(gitOps.some(a => a[0] === 'checkout'), false, 'must not overwrite existing branch')

    const forced = await runCheckout(expectedSha, existingOtherSha, ['--force'])
    assert.equal(forced.code, 0, 'checkout --force may reset existing branch')
    assert.deepEqual(gitOps[gitOps.length - 1], ['checkout', '-B', 'feat/pr', expectedSha])

    const ok = await runCheckout(expectedSha, null)
    assert.equal(ok.code, 0, 'checkout must succeed cleanly on new branch')
    assert.equal(JSON.parse(ok.stdout).remote, 'upstream')
    assert.deepEqual(gitOps[gitOps.length - 1], ['checkout', '-b', 'feat/pr', expectedSha])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('MCP direct-mode release write cancelled during default_branch GET never sends POST', async () => {
  const originalFetch = globalThis.fetch
  const postCalls: string[] = []
  let getStarted!: () => void
  const getReady = new Promise<void>(r => { getStarted = r })
  globalThis.fetch = async (url, options) => {
    const m = options?.method || 'GET'
    if (m === 'POST') postCalls.push(String(url))
    getStarted()
    return new Promise((_resolve, reject) => {
      options?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    })
  }
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  let out = ''
  stdout.on('data', chunk => { out += chunk.toString('utf8') })
  try {
    const directClient = createConnectorClient({ direct: true, token: 'pat-direct' })
    const server = startMcpStdioServer({ stdin, stdout, client: directClient })
    stdin.write(JSON.stringify({
      jsonrpc: '2.0', id: 501, method: 'tools/call',
      params: { name: 'gitee_create_release', arguments: { repository: 'team/app', tagName: 'v9.0.0' } }
    }) + '\n')
    await getReady
    stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 501 } }) + '\n')
    stdin.end()
    await server.waitIdle()
    assert.equal(postCalls.length, 0, 'cancelled direct release must never send POST /releases')
    assert.equal(out.trim(), '', 'cancelled request must not emit a response')
  } finally {
    globalThis.fetch = originalFetch
  }
})
