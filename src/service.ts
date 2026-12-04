import * as gitee from './core/index.mjs'
import type { OrcaWorkerApi } from 'orca/worker'
import type { BridgeStatus, ConnectorSettings, ContextResult } from './protocol'
import { workspaceGitContext } from './workspace'

export const MCP_TOOL_COUNT = 39

export const DEFAULT_SETTINGS: ConnectorSettings = {
  defaultMergeMethod: 'merge',
  pruneSourceBranch: false,
  closeRelatedIssue: false,
  defaultAgent: '',
  enableBridge: true,
  injectCliPath: true,
  perPage: 20
}

export type ServiceDeps = {
  orca: OrcaWorkerApi
  getToken: () => Promise<string | null>
  getSettings: () => Promise<ConnectorSettings>
  getBridgeStatus: () => BridgeStatus
  onMutation: (info: { repository: string; kind: 'issues' | 'pulls' | 'repo' | 'auth'; number?: string; action: string }) => void
}

function safeBranchSlug(value: string): string {
  const slug = value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32)
  return slug || 'task'
}

async function resolveProjectForRepo(orca: OrcaWorkerApi, repository: string): Promise<{ projectId: string; hostId?: string } | null> {
  const ws = await workspaceGitContext(orca.host).catch(() => null)
  if (ws?.projectId && ws.repository?.toLowerCase() === repository.toLowerCase()) {
    return { projectId: ws.projectId }
  }
  const { projects } = await orca.host.call('project.list').catch(() => ({ projects: [] }))
  const target = repository.toLowerCase()
  const match = projects.find(p =>
    p.kind === 'git' && (p.hostId === null || p.hostId === 'local') &&
    (p.id.toLowerCase().includes(`gitee.com/${target}`) || p.name.toLowerCase() === target.split('/')[1])
  )
  return match ? { projectId: match.id, hostId: match.hostId ?? undefined } : null
}

async function resolveRepoArg(input: Record<string, unknown> | undefined, deps: ServiceDeps): Promise<string> {
  if (typeof input?.repository === 'string' && input.repository.trim()) return input.repository.trim()
  const ws = await workspaceGitContext(deps.orca.host)
  if (ws.repository) return ws.repository
  throw new Error('未检测到当前工作区的 Gitee 仓库，请传入 repository（owner/repo）。')
}

export async function buildContext(deps: ServiceDeps, includeRemote = false): Promise<ContextResult> {
  const [ws, token, settings] = await Promise.all([
    workspaceGitContext(deps.orca.host),
    deps.getToken(),
    deps.getSettings()
  ])
  const hasToken = Boolean(token)
  const base: ContextResult = {
    repository: ws.repository,
    hasToken,
    currentBranch: ws.currentBranch,
    defaultBranch: ws.defaultBranch,
    headSubject: ws.headSubject,
    workspaceId: ws.workspaceId,
    projectId: ws.projectId,
    bridge: deps.getBridgeStatus(),
    settings
  }
  if (!includeRemote) return base
  const [user, repoDetail] = await Promise.all([
    token ? gitee.getCurrentUser(token).catch(() => null) : Promise.resolve(null),
    ws.repository ? gitee.getRepository(ws.repository, token).catch(() => null) : Promise.resolve(null)
  ])
  base.user = user
  if (repoDetail?.defaultBranch) base.defaultBranch = repoDetail.defaultBranch
  if (ws.repository && ws.currentBranch && ws.currentBranch !== base.defaultBranch) {
    const pulls = await gitee.listPulls({ repository: ws.repository, state: 'open', head: ws.currentBranch, page: 1, perPage: 5 }, token).catch(() => null)
    base.currentBranchPr = pulls?.items[0] ?? null
  } else {
    base.currentBranchPr = null
  }
  return base
}

