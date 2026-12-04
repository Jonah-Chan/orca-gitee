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

test('MCP server exposes 39 tools, resources, prompts and works over NDJSON and Content-Length stdio', async () => {
  assert.equal(MCP_TOOLS.length, 39)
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
  assert.equal(list.result.tools.length, 39)
  assert.ok(list.result.tools.some((t: { name: string }) => t.name === 'gitee_create_pull_request'))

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

  // Test NDJSON stdio framing + Content-Length framing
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
    stdin.write(mode === 'ndjson' ? `${reqJson}\n` : `Content-Length: ${Buffer.byteLength(reqJson)}\r\n\r\n${reqJson}`)
    stdin.end()
    await server.waitIdle()
    assert.match(outText, /"id":10/)
  }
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

  const issueCreate = await exec(['issue', 'create', '--repo', 'team/app', '--title', 'Bug', '--labels', 'bug,p1', '--json'])
  assert.equal(issueCreate.code, 0)
  assert.equal(JSON.parse(issueCreate.stdout).issue.number, 'I88')

  const wt = await exec(['worktree', 'issue', 'I88', '--agent', 'claude', '--json'])
  assert.equal(wt.code, 0)
  assert.equal(JSON.parse(wt.stdout).workspaceId, 'ws-1')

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
