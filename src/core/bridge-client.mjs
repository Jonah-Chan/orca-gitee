import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import * as gitee from './index.mjs'

const run = promisify(execFile)

export function getStateDir(overrideDir) {
  if (overrideDir) return resolve(overrideDir)
  if (process.env.ORCA_GITEE_STATE_DIR) return resolve(process.env.ORCA_GITEE_STATE_DIR)
  if (process.env.GITEE_CONNECTOR_STATE_DIR) return resolve(process.env.GITEE_CONNECTOR_STATE_DIR)
  return join(homedir(), '.orca', 'gitee')
}

export function readBridgeMeta(stateDir) {
  const metaPath = join(getStateDir(stateDir), 'bridge.json')
  if (!existsSync(metaPath)) return null
  try {
    const parsed = JSON.parse(readFileSync(metaPath, 'utf8'))
    if (!parsed || typeof parsed.instanceId !== 'string' || typeof parsed.socketPath !== 'string' ||
        typeof parsed.token !== 'string' || !/^[a-f\d]{64}$/.test(parsed.token)) return null
    return parsed
  } catch {
    return null
  }
}

function abortError() {
  return Object.assign(new Error('请求已取消。'), { cancelled: true, bridgeUnavailable: false })
}

export function callBridgeRpc(meta, action, input, timeoutMs = 30000, signal) {
  if (signal?.aborted) return Promise.reject(abortError())
  return new Promise((resolveRpc, rejectRpc) => {
    const payload = JSON.stringify({ action, input: input ?? {} })
    let connected = false
    let settled = false
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      if (signal) signal.removeEventListener('abort', onAbort)
      fn(value)
    }
    const transportError = (cause) => {
      const unavailable = !connected && (cause?.code === 'ENOENT' || cause?.code === 'ECONNREFUSED')
      const message = unavailable ? '无法连接 Orca Gitee 本地桥接服务。'
        : isWriteAction(action, input) ? 'Orca Gitee 桥接请求中断，写操作结果未知。请先查证结果再重试。'
          : 'Orca Gitee 桥接请求超时或连接中断。'
      finish(rejectRpc, Object.assign(new Error(message, { cause }), { bridgeUnavailable: unavailable, connected }))
    }
    const req = httpRequest({
      socketPath: meta.socketPath,
      agent: false,
      path: '/rpc',
      method: 'POST',
      headers: {
        Authorization: `Bearer ${meta.token}`,
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(payload)
      },
      timeout: timeoutMs
    }, res => {
      const chunks = []
      res.on('data', c => chunks.push(c))
      res.on('aborted', () => transportError())
      res.on('error', transportError)
      res.on('end', () => {
        let parsed
        try {
          parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        } catch {
          transportError()
          return
        }
        if (res.statusCode === 200 && parsed?.ok === true) finish(resolveRpc, parsed.result)
        else if (parsed?.ok === false && typeof parsed.error === 'string') finish(rejectRpc, new Error(parsed.error))
        else transportError()
      })
    })
    const onAbort = () => {
      if (!connected || !isWriteAction(action, input)) {
        req.destroy()
        finish(rejectRpc, abortError())
      }
    }
    if (signal) signal.addEventListener('abort', onAbort, { once: true })
    req.on('socket', socket => {
      if (socket.connecting) socket.once('connect', () => { connected = true })
      else connected = !socket.pending
    })
    req.on('timeout', () => {
      transportError()
      req.destroy()
    })
    req.on('error', transportError)
    if (signal?.aborted) {
      onAbort()
      return
    }
    req.end(payload)
  })
}

export function isWriteAction(action, input) {
  if (action === 'api.request') return String(input?.method || 'GET').toUpperCase() !== 'GET'
  return action.startsWith('workspace.') || /\.(?:create|update|delete|merge|review|test|reviewers|resolve|labels\.set)$/.test(action)
}

export function readClientGitContext(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const { cwd, repository, currentBranch, defaultBranch, headSubject, headBody } = value
  return {
    cwd: typeof cwd === 'string' ? resolve(cwd) : null,
    repository: typeof repository === 'string' ? gitee.parseRepository(repository) : null,
    currentBranch: typeof currentBranch === 'string' ? currentBranch : null,
    defaultBranch: typeof defaultBranch === 'string' ? defaultBranch : null,
    headSubject: typeof headSubject === 'string' ? headSubject : null,
    headBody: typeof headBody === 'string' ? headBody : null
  }
}

