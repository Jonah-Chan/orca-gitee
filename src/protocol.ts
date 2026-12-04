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

export type WorkspaceLinkRecord = {
  kind: 'issue' | 'pull'
  repository: string
  number: string
  title: string
  url: string
}

export type ContextResult = {
  repository: string | null
  hasToken: boolean
  source?: 'cwd' | 'focused-workspace'
  currentBranch?: string | null
  defaultBranch?: string | null
  headSubject?: string | null
  headBody?: string | null
  workspaceId?: string | null
  projectId?: string | null
  user?: GiteeUser | null
  currentBranchPr?: PrSummary | null
  linkedItem?: WorkspaceLinkRecord | null
  bridge?: BridgeStatus
  settings?: ConnectorSettings
}

export type IssueDetailPayload = {
  repository: string
  issue: IssueDetail
  comments: CommentItem[]
  commentsHasNext?: boolean
  linkedPulls: { number: number; title: string; state: string; url: string }[]
  sectionErrors?: Record<string, string>
}

export type PullDetailPayload = {
  repository: string
  pull: PrDetail
  files: DiffFileItem[]
  commits: CommitItem[]
  comments: PrCommentItem[]
  commentsHasNext?: boolean
  linkedIssues: { number: string; title: string; state: string; url: string }[]
  linkedIssuesHasNext?: boolean
  checks: CheckRunItem[]
  sectionErrors?: Record<string, string>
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
    'gitee.token': { input: { token: string; verify?: boolean }; output: { hasToken: boolean; user?: GiteeUser | null } }
    'gitee.auth.status': { output: { hasToken: boolean; user: GiteeUser | null } }
    'gitee.repo.info': { input: { repository: string }; output: RepoInfoPayload }
    'gitee.repo.branch.create': {
      input: { repository: string; branchName: string; refs?: string }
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
      input: { repository: string; number: string; title?: string; body?: string; state?: string; assignee?: string; labels?: string | string[]; clearLabels?: boolean }
      output: { repository: string; issue: IssueDetail }
    }
    'gitee.issues.comment.create': {
      input: { repository: string; number: string; body: string }
      output: { repository: string; number: string; comment: CommentItem }
    }
    'gitee.issues.comment.update': {
      input: { repository: string; commentId: number; body: string }
      output: { repository: string; comment: CommentItem }
    }
    'gitee.issues.comment.delete': {
      input: { repository: string; commentId: number }
      output: { repository: string; commentId: number; deleted: boolean }
    }
    'gitee.issues.labels.set': {
      input: { repository: string; number: string; labels: string[]; mode: 'add' | 'replace' | 'remove'; clearAll?: boolean }
      output: { repository: string; number: string; labels: string[]; removed?: string[]; failed?: { name: string; error: string }[]; mode: string }
    }
    'gitee.pulls.list': {
      input: { repository: string; state?: string; page?: number; perPage?: number; head?: string; base?: string; author?: string; assignee?: string; tester?: string }
      output: { repository: string; items: PrSummary[]; hasNext: boolean }
    }
    'gitee.pulls.detail': {
      input: { repository: string; number: number | string; includeFiles?: boolean; includeCommits?: boolean; includeComments?: boolean; includeChecks?: boolean; maxPatchChars?: number }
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
      input: { repository: string; number: number | string; title?: string; body?: string; state?: 'open' | 'closed'; draft?: boolean; labels?: string | string[]; clearLabels?: boolean }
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
    'gitee.pulls.comment.update': {
      input: { repository: string; commentId: number; body: string }
      output: { repository: string; comment: PrCommentItem }
    }
    'gitee.pulls.comment.delete': {
      input: { repository: string; commentId: number }
      output: { repository: string; commentId: number; deleted: boolean }
    }
    'gitee.pulls.comment.resolve': {
      input: { repository: string; commentId: number; resolved: boolean }
      output: { repository: string; commentId: number; resolved: boolean }
    }
    'gitee.pulls.reviewers': {
      input: { repository: string; number: number | string; role: 'assignees' | 'testers'; action: 'add' | 'remove'; users: string[] }
      output: { repository: string; number: number; role: string; action: string; users: string[] }
    }
    'gitee.pulls.labels.set': {
      input: { repository: string; number: number | string; labels: string[]; mode: 'add' | 'replace' | 'remove'; clearAll?: boolean }
      output: { repository: string; number: number; labels: string[]; removed?: string[]; failed?: { name: string; error: string }[]; mode: string }
    }
    'gitee.repos.list': {
      input: { q?: string; page?: number; perPage?: number } | undefined
      output: { items: { repository: string; description: string; defaultBranch: string; private: boolean; stars: number; updatedAt: string; url: string }[]; hasNext: boolean }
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
