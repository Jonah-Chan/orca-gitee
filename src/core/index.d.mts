export type Label = { name: string; color: string }
export type GiteeUser = { id: number; login: string; name: string; email: string; url: string }
export type RepoSummary = {
  repository: string; description: string; defaultBranch: string
  private: boolean; stars: number; updatedAt: string; url: string
}
export type RepoDetail = RepoSummary & {
  fullName: string; name: string; fork: boolean; forks: number; openIssues: number
  pushedAt: string; permissions: { admin: boolean; push: boolean; pull: boolean }
}
export type BranchItem = { name: string; sha: string; protected: boolean; url: string }
export type MilestoneItem = {
  number: number; title: string; state: string; dueOn: string | null
  openIssues: number; closedIssues: number
}
export type CollaboratorItem = { login: string; name: string; admin: boolean; push: boolean }
export type CommitItem = { sha: string; message: string; author: string; date: string; url?: string }
export type DiffFileItem = {
  filename: string; status: string; additions: number; deletions: number; patch: string; truncated?: boolean
}
export type CheckRunItem = {
  id: number; name: string; status: string; conclusion: string | null
  startedAt: string | null; completedAt: string | null; detailsUrl: string | null; summary: string
}
export type ReleaseItem = {
  id: number; tagName: string; name: string; body: string; prerelease: boolean
  targetCommitish: string; author?: string; createdAt?: string; url: string
}
export type CommentItem = { id: number; body: string; author: string; createdAt: string; updatedAt: string }
export type PrCommentItem = CommentItem & {
  commentType: string; path: string | null; position: number | null
  commitId: string | null; resolved: boolean | null
}
export type IssueSummary = {
  number: string; title: string; state: string; author: string; assignee: string | null
  labels: Label[]; commentsCount: number; issueType: string; createdAt: string; updatedAt: string; url: string
}
export type IssueDetail = IssueSummary & {
  body: string; branch: string | null; milestone: { number: number; title: string } | null
  collaborators: string[]
}
export type PrReviewer = { login: string; accept: boolean }
export type PrSummary = {
  id: number | null; number: string; prNumber: number; title: string; state: string; draft: boolean
  mergeable: boolean | null; merged: boolean; author: string; headRef: string; headSha: string; headRepo: string | null
  baseRef: string; baseSha: string; baseRepo: string | null; labels: Label[]; assignees: PrReviewer[]; testers: PrReviewer[]
  createdAt: string; updatedAt: string; url: string
}
export type PrDetail = PrSummary & {
  body: string; canMergeCheck: boolean; pruneBranch: boolean; closeRelatedIssue: boolean
  commitsCount: number | null; changedFiles: number | null; additions: number | null
  deletions: number | null; commentsCount: number
}
export type LocalGitContext = {
  repository: string | null; currentBranch: string | null; defaultBranch: string | null
  headSubject: string | null; headBody: string | null; remotes: { name: string; repository: string }[]
}

export declare const API_ORIGIN: string
export declare const API_BASE: string
export declare const STATES: { readonly issues: readonly string[]; readonly pulls: readonly string[] }
export declare function parseRepository(value: string, allowBare?: boolean): string | null
export declare function requireRepository(value: string): { repository: string; owner: string; repo: string }
export declare function requireIssueNumber(value: string): string
export declare function requirePrNumber(value: number | string): number
export declare function requireRef(value: string, label?: string): string
export declare function detectLocalGitContext(cwd: string, opts?: { signal?: AbortSignal }): Promise<LocalGitContext>