export async function findCurrentBranchPull(repository, currentBranch, token) {
  const { items } = await gitee.listPulls({
    repository, state: 'open', head: currentBranch, page: 1, perPage: 20
  }, token)
  return items.find(pull => pull.headRef === currentBranch &&
    Boolean(pull.headRepo && pull.headRepo.toLowerCase() === repository.toLowerCase())) ?? null
}

export async function resolvePullCreateInput(input, repository, git, token, signal) {
  if (signal?.aborted) throw abortError()
  let head = typeof input.head === 'string' ? input.head.trim() : ''
  let base = typeof input.base === 'string' ? input.base.trim() : ''
  let title = typeof input.title === 'string' ? input.title.trim() : ''
  if (!head && git?.repository && git.currentBranch) {
    if (git.repository.toLowerCase() === repository.toLowerCase()) {
      head = git.currentBranch
    } else {
      const source = gitee.requireRepository(git.repository)
      const { data } = await gitee.apiRequest({ path: `/repos/${source.owner}/${source.repo}` }, token, { signal })
      if (signal?.aborted) throw abortError()
      if (gitee.parseRepository(data?.parent?.full_name)?.toLowerCase() === repository.toLowerCase()) {
        head = `${source.repository}:${git.currentBranch}`
      }
    }
  }
  if (!head) throw new Error('无法从当前仓库确定 PR 的源分支，请显式指定 head。')
  if (!title && git?.repository && git.headSubject) {
    const { headRepo, branch } = gitee.parsePrCreateHead(head)
    if ((headRepo || repository).toLowerCase() === git.repository.toLowerCase() && branch === git.currentBranch) {
      title = git.headSubject
    }
  }
  if (!base) {
    const target = await gitee.getRepository(repository, token, { signal })
    if (signal?.aborted) throw abortError()
    base = target.defaultBranch
    if (!base) throw new Error('无法确定目标仓库的默认分支，请显式指定 base。')
  }
  if (signal?.aborted) throw abortError()
  return { ...input, repository, title, head, base }
}

async function detailSection(sectionErrors, key, request) {
  try {
    return await request
  } catch (error) {
    sectionErrors[key] = error instanceof Error ? error.message : '无法读取该部分。'
    return null
  }
}

export async function loadIssueDetail(input, token) {
  const { repository, number } = input
  const sectionErrors = {}
  const [{ issue }, comments, linkedPulls] = await Promise.all([
    gitee.getIssue({ repository, number }, token),
    detailSection(sectionErrors, 'comments', gitee.listIssueComments({ repository, number, page: 1, perPage: 50 }, token)),
    detailSection(sectionErrors, 'linkedPulls', gitee.listIssueLinkedPulls({ repository, number }, token))
  ])
  return {
    repository, issue, comments: comments?.items ?? [], commentsHasNext: comments?.hasNext ?? false,
    linkedPulls: linkedPulls?.items ?? [], sectionErrors
  }
}

export async function loadPullDetail(input, token) {
  const { repository, number, maxPatchChars } = input
  if (maxPatchChars !== undefined && (!Number.isSafeInteger(maxPatchChars) || maxPatchChars < 0)) {
    throw new Error('maxPatchChars 必须是非负整数。')
  }
  const includeFiles = gitee.requireOptionalBoolean(input.includeFiles, '读取文件变更')
  const includeCommits = gitee.requireOptionalBoolean(input.includeCommits, '读取提交')
  const includeComments = gitee.requireOptionalBoolean(input.includeComments, '读取评论')
  const includeChecks = gitee.requireOptionalBoolean(input.includeChecks, '读取检查项')
  const { pull } = await gitee.getPull({ repository, number }, token)
  const sectionErrors = {}
  const [files, commits, comments, issues, checks] = await Promise.all([
    includeFiles === false ? null : detailSection(sectionErrors, 'files', gitee.listPullFiles({ repository, number }, token)),
    includeCommits === false ? null : detailSection(sectionErrors, 'commits', gitee.listPullCommits({ repository, number }, token)),
    includeComments === false ? null : detailSection(sectionErrors, 'comments', gitee.listPullComments({ repository, number, page: 1, perPage: 50 }, token)),
    detailSection(sectionErrors, 'linkedIssues', gitee.listPullIssues({ repository, number }, token)),
    includeChecks === false || !pull.headSha ? null : detailSection(sectionErrors, 'checks', gitee.listCheckRuns({
      repository, ref: pull.headSha, pullRequestId: pull.id ?? undefined
    }, token))
  ])
  const diffs = (files?.items ?? []).map(file => maxPatchChars !== undefined && file.patch.length > maxPatchChars
    ? { ...file, patch: file.patch.slice(0, maxPatchChars), truncated: true }
    : file)
  return {
    repository, pull, files: diffs, commits: commits?.items ?? [],
    comments: comments?.items ?? [], commentsHasNext: comments?.hasNext ?? false,
    linkedIssues: issues?.items ?? [], linkedIssuesHasNext: issues?.hasNext ?? false,
    checks: checks?.items ?? [], sectionErrors
  }
}