export async function dispatchConnectorAction(
  action: string,
  rawInput: Record<string, unknown> | undefined,
  deps: ServiceDeps
): Promise<unknown> {
  const input = rawInput && typeof rawInput === 'object' ? rawInput : {}
  const token = await deps.getToken()

  switch (action) {
    case 'context':
      return buildContext(deps, Boolean(input.includeRemote))
    case 'auth.status':
      return { hasToken: Boolean(token), user: token ? await gitee.getCurrentUser(token) : null }
    case 'bridge.info':
      return deps.getBridgeStatus()
    case 'repo.get':
      return gitee.getRepository(await resolveRepoArg(input, deps), token)
    case 'repo.list':
      return gitee.listUserRepositories(input, token)
    case 'repo.info': {
      const repository = await resolveRepoArg(input, deps)
      const [repo, branches, releases] = await Promise.all([
        gitee.getRepository(repository, token),
        gitee.listBranches(repository, { page: 1, perPage: 50 }, token),
        gitee.listReleases({ repository, page: 1, perPage: 15 }, token).catch(() => ({ items: [] }))
      ])
      return { repo, branches: branches.items, releases: releases.items }
    }
    case 'branches.list':
      return gitee.listBranches(await resolveRepoArg(input, deps), input, token)
    case 'branches.create': {
      const repository = await resolveRepoArg(input, deps)
      const branch = await gitee.createBranch({
        repository,
        branchName: String(input.branchName ?? ''),
        refs: typeof input.refs === 'string' && input.refs ? input.refs : undefined
      }, token)
      deps.onMutation({ repository: branch.repository, kind: 'repo', action: 'branch.create' })
      return { branch }
    }
    case 'labels.list':
      return gitee.listLabels(await resolveRepoArg(input, deps), token)
    case 'milestones.list':
      return gitee.listMilestones(await resolveRepoArg(input, deps), input, token)
    case 'collaborators.list':
      return gitee.listCollaborators(await resolveRepoArg(input, deps), input, token)
    case 'commits.list':
      return gitee.listCommits({ ...input, repository: await resolveRepoArg(input, deps) } as Parameters<typeof gitee.listCommits>[0], token)
    case 'commits.compare':
      return gitee.compareRefs({
        repository: await resolveRepoArg(input, deps),
        base: String(input.base ?? ''),
        head: String(input.head ?? '')
      }, token)
    case 'contents.get':
      return gitee.getFileContent({
        repository: await resolveRepoArg(input, deps),
        path: typeof input.path === 'string' ? input.path : '',
        ref: typeof input.ref === 'string' ? input.ref : undefined
      }, token)
    case 'checks.list':
      return gitee.listCheckRuns({
        ...input,
        repository: await resolveRepoArg(input, deps),
        ref: String(input.ref ?? '')
      } as Parameters<typeof gitee.listCheckRuns>[0], token)
    case 'releases.list':
      return gitee.listReleases({ ...input, repository: await resolveRepoArg(input, deps) } as Parameters<typeof gitee.listReleases>[0], token)
    case 'releases.create': {
      const repository = await resolveRepoArg(input, deps)
      const res = await gitee.createRelease({ ...input, repository } as Parameters<typeof gitee.createRelease>[0], token)
      deps.onMutation({ repository: res.repository, kind: 'repo', action: 'release.create' })
      return res
    }
    case 'search.issues':
      return gitee.searchIssues(input as Parameters<typeof gitee.searchIssues>[0], token)
    case 'search.repositories':
      return gitee.searchRepositories(input as Parameters<typeof gitee.searchRepositories>[0], token)
    default:
      return dispatchIssuesAndPulls(action, input, token, deps)
  }
}