export declare function getCurrentUser(token: string | null): Promise<GiteeUser>
export declare function getRepository(repo: string, token?: string | null, opts?: { signal?: AbortSignal }): Promise<RepoDetail>
export declare function listUserRepositories(input?: Record<string, unknown>, token?: string | null): Promise<{ items: RepoSummary[]; hasNext: boolean }>
export declare function listBranches(repo: string, input?: Record<string, unknown>, token?: string | null): Promise<{ repository: string; items: BranchItem[]; hasNext: boolean }>
export declare function createBranch(input: { repository: string; branchName: string; refs?: string }, token: string | null, opts?: { signal?: AbortSignal }): Promise<BranchItem & { repository: string }>
export declare function listLabels(repo: string, token?: string | null): Promise<{ repository: string; items: Label[] }>
export declare function listMilestones(repo: string, input?: Record<string, unknown>, token?: string | null): Promise<{ repository: string; items: MilestoneItem[]; hasNext: boolean }>
export declare function listCollaborators(repo: string, input?: Record<string, unknown>, token?: string | null): Promise<{ repository: string; items: CollaboratorItem[]; hasNext: boolean }>
export declare function listCommits(input: { repository: string; sha?: string; path?: string; author?: string; page?: number; perPage?: number }, token?: string | null): Promise<{ repository: string; items: CommitItem[]; hasNext: boolean }>
export declare function parsePrCreateHead(value: string): { raw: string; headRepo: string | null; branch: string }
export declare function parsePrFilterHead(value?: string | null): string | undefined
export declare function requireOptionalBoolean(value: unknown, label: string): boolean | undefined
export declare function requirePathSegment(value: string, label?: string): string
export declare function createCancelledError(): Error & { cancelled: true; bridgeUnavailable: false }
export declare function apiRequest(input: { method?: string; path: string; query?: Record<string, unknown>; body?: unknown }, token?: string | null, opts?: { signal?: AbortSignal }): Promise<{ status: number; data: unknown }>
export declare function getCommit(input: { repository: string; sha: string }, token?: string | null): Promise<{ repository: string; commit: CommitItem & { stats: { additions: number; deletions: number; total: number } | null; files: DiffFileItem[]; url: string } }>
export declare function compareRefs(input: { repository: string; base: string; head: string }, token?: string | null): Promise<{ repository: string; base: string; head: string; truncated: boolean; commits: CommitItem[]; files: DiffFileItem[] }>
export declare function getFileContent(input: { repository: string; path?: string; ref?: string }, token?: string | null): Promise<Record<string, unknown>>
export declare function listCheckRuns(input: { repository: string; ref: string; pullRequestId?: number; checkName?: string; status?: string; filter?: string; page?: number; perPage?: number }, token?: string | null): Promise<{ repository: string; ref: string; totalCount: number; items: CheckRunItem[] }>
export declare function listReleases(input: { repository: string; page?: number; perPage?: number; direction?: string }, token?: string | null): Promise<{ repository: string; items: ReleaseItem[]; hasNext: boolean }>
export declare function createRelease(input: { repository: string; tagName: string; name?: string; body?: string; prerelease?: boolean; targetCommitish?: string }, token: string | null, opts?: { signal?: AbortSignal }): Promise<{ repository: string; release: ReleaseItem }>
export declare function searchIssues(input: { q: string; repository?: string; state?: string; label?: string; author?: string; assignee?: string; sort?: string; order?: string; page?: number; perPage?: number }, token?: string | null): Promise<{ items: Array<{ repository: string; number: string; title: string; state: string; author: string; labels: Label[]; updatedAt: string; url: string }>; hasNext: boolean }>
export declare function searchRepositories(input: { q: string; owner?: string; sort?: string; order?: string; page?: number; perPage?: number }, token?: string | null): Promise<{ items: RepoSummary[]; hasNext: boolean }>

export declare function listItems(input: { repository: string; kind: 'issues' | 'pulls'; state: string; page: number; perPage?: number }, token: string | null): Promise<{ items: { number: string; title: string; state: string; author: string; url: string }[]; hasNext: boolean; repository: string }>
export declare function listIssues(input: { repository: string; state?: string; page?: number; perPage?: number; labels?: string | string[]; assignee?: string; creator?: string; milestone?: string; sort?: string; direction?: string; q?: string }, token?: string | null): Promise<{ repository: string; items: IssueSummary[]; hasNext: boolean }>
export declare function getIssue(input: { repository: string; number: string }, token?: string | null): Promise<{ repository: string; issue: IssueDetail }>
export declare function createIssue(input: { repository: string; title: string; body?: string; issueType?: string; assignee?: string; labels?: string | string[]; milestone?: number | string; branch?: string }, token: string | null): Promise<{ repository: string; issue: IssueDetail }>
export declare function updateIssue(input: { repository: string; number: string; title?: string; body?: string; state?: string; assignee?: string; labels?: string | string[]; clearLabels?: boolean; milestone?: number | string; branch?: string }, token: string | null): Promise<{ repository: string; issue: IssueDetail }>
export declare function listIssueComments(input: { repository: string; number: string; page?: number; perPage?: number; order?: string }, token?: string | null): Promise<{ repository: string; number: string; items: CommentItem[]; hasNext: boolean }>
export declare function createIssueComment(input: { repository: string; number: string; body: string }, token: string | null): Promise<{ repository: string; number: string; comment: CommentItem }>
export declare function updateIssueComment(input: { repository: string; commentId: number | string; body: string }, token: string | null): Promise<{ repository: string; comment: CommentItem }>
export declare function deleteIssueComment(input: { repository: string; commentId: number | string }, token: string | null): Promise<{ repository: string; commentId: number; deleted: boolean }>
export declare function listIssueLinkedPulls(input: { repository: string; number: string }, token?: string | null): Promise<{ repository: string; number: string; items: { number: number; title: string; state: string; url: string }[] }>
export declare function setIssueLabels(input: { repository: string; number: string; labels: string[]; mode: 'add' | 'replace' | 'remove'; clearAll?: boolean }, token: string | null, opts?: { signal?: AbortSignal }): Promise<{ repository: string; number: string; labels: string[]; removed?: string[]; failed?: { name: string; error: string }[]; mode: string }>

