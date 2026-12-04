import { atom, plugin, read, set, shell } from 'orca'
import type { GiteeUser, IssueSummary, PrSummary } from '../core/index.mjs'
import type {
  BridgeStatus, ConnectorSettings, IssueDetailPayload,
  PullDetailPayload, RepoInfoPayload, State
} from '../protocol'

export type TabKey = 'pulls' | 'issues' | 'repo' | 'connect'

export const stateLabels: Record<State, string> = {
  open: '待处理',
  progressing: '处理中',
  merged: '已合并',
  closed: '已关闭',
  rejected: '已拒绝',
  all: '全部'
}

export const tab = atom<TabKey>('pulls')
export const repository = atom('')
export const requested = atom('')
export const manual = atom('')
export const currentBranch = atom('')
export const defaultBranch = atom('master')
export const headSubject = atom('')
export const hasToken = atom(false)
export const currentUser = atom<GiteeUser | null>(null)
export const currentBranchPr = atom<PrSummary | null>(null)
export const bridgeInfo = atom<BridgeStatus | null>(null)
export const connectorSettings = atom<ConnectorSettings | null>(null)

export const loading = atom(false)
export const busy = atom(false)
export const error = atom('')
export const notice = atom('')

// Issues state
export const issueState = atom<State>('open')
export const issueQuery = atom('')
export const issuePage = atom(1)
export const issues = atom<IssueSummary[]>([])
export const issuesHasNext = atom(false)
export const selectedIssue = atom<IssueDetailPayload | null>(null)
export const creatingIssue = atom(false)

// Pull Requests state
export const pullState = atom<State>('open')
export const pullPage = atom(1)
export const pulls = atom<PrSummary[]>([])
export const pullsHasNext = atom(false)
export const selectedPull = atom<PullDetailPayload | null>(null)
export const creatingPull = atom(false)

// Repo tab state
export const repoInfo = atom<RepoInfoPayload | null>(null)

// Form atoms (PR create)
export const prTitle = atom('')
export const prHead = atom('')
export const prBase = atom('')
export const prBody = atom('')
export const prIssue = atom('')
export const prLabels = atom('')
export const prAssignees = atom('')
export const prTesters = atom('')
export const prDraft = atom(false)
export const prPrune = atom(false)
export const prCloseIssue = atom(false)

// Form atoms (Issue create)
export const newIssueTitle = atom('')
export const newIssueBody = atom('')
export const newIssueLabels = atom('')
export const newIssueAssignee = atom('')
export const newIssueType = atom('')

// Detail interaction atoms
export const commentDraft = atom('')
export const editIssueState = atom('open')
export const mergeMethod = atom<'merge' | 'squash' | 'rebase'>('merge')
export const mergePrune = atom(false)
export const mergeCloseIssue = atom(false)

// Repo forms & Token
export const newBranchName = atom('')
export const newBranchRefs = atom('')
export const newReleaseTag = atom('')
export const newReleaseName = atom('')
export const newReleaseTarget = atom('')
export const newReleaseBody = atom('')
export const newReleasePre = atom(false)
export const tokenDraft = atom('')

let generation = 0
let contextGeneration = 0
let active = true

export function setPanelActive(value: boolean) {
  active = value
  if (!value) {
    ++generation
    ++contextGeneration
  }
}

export function isPanelActive() {
  return active
}

export function clearFeedback() {
  set(error, '')
  set(notice, '')
}

export function openExternal(url: string) {
  void shell.openExternal(url).then(result => {
    if (!result.opened && active) set(error, '无法打开链接，请重试。')
  }).catch(e => {
    if (active) set(error, e instanceof Error ? e.message : String(e))
  })
}

export async function withBusy<T>(fn: () => Promise<T>, successNotice?: string): Promise<T | null> {
  clearFeedback()
  set(busy, true)
  try {
    const res = await fn()
    if (active && successNotice) set(notice, successNotice)
    return res
  } catch (e) {
    if (active) set(error, e instanceof Error ? e.message : String(e))
    return null
  } finally {
    if (active) set(busy, false)
  }
}

export async function loadPulls() {
  const id = ++generation
  const repo = read(requested)
  set(error, '')
  if (!repo) { set(pulls, []); set(pullsHasNext, false); set(loading, false); return }
  set(loading, true)
  try {
    const res = await plugin.request('gitee.pulls.list', {
      repository: repo, state: read(pullState), page: read(pullPage),
      perPage: read(connectorSettings)?.perPage ?? 20
    })
    if (active && id === generation) {
      set(repository, res.repository)
      set(requested, res.repository)
      set(pulls, res.items)
      set(pullsHasNext, res.hasNext)
    }
  } catch (e) {
    if (active && id === generation) {
      set(repository, '')
      set(pulls, [])
      set(error, e instanceof Error ? e.message : String(e))
    }
  } finally {
    if (active && id === generation) set(loading, false)
  }
}

export function cleanInput<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v
  }
  return out as T
}

