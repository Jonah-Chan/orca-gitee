import type {
  BranchItem, CheckRunItem, CommentItem, CommitItem, DiffFileItem,
  GiteeUser, IssueDetail, IssueSummary, PrCommentItem, PrDetail,
  PrSummary, ReleaseItem, RepoDetail
} from './core/index.mjs'

export const states = {
  issues: ['open', 'progressing', 'closed', 'rejected', 'all'],
  pulls: ['open', 'merged', 'closed', 'all']
} as const
export type Kind = keyof typeof states
export type State = typeof states[Kind][number]
export type Item = { number: string; title: string; state: string; author: string; url: string }

export type ConnectorSettings = {
  defaultMergeMethod: 'merge' | 'squash' | 'rebase'
  pruneSourceBranch: boolean
  closeRelatedIssue: boolean
  defaultAgent: string
  enableBridge: boolean
  injectCliPath: boolean
  perPage: number
}

export type BridgeStatus = {
  active: boolean
  stateDir: string
  socketPath: string
  cliPath: string
  mcpLauncherPath: string
  toolCount: number
}

export type ContextResult = {
  repository: string | null
  hasToken: boolean
  currentBranch?: string | null
  defaultBranch?: string | null
  headSubject?: string | null
  workspaceId?: string | null
  projectId?: string | null
  user?: GiteeUser | null
  currentBranchPr?: PrSummary | null
  bridge?: BridgeStatus
  settings?: ConnectorSettings
}

export type IssueDetailPayload = {
  repository: string
  issue: IssueDetail
  comments: CommentItem[]
  linkedPulls: { number: number; title: string; state: string; url: string }[]
}

export type PullDetailPayload = {
  repository: string
  pull: PrDetail
  files: DiffFileItem[]
  commits: CommitItem[]
  comments: PrCommentItem[]
  linkedIssues: { number: string; title: string; state: string; url: string }[]
  checks: CheckRunItem[]
}

export type RepoInfoPayload = {
  repo: RepoDetail
  branches: BranchItem[]
  releases: ReleaseItem[]
}

declare module 'orca' {
  interface PluginRequests {
    'gitee.context': { output: { repository: string | null; hasToken: boolean } }
    'gitee.workspace.context': { input: { includeRemote?: boolean } | undefined; output: ContextResult }
    'gitee.list': {
      input: { repository: string; kind: Kind; state: State; page: number; perPage?: number; q?: string }
      output: { items: Item[]; hasNext: boolean; repository: string }
    }
    'gitee.token': { input: { token: string }; output: { hasToken: boolean; user?: GiteeUser | null } }
    'gitee.auth.status': { output: { hasToken: boolean; user: GiteeUser | null } }
    'gitee.repo.info': { input: { repository: string }; output: RepoInfoPayload }
    'gitee.repo.branch.create': {
      input: { repository: string; branchName: string; refs: string }
      output: { branch: BranchItem & { repository: string } }
    }
    'gitee.repo.release.create': {
      input: { repository: string; tagName: string; name?: string; body?: string; prerelease?: boolean; targetCommitish?: string }
      output: { release: ReleaseItem }
    }
    'gitee.issues.list': {
      input: { repository: string; state?: string; page?: number; perPage?: number; labels?: string; assignee?: string; q?: string }
      output: { repository: string; items: IssueSummary[]; hasNext: boolean }
    }
    'gitee.issues.detail': {
      input: { repository: string; number: string }
      output: IssueDetailPayload
    }
    'gitee.issues.create': {
      input: { repository: string; title: string; body?: string; issueType?: string; assignee?: string; labels?: string | string[]; branch?: string }
      output: { repository: string; issue: IssueDetail }
    }
    'gitee.issues.update': {
      input: { repository: string; number: string; title?: string; body?: string; state?: string; assignee?: string; labels?: string | string[] }
      output: { repository: string; issue: IssueDetail }
    }
    'gitee.issues.comment.create': {
      input: { repository: string; number: string; body: string }
      output: { repository: string; number: string; comment: CommentItem }
    }
    'gitee.pulls.list': {
      input: { repository: string; state?: string; page?: number; perPage?: number; head?: string; base?: string; author?: string }
      output: { repository: string; items: PrSummary[]; hasNext: boolean }
    }
    'gitee.pulls.detail': {
      input: { repository: string; number: number | string }
      output: PullDetailPayload
    }
    'gitee.pulls.create': {
      input: {
        repository: string; title: string; head: string; base: string; body?: string
        issue?: string; labels?: string | string[]; assignees?: string | string[]
        testers?: string | string[]; draft?: boolean; pruneSourceBranch?: boolean; closeRelatedIssue?: boolean
      }
      output: { repository: string; pull: PrDetail }
    }
    'gitee.pulls.update': {
      input: { repository: string; number: number | string; title?: string; body?: string; state?: 'open' | 'closed'; draft?: boolean; labels?: string | string[] }
      output: { repository: string; pull: PrDetail }
    }
    'gitee.pulls.merge': {
      input: { repository: string; number: number | string; mergeMethod?: 'merge' | 'squash' | 'rebase'; pruneSourceBranch?: boolean; closeRelatedIssue?: boolean; title?: string; description?: string }
      output: { repository: string; number: number; merged: boolean; sha: string; message: string }
    }
    'gitee.pulls.review': {
      input: { repository: string; number: number | string; force?: boolean }
      output: { repository: string; number: number; reviewed: boolean }
    }
    'gitee.pulls.test': {
      input: { repository: string; number: number | string; force?: boolean }
      output: { repository: string; number: number; tested: boolean }
    }
    'gitee.pulls.comment.create': {
      input: { repository: string; number: number | string; body: string; commitId?: string; path?: string; position?: number }
      output: { repository: string; number: number; comment: PrCommentItem }
    }
    'gitee.pulls.comment.resolve': {
      input: { repository: string; commentId: number; resolved: boolean }
      output: { repository: string; commentId: number; resolved: boolean }
    }
    'gitee.workspace.createFromIssue': {
      input: { repository: string; number: string; launchAgent?: boolean; agent?: string }
      output: { workspaceId: string; terminalId?: string; branchName: string }
    }
    'gitee.workspace.reviewPull': {
      input: { repository: string; number: number | string; launchAgent?: boolean; agent?: string }
      output: { workspaceId: string; terminalId?: string; branchName: string }
    }
    'gitee.bridge.info': { output: BridgeStatus }
  }

  interface PluginPanelEvents {
    'gitee.changed': { repository: string; kind: 'issues' | 'pulls' | 'repo' | 'auth'; number?: string; action: string }
    'gitee.navigate': { view: 'create-pr' | 'create-issue' | 'pulls' | 'issues' | 'settings'; repository?: string }
  }
}