export declare function listPulls(input: { repository: string; state?: string; page?: number; perPage?: number; head?: string; base?: string; author?: string; assignee?: string; tester?: string; labels?: string | string[]; sort?: string; direction?: string }, token?: string | null): Promise<{ repository: string; items: PrSummary[]; hasNext: boolean }>
export declare function getPull(input: { repository: string; number: number | string }, token?: string | null): Promise<{ repository: string; pull: PrDetail }>
export declare function createPull(input: { repository: string; title: string; head: string; base: string; body?: string; issue?: string; labels?: string | string[]; assignees?: string | string[]; testers?: string | string[]; milestoneNumber?: number | string; draft?: boolean; pruneSourceBranch?: boolean; closeRelatedIssue?: boolean; squash?: boolean }, token: string | null): Promise<{ repository: string; pull: PrDetail }>
export declare function updatePull(input: { repository: string; number: number | string; title?: string; body?: string; state?: 'open' | 'closed'; draft?: boolean; labels?: string | string[]; clearLabels?: boolean; milestoneNumber?: number | string; closeRelatedIssue?: boolean; squash?: boolean }, token: string | null): Promise<{ repository: string; pull: PrDetail }>
export declare function mergePull(input: { repository: string; number: number | string; mergeMethod?: 'merge' | 'squash' | 'rebase'; pruneSourceBranch?: boolean; closeRelatedIssue?: boolean; title?: string; description?: string }, token: string | null): Promise<{ repository: string; number: number; merged: boolean; sha: string; message: string }>
export declare function reviewPull(input: { repository: string; number: number | string; force?: boolean }, token: string | null): Promise<{ repository: string; number: number; reviewed: boolean }>
export declare function testPull(input: { repository: string; number: number | string; force?: boolean }, token: string | null): Promise<{ repository: string; number: number; tested: boolean }>
export declare function managePullReviewers(input: { repository: string; number: number | string; role?: 'assignees' | 'testers'; action?: 'add' | 'remove'; users: string | string[] }, token: string | null): Promise<{ repository: string; number: number; role: string; action: string; users: string[] }>
export declare function listPullCommits(input: { repository: string; number: number | string }, token?: string | null): Promise<{ repository: string; number: number; items: CommitItem[] }>
export declare function listPullFiles(input: { repository: string; number: number | string }, token?: string | null): Promise<{ repository: string; number: number; items: DiffFileItem[] }>
export declare function listPullIssues(input: { repository: string; number: number | string; page?: number; perPage?: number }, token?: string | null): Promise<{ repository: string; number: number; items: { number: string; title: string; state: string; url: string }[]; hasNext: boolean }>
export declare function listPullComments(input: { repository: string; number: number | string; page?: number; perPage?: number; direction?: string; commentType?: string; resolved?: boolean }, token?: string | null): Promise<{ repository: string; number: number; items: PrCommentItem[]; hasNext: boolean }>
export declare function createPullComment(input: { repository: string; number: number | string; body: string; commitId?: string; path?: string; position?: number | string }, token: string | null): Promise<{ repository: string; number: number; comment: PrCommentItem }>
export declare function updatePullComment(input: { repository: string; commentId: number | string; body: string }, token: string | null): Promise<{ repository: string; comment: PrCommentItem }>
export declare function deletePullComment(input: { repository: string; commentId: number | string }, token: string | null): Promise<{ repository: string; commentId: number; deleted: boolean }>
export declare function resolvePullComment(input: { repository: string; commentId: number | string; resolved?: boolean }, token: string | null): Promise<{ repository: string; commentId: number; resolved: boolean }>
export declare function setPullLabels(input: { repository: string; number: number | string; labels: string[]; mode: 'add' | 'replace' | 'remove'; clearAll?: boolean }, token: string | null, opts?: { signal?: AbortSignal }): Promise<{ repository: string; number: number; labels: string[]; removed?: string[]; failed?: { name: string; error: string }[]; mode: string }>