export async function loadIssues() {
  const id = ++generation
  const repo = read(requested)
  set(error, '')
  if (!repo) { set(issues, []); set(issuesHasNext, false); set(loading, false); return }
  set(loading, true)
  try {
    const q = read(issueQuery).trim()
    const res = await plugin.request('gitee.issues.list', cleanInput({
      repository: repo, state: read(issueState), page: read(issuePage),
      perPage: read(connectorSettings)?.perPage ?? 20, q: q || undefined
    }))
    if (active && id === generation) {
      set(repository, res.repository)
      set(requested, res.repository)
      set(issues, res.items)
      set(issuesHasNext, res.hasNext)
    }
  } catch (e) {
    if (active && id === generation) {
      set(repository, '')
      set(issues, [])
      set(error, e instanceof Error ? e.message : String(e))
    }
  } finally {
    if (active && id === generation) set(loading, false)
  }
}

export async function loadRepo() {
  const id = ++generation
  const repo = read(requested)
  set(error, '')
  if (!repo) { set(repoInfo, null); set(loading, false); return }
  set(loading, true)
  try {
    const info = await plugin.request('gitee.repo.info', { repository: repo })
    if (active && id === generation) {
      set(repository, info.repo.repository)
      set(requested, info.repo.repository)
      set(defaultBranch, info.repo.defaultBranch || 'master')
      set(repoInfo, info)
    }
  } catch (e) {
    if (active && id === generation) set(error, e instanceof Error ? e.message : String(e))
  } finally {
    if (active && id === generation) set(loading, false)
  }
}

export async function loadCurrentTab() {
  const t = read(tab)
  if (t === 'pulls') await loadPulls()
  else if (t === 'issues') await loadIssues()
  else if (t === 'repo') await loadRepo()
}

export async function openIssueDetail(number: string) {
  const repo = read(repository) || read(requested)
  if (!repo) return
  set(creatingIssue, false)
  set(commentDraft, '')
  const res = await withBusy(() => plugin.request('gitee.issues.detail', { repository: repo, number }))
  if (res && active) {
    set(selectedIssue, res)
    set(editIssueState, res.issue.state === 'rejected' ? 'closed' : res.issue.state)
  }
}

export async function openPullDetail(number: number | string) {
  const repo = read(repository) || read(requested)
  if (!repo) return
  set(creatingPull, false)
  set(commentDraft, '')
  const res = await withBusy(() => plugin.request('gitee.pulls.detail', { repository: repo, number }))
  if (res && active) {
    set(selectedPull, res)
    const s = read(connectorSettings)
    if (s) {
      set(mergeMethod, s.defaultMergeMethod)
      set(mergePrune, s.pruneSourceBranch)
      set(mergeCloseIssue, s.closeRelatedIssue)
    }
  }
}

export function openCreatePrForm() {
  set(tab, 'pulls')
  set(selectedPull, null)
  set(creatingPull, true)
  set(prHead, read(currentBranch) || '')
  set(prBase, read(defaultBranch) || 'master')
  set(prTitle, read(headSubject) || '')
  set(prBody, '')
  set(prIssue, '')
  set(prLabels, '')
  set(prAssignees, '')
  set(prTesters, '')
  set(prDraft, false)
  const s = read(connectorSettings)
  set(prPrune, Boolean(s?.pruneSourceBranch))
  set(prCloseIssue, Boolean(s?.closeRelatedIssue))
}

export async function detect() {
  const id = ++contextGeneration
  ++generation
  set(repository, '')
  set(requested, '')
  set(selectedIssue, null)
  set(selectedPull, null)
  set(repoInfo, null)
  set(loading, true)
  clearFeedback()
  try {
    const ctx = await plugin.request('gitee.workspace.context', { includeRemote: true })
    if (!active || id !== contextGeneration) return
    set(hasToken, ctx.hasToken)
    set(currentUser, ctx.user ?? null)
    set(currentBranch, ctx.currentBranch || '')
    set(defaultBranch, ctx.defaultBranch || 'master')
    set(headSubject, ctx.headSubject || '')
    set(currentBranchPr, ctx.currentBranchPr ?? null)
    set(bridgeInfo, ctx.bridge ?? null)
    set(connectorSettings, ctx.settings ?? null)
    set(requested, ctx.repository || '')
    set(manual, ctx.repository || '')
    set(issuePage, 1)
    set(pullPage, 1)
    await loadCurrentTab()
  } catch (e) {
    if (active && id === contextGeneration) {
      set(loading, false)
      set(error, e instanceof Error ? e.message : String(e))
    }
  }
}

export function applyManualRepo() {
  ++contextGeneration
  set(selectedIssue, null)
  set(selectedPull, null)
  set(creatingIssue, false)
  set(creatingPull, false)
  set(currentBranchPr, null)
  set(requested, read(manual).trim())
  set(issuePage, 1)
  set(pullPage, 1)
  void loadCurrentTab()
}

export async function saveToken(value: string) {
  const res = await withBusy(async () => {
    const saved = await plugin.request('gitee.token', { token: value })
    const auth = saved.hasToken ? await plugin.request('gitee.auth.status').catch(() => null) : null
    return { hasToken: saved.hasToken, user: auth?.user ?? null }
  }, value ? '已保存 Gitee 私人令牌到系统钥匙串。' : '已移除 Gitee 私人令牌。')
  if (!res || !active) return
  set(tokenDraft, '')
  set(hasToken, res.hasToken)
  set(currentUser, res.user)
  await loadCurrentTab()
}