async function dispatchIssuesAndPulls(
  action: string,
  input: Record<string, unknown>,
  token: string | null,
  deps: ServiceDeps
): Promise<unknown> {
  switch (action) {
    case 'issues.list':
      return gitee.listIssues({ ...input, repository: await resolveRepoArg(input, deps) } as Parameters<typeof gitee.listIssues>[0], token)
    case 'issues.get':
      return gitee.getIssue({ repository: await resolveRepoArg(input, deps), number: String(input.number ?? '') }, token)
    case 'issues.detail': {
      const repository = await resolveRepoArg(input, deps)
      const number = String(input.number ?? '')
      const [{ issue }, commentsRes, pullsRes] = await Promise.all([
        gitee.getIssue({ repository, number }, token),
        gitee.listIssueComments({ repository, number, page: 1, perPage: 50 }, token).catch(() => ({ items: [] })),
        gitee.listIssueLinkedPulls({ repository, number }, token).catch(() => ({ items: [] }))
      ])
      return { repository, issue, comments: commentsRes.items, linkedPulls: pullsRes.items }
    }
    case 'issues.create': {
      const repository = await resolveRepoArg(input, deps)
      const res = await gitee.createIssue({ ...input, repository } as Parameters<typeof gitee.createIssue>[0], token)
      deps.onMutation({ repository: res.repository, kind: 'issues', number: res.issue.number, action: 'issues.create' })
      return res
    }
    case 'issues.update': {
      const repository = await resolveRepoArg(input, deps)
      const res = await gitee.updateIssue({ ...input, repository } as Parameters<typeof gitee.updateIssue>[0], token)
      deps.onMutation({ repository: res.repository, kind: 'issues', number: res.issue.number, action: 'issues.update' })
      return res
    }
    case 'issues.comments.list':
      return gitee.listIssueComments({ ...input, repository: await resolveRepoArg(input, deps) } as Parameters<typeof gitee.listIssueComments>[0], token)
    case 'issues.comments.create': {
      const repository = await resolveRepoArg(input, deps)
      const res = await gitee.createIssueComment({ repository, number: String(input.number ?? ''), body: String(input.body ?? '') }, token)
      deps.onMutation({ repository: res.repository, kind: 'issues', number: res.number, action: 'issues.comments.create' })
      return res
    }
    case 'issues.comments.update': {
      const repository = await resolveRepoArg(input, deps)
      const res = await gitee.updateIssueComment({ repository, commentId: input.commentId as number, body: String(input.body ?? '') }, token)
      deps.onMutation({ repository: res.repository, kind: 'issues', action: 'issues.comments.update' })
      return res
    }
    case 'issues.comments.delete': {
      const repository = await resolveRepoArg(input, deps)
      const res = await gitee.deleteIssueComment({ repository, commentId: input.commentId as number }, token)
      deps.onMutation({ repository: res.repository, kind: 'issues', action: 'issues.comments.delete' })
      return res
    }
    case 'issues.pulls.list':
      return gitee.listIssueLinkedPulls({ repository: await resolveRepoArg(input, deps), number: String(input.number ?? '') }, token)
    case 'issues.labels.set': {
      const repository = await resolveRepoArg(input, deps)
      const res = await gitee.setIssueLabels({ ...input, repository } as Parameters<typeof gitee.setIssueLabels>[0], token)
      deps.onMutation({ repository: res.repository, kind: 'issues', number: res.number, action: 'issues.labels.set' })
      return res
    }
    default:
      return dispatchPullsAndWorkspace(action, input, token, deps)
  }
}

