import { existsSync, readFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import * as gitee from './index.mjs'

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
    if (!parsed || typeof parsed.socketPath !== 'string' || typeof parsed.token !== 'string') return null
    return parsed
  } catch {
    return null
  }
}

export function callBridgeRpc(meta, action, input, timeoutMs = 30000) {
  return new Promise((resolveRpc, rejectRpc) => {
    const payload = JSON.stringify({ action, input: input ?? {} })
    const req = httpRequest({
      socketPath: meta.socketPath,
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
      res.on('end', () => {
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          if (parsed && parsed.ok) resolveRpc(parsed.result)
          else rejectRpc(new Error(parsed?.error || `桥接请求失败（HTTP ${res.statusCode}）。`))
        } catch {
          rejectRpc(new Error('无法解析 Orca Gitee 桥接响应。'))
        }
      })
    })
    req.on('timeout', () => {
      req.destroy()
      const err = new Error('连接 Orca Gitee 桥接超时。')
      err.bridgeUnavailable = true
      rejectRpc(err)
    })
    req.on('error', err => {
      const wrapped = new Error('无法连接 Orca Gitee 本地桥接服务。')
      wrapped.bridgeUnavailable = true
      wrapped.cause = err
      rejectRpc(wrapped)
    })
    req.end(payload)
  })
}

async function resolveDirectRepo(input, cwd) {
  if (typeof input?.repository === 'string' && input.repository.trim()) return input.repository.trim()
  const git = await gitee.detectLocalGitContext(cwd)
  if (git.repository) return git.repository
  throw new Error('未检测到当前目录的 Gitee 仓库，请通过 --repo 或 repository 参数指定 owner/repo。')
}