async function runDirectAction(action, input, options, signal) {
  if (signal?.aborted) throw abortError()
  const git = readClientGitContext(input._clientContext)
  const token = options.token !== undefined ? options.token : (process.env.GITEE_TOKEN || null)
  const repo = () => {
    if (input.repository !== undefined && input.repository !== null) {
      return gitee.requireRepository(input.repository).repository
    }
    if (git?.repository) return git.repository
    throw new Error('未检测到当前目录的 Gitee 仓库，请通过 --repo 或 repository 参数指定 owner/repo。')
  }

  switch (action) {
    case 'context': {
      const out = {
        repository: git?.repository ?? null,
        hasToken: Boolean(token),
        source: 'cwd',
        currentBranch: git?.currentBranch ?? null,
        defaultBranch: git?.defaultBranch ?? null,
        headSubject: git?.headSubject ?? null,
        headBody: git?.headBody ?? null,
        linkedItem: null,
        mode: 'direct'
      }
      if (input.includeRemote) {
        out.user = token ? await gitee.getCurrentUser(token).catch(() => null) : null
        if (git?.repository) {
          const rd = await gitee.getRepository(git.repository, token, { signal }).catch(() => null)
          out.defaultBranch = rd?.defaultBranch || null
          if (git.currentBranch && git.currentBranch !== out.defaultBranch) {
            out.currentBranchPr = await findCurrentBranchPull(git.repository, git.currentBranch, token).catch(() => null)
          }
        }
      }
      return out
    }
    case 'auth.status':
      return { hasToken: Boolean(token), user: token ? await gitee.getCurrentUser(token) : null, mode: 'direct' }
    case 'repo.get': return gitee.getRepository(await repo(), token, { signal })
    case 'repo.list': return gitee.listUserRepositories(input, token)
    case 'branches.list': return gitee.listBranches(await repo(), input, token)
    case 'branches.create': return { branch: await gitee.createBranch({ ...input, repository: await repo() }, token, { signal }) }
    case 'labels.list': return gitee.listLabels(await repo(), token)
    case 'milestones.list': return gitee.listMilestones(await repo(), input, token)
    case 'collaborators.list': return gitee.listCollaborators(await repo(), input, token)
    case 'commits.list': return gitee.listCommits({ ...input, repository: await repo() }, token)
    case 'commits.get': return gitee.getCommit({ repository: await repo(), sha: input.sha }, token)
    case 'api.request': return gitee.apiRequest(input, token, { signal })
    case 'commits.compare': return gitee.compareRefs({ ...input, repository: await repo() }, token)
    case 'contents.get': return gitee.getFileContent({ ...input, repository: await repo() }, token)
    case 'checks.list': return gitee.listCheckRuns({ ...input, repository: await repo() }, token)
    case 'releases.list': return gitee.listReleases({ ...input, repository: await repo() }, token)
    case 'releases.create': return gitee.createRelease({ ...input, repository: await repo() }, token, { signal })
    case 'search.issues': return gitee.searchIssues(input, token)
    case 'search.repositories': return gitee.searchRepositories(input, token)
    case 'issues.list': return gitee.listIssues({ ...input, repository: await repo() }, token)
    case 'issues.get': return gitee.getIssue({ repository: await repo(), number: String(input.number ?? '') }, token)
    case 'issues.detail': return loadIssueDetail({ repository: await repo(), number: String(input.number ?? '') }, token)
    case 'issues.create': return gitee.createIssue({ ...input, repository: await repo() }, token)
    case 'issues.update': return gitee.updateIssue({ ...input, repository: await repo() }, token)
    case 'issues.comments.list': return gitee.listIssueComments({ ...input, repository: await repo() }, token)
    case 'issues.comments.create': return gitee.createIssueComment({ ...input, repository: await repo() }, token)
    case 'issues.comments.update': return gitee.updateIssueComment({ ...input, repository: await repo() }, token)
    case 'issues.comments.delete': return gitee.deleteIssueComment({ ...input, repository: await repo() }, token)
    case 'issues.pulls.list': return gitee.listIssueLinkedPulls({ repository: await repo(), number: String(input.number ?? '') }, token)
    case 'issues.labels.set': return gitee.setIssueLabels({ ...input, repository: await repo() }, token, { signal })
    case 'pulls.list': return gitee.listPulls({ ...input, repository: await repo() }, token)
    case 'pulls.get': return gitee.getPull({ repository: await repo(), number: input.number }, token)
    case 'pulls.detail': return loadPullDetail({ ...input, repository: await repo() }, token)
    case 'pulls.create': {
      const resolved = await resolvePullCreateInput(input, await repo(), git, token, signal)
      if (signal?.aborted) throw abortError()
      return gitee.createPull(resolved, token)
    }
    case 'pulls.update': return gitee.updatePull({ ...input, repository: await repo() }, token)
    case 'pulls.merge': return gitee.mergePull({ ...input, repository: await repo() }, token)
    case 'pulls.review': return gitee.reviewPull({ ...input, repository: await repo() }, token)
    case 'pulls.test': return gitee.testPull({ ...input, repository: await repo() }, token)
    case 'pulls.reviewers': return gitee.managePullReviewers({ ...input, repository: await repo() }, token)
    case 'pulls.commits.list': return gitee.listPullCommits({ repository: await repo(), number: input.number }, token)
    case 'pulls.files.list': return gitee.listPullFiles({ repository: await repo(), number: input.number }, token)
    case 'pulls.issues.list': return gitee.listPullIssues({ repository: await repo(), number: input.number }, token)
    case 'pulls.comments.list': return gitee.listPullComments({ ...input, repository: await repo() }, token)
    case 'pulls.comments.create': return gitee.createPullComment({ ...input, repository: await repo() }, token)
    case 'pulls.comments.update': return gitee.updatePullComment({ ...input, repository: await repo() }, token)
    case 'pulls.comments.delete': return gitee.deletePullComment({ ...input, repository: await repo() }, token)
    case 'pulls.comments.resolve': return gitee.resolvePullComment({ ...input, repository: await repo() }, token)
    case 'pulls.labels.set': return gitee.setPullLabels({ ...input, repository: await repo() }, token, { signal })
    case 'workspace.createFromIssue':
    case 'workspace.reviewPull':
      throw new Error('此操作需要正在运行的 Orca Gitee 插件桥接服务，请先在 Orca 中启用 Gitee 连接器插件。')
    default:
      throw new Error(`未知操作：${action}`)
  }
}

