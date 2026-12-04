import { atom, plugin, read, set, shell } from 'orca'
import type { GiteeUser, IssueSummary, PrSummary } from '../core/index.mjs'
import type {
  BridgeStatus, ConnectorSettings, IssueDetailPayload,
  PullDetailPayload, RepoInfoPayload, State, WorkspaceLinkRecord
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
export const workspaceRepo = atom('')
export const workspaceDefaultBranch = atom('')
export const repository = atom('')
export const requested = atom('')
export const manual = atom('')
export const repoSwitcherOpen = atom(false)
export const currentBranch = atom('')
export const defaultBranch = atom('')
export const headSubject = atom('')
export const headBody = atom('')
export const hasToken = atom(false)
export const currentUser = atom<GiteeUser | null>(null)
export const currentBranchPr = atom<PrSummary | null>(null)
export const linkedItem = atom<WorkspaceLinkRecord | null>(null)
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
export const editingIssue = atom(false)

// Pull Requests state
export const pullState = atom<State>('open')
export const pullAuthor = atom('')
export const pullPage = atom(1)
export const pulls = atom<PrSummary[]>([])
export const pullsHasNext = atom(false)
export const selectedPull = atom<PullDetailPayload | null>(null)
export const creatingPull = atom(false)
export const editingPull = atom(false)
export const openDiffFiles = atom<string[]>([])
export const confirmAction = atom<'' | 'merge-pr' | 'close-pr'>('')

// Repo tab state
export const repoInfo = atom<RepoInfoPayload | null>(null)

// Form atoms (PR create & edit)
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

export const editPrTitle = atom('')
export const editPrBody = atom('')
export const editPrLabels = atom('')
export const editPrClearLabels = atom(false)
export const reviewerInput = atom('')
export const testerInput = atom('')

// Form atoms (Issue create & edit)
export const newIssueTitle = atom('')
export const newIssueBody = atom('')
export const newIssueLabels = atom('')
export const newIssueAssignee = atom('')
export const newIssueType = atom('')

export const editIssueTitle = atom('')
export const editIssueBody = atom('')
export const editIssueLabels = atom('')
export const editIssueClearLabels = atom(false)
export const editIssueAssignee = atom('')
export const editIssueState = atom('open')

// Detail interaction atoms (split PR vs Issue comment drafts + comment editing)
export const prCommentDraft = atom('')
export const issueCommentDraft = atom('')
export const editingCommentId = atom<number | null>(null)
export const editingCommentDraft = atom('')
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
let detailGeneration = 0
let contextGeneration = 0
let branchPrGeneration = 0
let busyCount = 0
let active = true
let localMutationAt = 0

export function setPanelActive(value: boolean) {
  active = value
  if (!value) {
    ++generation
    ++detailGeneration
    ++contextGeneration
    ++branchPrGeneration
    busyCount = 0
    set(busy, false)
  }
}

export function isPanelActive() {
  return active
}

export function markLocalMutation() {
  localMutationAt = Date.now()
}

export function clearFeedback() {
  set(error, '')
  set(notice, '')
}

export function cleanInput<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v
  }
  return out as T
}