async function dispatchPullsAndWorkspace(
  action: string,
  input: Record<string, unknown>,
  token: string | null,
  deps: ServiceDeps
): Promise<unknown> {
  switch (action) {
    case 'pulls.list':
      return gitee.listPulls({ ...input, repository: await resolveRepoArg(input, deps) } as Parameters<typeof gitee.listPulls>[0], token)
    case 'pulls.get':
      return gitee.getPull({ repository: await resolveRepoArg(input, deps), number: input.number as number | string }, token)
    case 'pulls.detail': {
      const repository = await resolveRepoArg(input, deps)
      const number = input.number as number | string
      const { pull } = await gitee.getPull({ repository, number }, token)
      const [filesRes, commitsRes, commentsRes, issuesRes, checksRes] = await Promise.all([
        gitee.listPullFiles({ repository, number }, token).catch(() => ({ items: [] })),
        gitee.listPullCommits({ repository, number }, token).catch(() => ({ items: [] })),
        gitee.listPullComments({ repository, number, page: 1, perPage: 50 }, token).catch(() => ({ items: [] })),
        gitee.listPullIssues({ repository, number }, token).catch(() => ({ items: [] })),
        pull.headSha
          ? gitee.listCheckRuns({ repository, ref: pull.headSha, pullRequestId: pull.prNumber }, token).catch(() => ({ items: [] }))
          : Promise.resolve({ items: [] })
      ])
      return {
        repository,
        pull,
        files: filesRes.items,
        commits: commitsRes.items,
        comments: commentsRes.items,
        linkedIssues: issuesRes.items,
        checks: checksRes.items
      }
    }
    case 'pulls.create': {
      const repository = await resolveRepoArg(input, deps)
      const settings = await deps.getSettings()
      let head = typeof input.head === 'string' ? input.head.trim() : ''
      let base = typeof input.base === 'string' ? input.base.trim() : ''
      let title = typeof input.title === 'string' ? input.title.trim() : ''
      if (!head || !title) {
        const ws = await workspaceGitContext(deps.orca.host).catch(() => null)
        if (!head && ws?.currentBranch) head = ws.currentBranch
        if (!title && ws?.headSubject) title = ws.headSubject
      }
      if (!base) {
        const repoInfo = await gitee.getRepository(repository, token).catch(() => null)
        base = repoInfo?.defaultBranch || 'master'
      }
      const res = await gitee.createPull({
        ...input,
        repository,
        title,
        head,
        base,
        pruneSourceBranch: typeof input.pruneSourceBranch === 'boolean' ? input.pruneSourceBranch : settings.pruneSourceBranch,
        closeRelatedIssue: typeof input.closeRelatedIssue === 'boolean' ? input.closeRelatedIssue : settings.closeRelatedIssue
      } as Parameters<typeof gitee.createPull>[0], token)
      deps.onMutation({ repository: res.repository, kind: 'pulls', number: res.pull.number, action: 'pulls.create' })
      return res
    }
    case 'pulls.update': {
      const repository = await resolveRepoArg(input, deps)
      const res = await gitee.updatePull({ ...input, repository } as Parameters<typeof gitee.updatePull>[0], token)
      deps.onMutation({ repository: res.repository, kind: 'pulls', number: res.pull.number, action: 'pulls.update' })
      return res
    }
    case 'pulls.merge': {
      const repository = await resolveRepoArg(input, deps)
      const settings = await deps.getSettings()
      const res = await gitee.mergePull({
        ...input,
        repository,
        mergeMethod: (input.mergeMethod as 'merge' | 'squash' | 'rebase' | undefined) ?? settings.defaultMergeMethod,
        pruneSourceBranch: typeof input.pruneSourceBranch === 'boolean' ? input.pruneSourceBranch : settings.pruneSourceBranch,
        closeRelatedIssue: typeof input.closeRelatedIssue === 'boolean' ? input.closeRelatedIssue : settings.closeRelatedIssue
      } as Parameters<typeof gitee.mergePull>[0], token)
      deps.onMutation({ repository: res.repository, kind: 'pulls', number: String(res.number), action: 'pulls.merge' })
      return res
    }
    case 'pulls.review': {
      const repository = await resolveRepoArg(input, deps)
      const res = await gitee.reviewPull({ repository, number: input.number as number | string, force: Boolean(input.force) }, token)
      deps.onMutation({ repository: res.repository, kind: 'pulls', number: String(res.number), action: 'pulls.review' })
      return res
    }
    case 'pulls.test': {
      const repository = await resolveRepoArg(input, deps)
      const res = await gitee.testPull({ repository, number: input.number as number | string, force: Boolean(input.force) }, token)
      deps.onMutation({ repository: res.repository, kind: 'pulls', number: String(res.number), action: 'pulls.test' })
      return res
    }
    case 'pulls.reviewers': {
      const repository = await resolveRepoArg(input, deps)
      const res = await gitee.managePullReviewers({ ...input, repository } as Parameters<typeof gitee.managePullReviewers>[0], token)
      deps.onMutation({ repository: res.repository, kind: 'pulls', number: String(res.number), action: 'pulls.reviewers' })
      return res
    }
    case 'pulls.commits.list':
      return gitee.listPullCommits({ repository: await resolveRepoArg(input, deps), number: input.number as number | string }, token)
    case 'pulls.files.list':
      return gitee.listPullFiles({ repository: await resolveRepoArg(input, deps), number: input.number as number | string }, token)
    case 'pulls.issues.list':
      return gitee.listPullIssues({ repository: await resolveRepoArg(input, deps), number: input.number as number | string }, token)
    case 'pulls.comments.list':
      return gitee.listPullComments({ ...input, repository: await resolveRepoArg(input, deps) } as Parameters<typeof gitee.listPullComments>[0], token)
    case 'pulls.comments.create': {
      const repository = await resolveRepoArg(input, deps)
      const res = await gitee.createPullComment({ ...input, repository } as Parameters<typeof gitee.createPullComment>[0], token)
      deps.onMutation({ repository: res.repository, kind: 'pulls', number: String(res.number), action: 'pulls.comments.create' })
      return res
    }
    case 'pulls.comments.update': {
      const repository = await resolveRepoArg(input, deps)
      const res = await gitee.updatePullComment({ repository, commentId: input.commentId as number, body: String(input.body ?? '') }, token)
      deps.onMutation({ repository: res.repository, kind: 'pulls', action: 'pulls.comments.update' })
      return res
    }
    case 'pulls.comments.delete': {
      const repository = await resolveRepoArg(input, deps)
      const res = await gitee.deletePullComment({ repository, commentId: input.commentId as number }, token)
      deps.onMutation({ repository: res.repository, kind: 'pulls', action: 'pulls.comments.delete' })
      return res
    }
    case 'pulls.comments.resolve': {
      const repository = await resolveRepoArg(input, deps)
      const res = await gitee.resolvePullComment({ repository, commentId: input.commentId as number, resolved: input.resolved !== false }, token)
      deps.onMutation({ repository: res.repository, kind: 'pulls', action: 'pulls.comments.resolve' })
      return res
    }
    case 'pulls.labels.set': {
      const repository = await resolveRepoArg(input, deps)
      const res = await gitee.setPullLabels({ ...input, repository } as Parameters<typeof gitee.setPullLabels>[0], token)
      deps.onMutation({ repository: res.repository, kind: 'pulls', number: String(res.number), action: 'pulls.labels.set' })
      return res
    }
    case 'workspace.createFromIssue': {
      const repository = await resolveRepoArg(input, deps)
      const number = String(input.number ?? '')
      const { issue } = await gitee.getIssue({ repository, number }, token)
      const project = await resolveProjectForRepo(deps.orca, repository)
      if (!project) throw new Error(`未在 Orca 中找到对应仓库 ${repository} 的本地 Git 项目。`)
      const settings = await deps.getSettings()
      const agent = typeof input.agent === 'string' && input.agent.trim() ? input.agent.trim() : settings.defaultAgent
      const branchName = `gitee-issue-${issue.number.toLowerCase()}-${safeBranchSlug(issue.title)}`
      const prompt = input.launchAgent && agent
        ? `请处理 Gitee Issue #${issue.number}：${issue.title}\n链接：${issue.url}\n\n${issue.body || '（无详细描述）'}`
        : undefined
      const createParams: Parameters<OrcaWorkerApi['host']['call']>[1] & Record<string, unknown> = {
        projectId: project.projectId,
        name: branchName,
        open: true
      }
      if (project.hostId) createParams.hostId = project.hostId
      if (input.launchAgent && agent) {
        createParams.agent = agent
        createParams.prompt = prompt
      }
      const created = await deps.orca.host.call('workspace.create', createParams as { projectId: string; hostId?: string; name?: string; agent?: string; prompt?: string; open?: boolean })
      return { ...created, branchName }
    }
    case 'workspace.reviewPull': {
      const repository = await resolveRepoArg(input, deps)
      const number = input.number as number | string
      const { pull } = await gitee.getPull({ repository, number }, token)
      const project = await resolveProjectForRepo(deps.orca, repository)
      if (!project) throw new Error(`未在 Orca 中找到对应仓库 ${repository} 的本地 Git 项目。`)
      const settings = await deps.getSettings()
      const agent = typeof input.agent === 'string' && input.agent.trim() ? input.agent.trim() : settings.defaultAgent
      const branchName = `gitee-pr-${pull.prNumber}-review`
      const prompt = input.launchAgent && agent
        ? `请评审 Gitee Pull Request #${pull.prNumber}：${pull.title}\n分支：${pull.headRef} -> ${pull.baseRef}\n链接：${pull.url}\n\n${pull.body || '（无详细描述）'}`
        : undefined
      const createParams: Record<string, unknown> = {
        projectId: project.projectId,
        name: branchName,
        open: true
      }
      if (project.hostId) createParams.hostId = project.hostId
      if (pull.headRef) createParams.baseBranch = pull.headRef
      if (input.launchAgent && agent) {
        createParams.agent = agent
        createParams.prompt = prompt
      }
      const created = await deps.orca.host.call('workspace.create', createParams as { projectId: string; hostId?: string; name?: string; baseBranch?: string; agent?: string; prompt?: string; open?: boolean })
      return { ...created, branchName }
    }
    default:
      throw new Error(`未知的 Gitee 连接器操作：${action}`)
  }
}