export function createConnectorClient(options = {}) {
  const cwd = resolve(options.cwd || process.cwd())
  const stateDir = options.stateDir
  const forceDirect = options.direct === true || process.env.ORCA_GITEE_DIRECT === '1'
  return {
    async call(action, rawInput = {}, callOpts = {}) {
      const signal = callOpts?.signal
      if (signal?.aborted) throw abortError()
      const input = { ...rawInput }
      const meta = forceDirect ? null : readBridgeMeta(stateDir)
      if (!Object.hasOwn(input, '_clientContext') &&
          (meta || !input.repository || action === 'context' || action === 'pulls.create')) {
        const git = await gitee.detectLocalGitContext(cwd, { signal }).catch(() => null)
        if (signal?.aborted) throw abortError()
        if (!git && meta && action !== 'api.request' && isWriteAction(action, input) && !input.repository) {
          throw new Error('无法检查调用目录的 Git 仓库，请显式指定写入目标仓库。')
        }
        // An empty Git repository and a non-Git directory can both have no branch or remotes.
        const inGit = git && (git.repository || git.currentBranch || git.defaultBranch || git.headSubject ||
          (meta && await run('git', ['rev-parse', '--git-dir'], { cwd, timeout: 5000, signal }).then(() => true, () => false)))
        if (signal?.aborted) throw abortError()
        if (inGit) {
          const { repository, currentBranch, defaultBranch, headSubject, headBody } = git
          input._clientContext = { cwd, repository, currentBranch, defaultBranch, headSubject, headBody }
        }
      }
      if (signal?.aborted) throw abortError()
      if (meta) {
        try {
          return await callBridgeRpc(meta, action, input, 30000, signal)
        } catch (err) {
          if (!err?.bridgeUnavailable || signal?.aborted) throw err
        }
      }
      if (signal?.aborted) throw abortError()
      return runDirectAction(action, input, options, signal)
    },
    bridgeMeta() {
      return readBridgeMeta(stateDir)
    }
  }
}