async function runDirectAction(action, rawInput, options) {
  const input = rawInput && typeof rawInput === 'object' ? rawInput : {}
  const cwd = options.cwd || process.cwd()
  const token = options.token !== undefined ? options.token : (process.env.GITEE_TOKEN || null)
  const repo = () => resolveDirectRepo(input, cwd)

  switch (action) {
    case 'context': {
      const git = await gitee.detectLocalGitContext(cwd).catch(() => ({
        repository: null, currentBranch: null, defaultBranch: null, headSubject: null, headBody: null, remotes: []
      }))
      const out = {
        repository: git.repository,
        hasToken: Boolean(token),
        currentBranch: git.currentBranch,
        defaultBranch: git.defaultBranch,
        headSubject: git.headSubject,
        mode: 'direct'
      }
      if (input.includeRemote) {
        out.user = token ? await gitee.getCurrentUser(token).catch(() => null) : null
        if (git.repository) {
          const rd = await gitee.getRepository(git.repository, token).catch(() => null)
          if (rd?.defaultBranch) out.defaultBranch = rd.defaultBranch
          if (git.currentBranch && git.currentBranch !== out.defaultBranch) {
            const prs = await gitee.listPulls({ repository: git.repository, state: 'open', head: git.currentBranch, page: 1, perPage: 3 }, token).catch(() => null)
            out.currentBranchPr = prs?.items[0] ?? null
          }
        }
      }
      return out
    }
    case 'auth.status':
      return { hasToken: Boolean(token), user: token ? await gitee.getCurrentUser(token) : null, mode: 'direct' }
    case 'repo.get': return gitee.getRepository(await repo(), token)
    case 'repo.list': return gitee.listUserRepositories(input, token)
    case 'branches.list': return gitee.listBranches(await repo(), input, token)
    case 'branches.create': return { branch: await gitee.createBranch({ ...input, repository: await repo() }, token) }
    case 'labels.list': return gitee.listLabels(await repo(), token)
    case 'milestones.list': return gitee.listMilestones(await repo(), input, token)
    case 'collaborators.list': return gitee.listCollaborators(await repo(), input, token)
    case 'commits.list': return gitee.listCommits({ ...input, repository: await repo() }, token)
    case 'commits.compare': return gitee.compareRefs({ ...input, repository: await repo() }, token)
    case 'contents.get': return gitee.getFileContent({ ...input, repository: await repo() }, token)
    case 'checks.list': return gitee.listCheckRuns({ ...input, repository: await repo() }, token)
    case 'releases.list': return gitee.listReleases({ ...input, repository: await repo() }, token)
    case 'releases.create': return gitee.createRelease({ ...input, repository: await repo() }, token)
    case 'search.issues': return gitee.searchIssues(input, token)
    case 'search.repositories': return gitee.searchRepositories(input, token)
    case 'issues.list': return gitee.listIssues({ ...input, repository: await repo() }, token)
    case 'issues.get': return gitee.getIssue({ repository: await repo(), number: String(input.number ?? '') }, token)
    case 'issues.detail': {
      const repository = await repo()
      const number = String(input.number ?? '')
      const [{ issue }, comments, linkedPulls] = await Promise.all([
        gitee.getIssue({ repository, number }, token),
        gitee.listIssueComments({ repository, number, page: 1, perPage: 50 }, token).catch(() => ({ items: [] })),
        gitee.listIssueLinkedPulls({ repository, number }, token).catch(() => ({ items: [] }))
      ])
      return { repository, issue, comments: comments.items, linkedPulls: linkedPulls.items }
    }
    case 'issues.create': return gitee.createIssue({ ...input, repository: await repo() }, token)
    case 'issues.update': return gitee.updateIssue({ ...input, repository: await repo() }, token)
    case 'issues.comments.list': return gitee.listIssueComments({ ...input, repository: await repo() }, token)
    case 'issues.comments.create': return gitee.createIssueComment({ ...input, repository: await repo() }, token)
    case 'issues.comments.update': return gitee.updateIssueComment({ ...input, repository: await repo() }, token)
    case 'issues.comments.delete': return gitee.deleteIssueComment({ ...input, repository: await repo() }, token)
    case 'issues.pulls.list': return gitee.listIssueLinkedPulls({ repository: await repo(), number: String(input.number ?? '') }, token)
    case 'issues.labels.set': return gitee.setIssueLabels({ ...input, repository: await repo() }, token)
    case 'pulls.list': return gitee.listPulls({ ...input, repository: await repo() }, token)
    case 'pulls.get': return gitee.getPull({ repository: await repo(), number: input.number }, token)
    case 'pulls.detail': {
      const repository = await repo()
      const { pull } = await gitee.getPull({ repository, number: input.number }, token)
      const [files, commits, comments, issues, checks] = await Promise.all([
        gitee.listPullFiles({ repository, number: input.number }, token).catch(() => ({ items: [] })),
        gitee.listPullCommits({ repository, number: input.number }, token).catch(() => ({ items: [] })),
        gitee.listPullComments({ repository, number: input.number, page: 1, perPage: 50 }, token).catch(() => ({ items: [] })),
        gitee.listPullIssues({ repository, number: input.number }, token).catch(() => ({ items: [] })),
        pull.headSha
          ? gitee.listCheckRuns({ repository, ref: pull.headSha, pullRequestId: pull.prNumber }, token).catch(() => ({ items: [] }))
          : Promise.resolve({ items: [] })
      ])
      return {
        repository, pull,
        files: files.items, commits: commits.items, comments: comments.items,
        linkedIssues: issues.items, checks: checks.items
      }
    }
    case 'pulls.create': {
      const repository = await repo()
      let { head, base, title } = input
      if (!head || !title) {
        const git = await gitee.detectLocalGitContext(cwd).catch(() => null)
        if (!head && git?.currentBranch) head = git.currentBranch
        if (!title && git?.headSubject) title = git.headSubject
      }
      if (!base) {
        const rd = await gitee.getRepository(repository, token).catch(() => null)
        base = rd?.defaultBranch || 'master'
      }
      return gitee.createPull({ ...input, repository, head, base, title }, token)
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
    case 'pulls.labels.set': return gitee.setPullLabels({ ...input, repository: await repo() }, token)
    case 'workspace.createFromIssue':
    case 'workspace.reviewPull':
      throw new Error('此操作需要正在运行的 Orca Gitee 插件桥接服务，请先在 Orca 中启用 Gitee 连接器插件。')
    default:
      throw new Error(`未知操作：${action}`)
  }
}

export function createConnectorClient(options = {}) {
  const cwd = options.cwd || process.cwd()
  const stateDir = options.stateDir
  const forceDirect = options.direct === true || process.env.ORCA_GITEE_DIRECT === '1'
  return {
    async call(action, input = {}) {
      if (!forceDirect) {
        const meta = readBridgeMeta(stateDir)
        if (meta) {
          try {
            return await callBridgeRpc(meta, action, input)
          } catch (err) {
            if (!err?.bridgeUnavailable) throw err
          }
        }
      }
      return runDirectAction(action, input, { cwd, token: options.token })
    },
    bridgeMeta() {
      return readBridgeMeta(stateDir)
    }
  }
}