function normalizeRepoKey(value: string): string {
  const s = value.trim()
  const m = /^(?:https?:\/\/gitee\.com\/|git@gitee\.com:|ssh:\/\/git@gitee\.com\/)?([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git|\/)?$/i.exec(s)
  return (m ? m[1] : s).toLowerCase()
}

export function isCurrentRepo(repo: string): boolean {
  const current = read(repository) || read(requested)
  return Boolean(current && repo && normalizeRepoKey(repo) === normalizeRepoKey(current))
}

export function isWorkspaceRepoActive() {
  const repo = read(repository)
  const ws = read(workspaceRepo)
  return Boolean(repo && ws && normalizeRepoKey(repo) === normalizeRepoKey(ws))
}

export type WriteGuard = { repo: string; ctxGen: number; detailGen: number }

export function captureWriteGuard(repo: string): WriteGuard {
  return { repo, ctxGen: contextGeneration, detailGen: detailGeneration }
}

export function isSameContext(guard: WriteGuard): boolean {
  return active && contextGeneration === guard.ctxGen && isCurrentRepo(guard.repo)
}

export function isSameDetail(guard: WriteGuard): boolean {
  return isSameContext(guard) && detailGeneration === guard.detailGen
}

export function bumpDetailGeneration() {
  return ++detailGeneration
}

export async function openExternal(url: string): Promise<void> {
  try {
    const result = await shell.openExternal(url)
    if (!result.opened && active) set(error, '无法打开链接，请重试。')
  } catch (e) {
    if (active) set(error, e instanceof Error ? e.message : String(e))
  }
}

export async function withBusy<T>(
  fn: () => Promise<T>,
  options?: string | { successNotice?: string; preserveNotice?: boolean }
): Promise<T | null> {
  const opts = typeof options === 'string' ? { successNotice: options, preserveNotice: false } : (options ?? {})
  set(error, '')
  if (!opts.preserveNotice) set(notice, '')
  busyCount++
  set(busy, true)
  try {
    const res = await fn()
    if (active && opts.successNotice) set(notice, opts.successNotice)
    return res
  } catch (e) {
    if (active) set(error, e instanceof Error ? e.message : String(e))
    return null
  } finally {
    busyCount = Math.max(0, busyCount - 1)
    if (active && busyCount === 0) set(busy, false)
  }
}

export function resetCrossRepoState() {
  ++generation
  ++detailGeneration
  ++branchPrGeneration
  set(selectedIssue, null)
  set(selectedPull, null)
  set(creatingIssue, false)
  set(creatingPull, false)
  set(editingIssue, false)
  set(editingPull, false)
  set(editPrClearLabels, false)
  set(editIssueClearLabels, false)
  set(editingCommentId, null)
  set(editingCommentDraft, '')
  set(confirmAction, '')
  set(openDiffFiles, [])
  set(repoInfo, null)
  set(issues, [])
  set(pulls, [])
  set(issuesHasNext, false)
  set(pullsHasNext, false)
  set(issueQuery, '')
  set(pullAuthor, '')
}

export async function loadPulls() {
  const id = ++generation
  const repo = read(requested)
  const verified = read(repository)
  set(error, '')
  if (!repo) { set(pulls, []); set(pullsHasNext, false); set(loading, false); return }
  set(loading, true)
  try {
    const author = read(pullAuthor).trim()
    const res = await plugin.request('gitee.pulls.list', cleanInput({
      repository: repo, state: read(pullState), page: read(pullPage),
      perPage: read(connectorSettings)?.perPage ?? 20,
      author: author || undefined
    }))
    if (active && id === generation) {
      set(repository, res.repository)
      set(requested, res.repository)
      set(pulls, res.items)
      set(pullsHasNext, res.hasNext)
    }
  } catch (e) {
    if (active && id === generation) {
      if (!verified || verified.toLowerCase() !== repo.toLowerCase()) set(repository, '')
      set(pulls, [])
      set(error, e instanceof Error ? e.message : String(e))
    }
  } finally {
    if (active && id === generation) set(loading, false)
  }
}

export async function loadIssues() {
  const id = ++generation
  const repo = read(requested)
  const verified = read(repository)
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
      if (!verified || verified.toLowerCase() !== repo.toLowerCase()) set(repository, '')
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
      set(defaultBranch, info.repo.defaultBranch || '')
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
  else set(loading, false)
}

export async function refreshCurrentBranchPr() {
  const reqId = ++branchPrGeneration
  const ctxGen = contextGeneration
  if (!isWorkspaceRepoActive()) {
    set(currentBranchPr, null)
    return
  }
  const repo = read(repository)
  const branch = read(currentBranch)
  const def = read(defaultBranch)
  if (!repo || !branch || branch === def) {
    set(currentBranchPr, null)
    return
  }
  try {
    const res = await plugin.request('gitee.pulls.list', { repository: repo, state: 'open', head: branch, page: 1, perPage: 20 })
    if (!active || reqId !== branchPrGeneration || ctxGen !== contextGeneration || !isWorkspaceRepoActive() || read(currentBranch) !== branch || !isCurrentRepo(repo)) return
    const targetKey = normalizeRepoKey(repo)
    const match = res.items.find(p =>
      p.headRef === branch && Boolean(p.headRepo && normalizeRepoKey(p.headRepo) === targetKey)
    ) ?? null
    set(currentBranchPr, match)
  } catch {}
}

export async function openIssueDetail(number: string, opts?: { preserveNotice?: boolean; repoOverride?: string }) {
  const repo = opts?.repoOverride || read(repository) || read(requested)
  if (!repo || !isCurrentRepo(repo)) return
  const id = ++detailGeneration
  const ctxGen = contextGeneration
  set(creatingIssue, false)
  set(editingIssue, false)
  set(editIssueClearLabels, false)
  set(editingCommentId, null)
  const res = await withBusy(
    () => plugin.request('gitee.issues.detail', { repository: repo, number }),
    { preserveNotice: Boolean(opts?.preserveNotice) }
  )
  if (res && active && id === detailGeneration && ctxGen === contextGeneration && isCurrentRepo(repo)) {
    set(selectedIssue, res)
    set(editIssueState, res.issue.state === 'rejected' ? 'closed' : res.issue.state)
  }
}

export async function openPullDetail(number: number | string, opts?: { preserveNotice?: boolean; repoOverride?: string }) {
  const repo = opts?.repoOverride || read(repository) || read(requested)
  if (!repo || !isCurrentRepo(repo)) return
  const id = ++detailGeneration
  const ctxGen = contextGeneration
  set(creatingPull, false)
  set(editingPull, false)
  set(editPrClearLabels, false)
  set(editingCommentId, null)
  set(confirmAction, '')
  if (!opts?.preserveNotice) set(openDiffFiles, [])
  const res = await withBusy(
    () => plugin.request('gitee.pulls.detail', { repository: repo, number }),
    { preserveNotice: Boolean(opts?.preserveNotice) }
  )
  if (res && active && id === detailGeneration && ctxGen === contextGeneration && isCurrentRepo(repo)) {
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
  const id = ++detailGeneration
  const ctxGen = contextGeneration
  set(tab, 'pulls')
  set(selectedPull, null)
  set(editingPull, false)
  set(editPrClearLabels, false)
  set(confirmAction, '')
  set(creatingPull, true)
  const sameWs = isWorkspaceRepoActive()
  set(prHead, sameWs ? (read(currentBranch) || '') : '')
  const knownBase = read(defaultBranch)
  set(prBase, knownBase)
  set(prTitle, sameWs ? (read(headSubject) || '') : '')
  set(prBody, sameWs ? (read(headBody) || '') : '')
  set(prIssue, '')
  set(prLabels, '')
  set(prAssignees, '')
  set(prTesters, '')
  set(prDraft, false)
  const s = read(connectorSettings)
  set(prPrune, Boolean(s?.pruneSourceBranch))
  set(prCloseIssue, Boolean(s?.closeRelatedIssue))
  const repo = read(repository) || read(requested)
  if (!knownBase && repo) {
    void plugin.request('gitee.repo.info', { repository: repo }).then(info => {
      if (!active || ctxGen !== contextGeneration || !isCurrentRepo(repo)) return
      const branch = info?.repo?.defaultBranch || ''
      if (!branch) return
      set(defaultBranch, branch)
      if (id === detailGeneration && read(creatingPull) && !read(prBase).trim()) {
        set(prBase, branch)
      }
    }).catch(() => {})
  }
}

export async function detect() {
  const id = ++contextGeneration
  resetCrossRepoState()
  set(repository, '')
  set(requested, '')
  set(workspaceRepo, '')
  set(workspaceDefaultBranch, '')
  set(defaultBranch, '')
  set(currentBranchPr, null)
  set(linkedItem, null)
  set(loading, true)
  clearFeedback()
  try {
    const ctx = await plugin.request('gitee.workspace.context', { includeRemote: true })
    if (!active || id !== contextGeneration) return
    set(hasToken, ctx.hasToken)
    set(currentUser, ctx.user ?? null)
    set(currentBranch, ctx.currentBranch || '')
    set(workspaceDefaultBranch, ctx.defaultBranch || '')
    set(defaultBranch, ctx.defaultBranch || '')
    set(headSubject, ctx.headSubject || '')
    set(headBody, ctx.headBody || '')
    set(currentBranchPr, ctx.currentBranchPr ?? null)
    set(linkedItem, ctx.linkedItem ?? null)
    set(bridgeInfo, ctx.bridge ?? null)
    set(connectorSettings, ctx.settings ?? null)
    set(workspaceRepo, ctx.repository || '')
    set(requested, ctx.repository || '')
    set(manual, ctx.repository || '')
    set(repoSwitcherOpen, !ctx.repository)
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

export function applyManualRepo(explicitRepo?: string) {
  const ctxGen = ++contextGeneration
  resetCrossRepoState()
  const nextRepo = (explicitRepo ?? read(manual)).trim()
  const ws = read(workspaceRepo)
  const matchesWs = Boolean(nextRepo && ws && normalizeRepoKey(nextRepo) === normalizeRepoKey(ws))
  set(repository, '')
  set(requested, nextRepo)
  set(manual, nextRepo)
  set(defaultBranch, matchesWs ? read(workspaceDefaultBranch) : '')
  set(currentBranchPr, null)
  set(issuePage, 1)
  set(pullPage, 1)
  if (nextRepo) set(repoSwitcherOpen, false)
  return loadCurrentTab().then(() => {
    if (active && ctxGen === contextGeneration && isWorkspaceRepoActive()) return refreshCurrentBranchPr()
  })
}

export async function saveToken(value: string) {
  const trimmed = value.trim()
  const res = await withBusy(
    () => plugin.request('gitee.token', trimmed ? { token: trimmed, verify: true } : { token: '' }),
    trimmed ? '已验证并保存 Gitee 私人令牌到系统钥匙串。' : '已移除 Gitee 私人令牌。'
  )
  if (!res || !active) return
  set(tokenDraft, '')
  set(hasToken, res.hasToken)
  set(currentUser, res.user ?? null)
  await loadCurrentTab()
  await refreshCurrentBranchPr()
}

export function handleExternalChange(payload: { repository: string; kind: 'issues' | 'pulls' | 'repo' | 'auth'; number?: string; action: string }) {
  if (!active) return
  if (Date.now() - localMutationAt < 1200) return
  const currentRepo = (read(repository) || read(requested)).toLowerCase()
  if (payload.kind === 'auth') {
    void detect()
    return
  }
  if (payload.repository && currentRepo && payload.repository.toLowerCase() !== currentRepo) return
  if (payload.kind === 'pulls') {
    void refreshCurrentBranchPr()
    const opened = read(selectedPull)
    if (opened && (!payload.number || String(opened.pull.prNumber) === String(payload.number))) {
      void openPullDetail(opened.pull.prNumber, { preserveNotice: true, repoOverride: opened.repository })
    } else if (read(tab) === 'pulls' && !read(creatingPull)) {
      void loadPulls()
    }
  } else if (payload.kind === 'issues') {
    const opened = read(selectedIssue)
    if (opened && (!payload.number || opened.issue.number === payload.number)) {
      void openIssueDetail(opened.issue.number, { preserveNotice: true, repoOverride: opened.repository })
    } else if (read(tab) === 'issues' && !read(creatingIssue)) {
      void loadIssues()
    }
  } else if (payload.kind === 'repo' && read(tab) === 'repo') {
    void loadRepo()
  }
}
