import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'

const samplePr = {
  id: 90018, number: '18', prNumber: 18, title: '全功能连接器', state: 'open', draft: false,
  mergeable: true, merged: false, author: 'alice', headRef: 'feat/x', headSha: 'abc1234',
  headRepo: 'team/repo', baseRef: 'master', baseSha: 'def5678', baseRepo: 'team/repo',
  labels: [{ name: 'feat', color: '00f' }],
  assignees: [{ login: 'bob', accept: false }], testers: [],
  createdAt: '2026-12-04T00:00:00+08:00', updatedAt: '2026-12-04T00:00:00+08:00',
  url: 'https://gitee.com/team/repo/pulls/18'
}

const sampleIssue = {
  number: 'I7A', title: '支持创建 PR', state: 'open', author: 'alice', assignee: 'bob',
  labels: [{ name: 'enhancement', color: '0a0' }], commentsCount: 1, issueType: '需求',
  createdAt: '2026-12-04T00:00:00+08:00', updatedAt: '2026-12-04T00:00:00+08:00',
  url: 'https://gitee.com/team/repo/issues/I7A'
}

test('browses PRs, creates PR with headBody, reviews, comments, lazily expands diff and two-step merges', async () => {
  const actions: string[] = []
  const host = mockHost({
    requests: {
      'gitee.workspace.context': () => ({
        repository: 'team/repo', hasToken: true, source: 'focused-workspace' as const,
        currentBranch: 'feat/new', defaultBranch: 'master', headSubject: 'feat: new', headBody: '自动带入正文',
        user: { id: 1, login: 'alice', name: 'Alice', email: '', url: 'https://gitee.com/alice' },
        currentBranchPr: null
      }),
      'gitee.pulls.list': () => ({ repository: 'team/repo', items: [samplePr], hasNext: true }),
      'gitee.pulls.create': input => {
        actions.push(`create:${input.title}:${input.head}->${input.base}:${input.body}`)
        return { repository: 'team/repo', pull: { ...samplePr, body: input.body || '', canMergeCheck: true, pruneBranch: false, closeRelatedIssue: false, commitsCount: 1, changedFiles: 1, additions: 3, deletions: 1, commentsCount: 0 } }
      },
      'gitee.pulls.detail': () => ({
        repository: 'team/repo',
        pull: { ...samplePr, body: '详细变更说明', canMergeCheck: true, pruneBranch: false, closeRelatedIssue: false, commitsCount: 1, changedFiles: 1, additions: 3, deletions: 1, commentsCount: 1 },
        files: [{ filename: 'src/a.ts', status: 'modified', additions: 3, deletions: 1, patch: '@@ -1 +1 @@\n+ok' }],
        commits: [{ sha: 'abc1234', message: 'feat: init', author: 'alice', date: '2026-12-04', url: 'https://gitee.com/team/repo/commit/abc1234' }],
        comments: [{ id: 5, body: '请检查', author: 'bob', commentType: 'diff_comment', path: 'src/a.ts', position: 2, commitId: 'abc1234', resolved: false, createdAt: '2026-12-04T00:00:00+08:00', updatedAt: '2026-12-04T00:00:00+08:00' }],
        linkedIssues: [],
        checks: [{ id: 1, name: 'CI', status: 'completed', conclusion: 'success', startedAt: null, completedAt: null, detailsUrl: 'https://gitee.com/ci/1', summary: 'all green' }]
      }),
      'gitee.pulls.review': () => { actions.push('review'); return { repository: 'team/repo', number: 18, reviewed: true } },
      'gitee.pulls.test': () => { actions.push('test'); return { repository: 'team/repo', number: 18, tested: true } },
      'gitee.pulls.comment.create': input => { actions.push(`comment:${input.body}`); return { repository: 'team/repo', number: 18, comment: { id: 6, body: input.body, author: 'alice', commentType: 'pr_comment', path: null, position: null, commitId: null, resolved: null, createdAt: '', updatedAt: '' } } },
      'gitee.pulls.merge': input => { actions.push(`merge:${input.mergeMethod}`); return { repository: 'team/repo', number: 18, merged: true, sha: '999', message: 'ok' } }
    }
  })

  const view = await mount(panel, { host })
  await view.emit('workspace.changed', { context: null })
  assert.ok(view.find({ text: '为当前分支创建 PR' }), 'expected create PR banner')
  await view.press({ text: '为当前分支创建 PR' })
  assert.equal(view.valueOf({ label: '源分支（head，跨 Fork 支持 owner/repo:branch）' }), 'feat/new')
  assert.equal(view.valueOf({ label: '说明（Markdown）' }), '自动带入正文')
  await view.press({ text: '提交创建 PR' })
  assert.ok(actions.includes('create:feat: new:feat/new->master:自动带入正文'), 'create PR action recorded')
  // Success notice must be preserved after auto-opening PR detail!
  assert.ok(view.find({ text: /Pull Request 创建成功/ }), 'notice should survive detail refresh')
  // CodeView must NOT be rendered while diff file collapsible is closed (prevents 512 KiB overflow)
  assert.equal(view.find({ type: 'CodeView' }), null)

  await view.press({ text: '审查通过' })
  await view.press({ text: '测试通过' })
  await view.type({ label: '发表 PR 评论' }, 'LGTM')
  await view.press({ text: '发表评论' })
  await view.select({ label: '合并方式' }, 'squash')
  // Two-step merge confirmation
  await view.press({ text: '合并 Pull Request' })
  assert.equal(actions.some(a => a.startsWith('merge:')), false, 'merge must wait for confirmation')
  await view.press({ text: '确认合并 PR' })
  assert.deepEqual(actions.slice(1), ['review', 'test', 'comment:LGTM', 'merge:squash'])
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('manages issues, preserves PAT on failed replacement, clears base on manual repo switch, and handles navigate', async () => {
  const calls: string[] = []
  let tokenValue = 'existing-pat'
  const host = mockHost({
    requests: {
      'gitee.workspace.context': () => ({
        repository: 'team/repo', hasToken: true, source: 'focused-workspace' as const,
        currentBranch: 'feat/local', defaultBranch: 'master',
        user: { id: 1, login: 'olduser', name: 'Old User', email: '', url: 'https://gitee.com/olduser' },
        bridge: { active: true, stateDir: '~/.orca/gitee', socketPath: '~/.orca/gitee/bridge.sock', cliPath: '~/.orca/bin/orca-gitee', mcpLauncherPath: '~/.orca/gitee/mcp-launcher.mjs', toolCount: 44 }
      }),
      'gitee.pulls.list': input => ({ repository: input.repository, items: [], hasNext: false }),
      'gitee.repo.info': input => ({
        repo: { repository: input.repository, fullName: input.repository, name: 'repo', description: '', defaultBranch: input.repository === 'other/repo' ? 'develop' : 'master', private: false, fork: false, stars: 0, forks: 0, openIssues: 0, updatedAt: '', pushedAt: '', url: '', permissions: { admin: false, push: true, pull: true } },
        branches: [], releases: []
      }),
      'gitee.issues.list': () => ({ repository: 'team/repo', items: [sampleIssue], hasNext: false }),
      'gitee.issues.create': input => {
        calls.push(`issue.create:${input.title}`)
        return { repository: 'team/repo', issue: { ...sampleIssue, body: input.body || '', branch: null, milestone: null, collaborators: [] } }
      },
      'gitee.issues.detail': () => ({
        repository: 'team/repo',
        issue: { ...sampleIssue, body: '需求正文', branch: null, milestone: null, collaborators: [] },
        comments: [],
        linkedPulls: []
      }),
      'gitee.issues.update': input => { calls.push(`issue.update:${input.state ?? input.title}`); return { repository: 'team/repo', issue: { ...sampleIssue, state: input.state || 'closed', body: '', branch: null, milestone: null, collaborators: [] } } },
      'gitee.workspace.createFromIssue': input => { calls.push(`ws:${input.number}`); return { workspaceId: 'ws-1', branchName: 'gitee-issue-i7a' } },
      'gitee.token': input => {
        calls.push(`token:${input.token || 'clear'}:${Boolean(input.verify)}`)
        if (input.verify && input.token === 'bad-pat') throw new Error('令牌校验失败，原令牌保持不变：401')
        tokenValue = input.token
        return {
          hasToken: Boolean(input.token),
          user: input.token ? { id: 1, login: 'jonah', name: 'Jonah', email: '', url: 'https://gitee.com/jonah' } : null
        }
      }
    }
  })

  const view = await mount(panel, { host })
  await view.emit('workspace.changed', { context: { workspaceId: 'w1', branch: 'feat/local', displayName: 'repo', terminals: [] } })
  assert.ok(view.find({ text: '为当前分支创建 PR' }), 'banner shows for workspace repo')

  await view.select({ label: 'Gitee 功能视图' }, 'issues')
  assert.ok(view.find({ label: '#I7A 支持创建 PR' }), 'issue list item visible')
  await view.press({ text: '新建 Issue' })
  await view.type({ label: '标题' }, '新增 CLI 命令')
  await view.press({ text: '提交创建 Issue' })
  await view.select({ label: '变更状态' }, 'closed')
  await view.press({ text: '更新状态' })
  await view.press({ text: '创建工作区' })

  await view.select({ label: 'Gitee 功能视图' }, 'connect')
  // Bad replacement PAT must preserve existing PAT and user without deleting keyring entry
  await view.type({ label: '私人令牌（PAT）' }, 'bad-pat')
  await view.press({ text: '保存令牌' })
  assert.ok(view.find({ text: /原令牌保持不变/ }), 'bad PAT must show preserved error')
  assert.equal(tokenValue, 'existing-pat', 'existing PAT must stay intact on failed replacement')
  assert.ok(view.find({ text: /@olduser/ }), 'previous authenticated user remains active')

  // Good PAT verifies and shows @jonah
  await view.type({ label: '私人令牌（PAT）' }, 'good-pat', { replace: true })
  await view.press({ text: '保存令牌' })
  assert.equal(view.valueOf({ label: '私人令牌（PAT）' }), '')
  assert.ok(view.find({ text: /@jonah/ }), 'valid PAT displays user login')

  // Switching manually to another repo hides local workspace branch banner & never reuses previous defaultBranch
  await view.press({ text: '切换' })
  await view.type({ label: '仓库（owner/repo）' }, 'other/repo', { replace: true })
  await view.press({ text: '使用仓库' })
  assert.equal(view.find({ text: '为当前分支创建 PR' }), null, 'branch banner must not appear on unrelated manual repo')

  await view.post('gitee.navigate', { view: 'create-pr' })
  assert.ok(view.find({ text: '提交创建 PR' }), 'navigate opens PR form')
  await new Promise(r => setTimeout(r, 10))
  assert.equal(view.valueOf({ label: '目标分支（base）' }), 'develop', 'base must come from other/repo, not previous master')
  assert.deepEqual(calls, ['issue.create:新增 CLI 命令', 'issue.update:closed', 'ws:I7A', 'token:bad-pat:true', 'token:good-pat:true'])
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('uses only the verified canonical repository and ignores stale responses', async () => {
  let resolveOld: (value: { repository: string; items: never[]; hasNext: boolean }) => void = () => {}
  let detected = 0
  const host = mockHost({
    requests: {
      'gitee.workspace.context': () => ({ repository: ++detected === 1 ? null : 'new/repo', hasToken: false }),
      'gitee.pulls.list': input => input.repository === 'old/repo'
        ? new Promise(resolve => { resolveOld = resolve })
        : { repository: input.repository, items: [], hasNext: false }
    }
  })
  const view = await mount(panel, { host })
  await view.emit('workspace.changed', { context: null })
  await view.type({ label: '仓库（owner/repo）' }, 'old/repo')
  const oldPress = view.press({ text: '使用仓库' })
  const changed = new Promise<void>(resolve => setTimeout(() => {
    void view.emit('workspace.changed', { context: { workspaceId: 'new', branch: '', displayName: '', terminals: [] } }).then(resolve)
  }, 10))
  setTimeout(() => resolveOld({ repository: 'old/repo', items: [], hasNext: false }), 30)
  await oldPress
  await changed
  assert.equal(view.find({ text: 'new/repo' })?.text, 'new/repo')
  assert.equal(view.find({ text: 'old/repo' }), null)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('ignores fork PR head match, guards label clearing on edit, and blocks stale post-write detail after repo switch', async () => {
  const forkPr = { ...samplePr, id: 90099, number: '99', prNumber: 99, title: 'Fork PR', headRepo: 'forker/repo', headRef: 'feat/x' }
  const updatePayloads: Record<string, unknown>[] = []
  let detailCalls = 0
  let releaseReview!: () => void
  const reviewGate = new Promise<void>(r => { releaseReview = r })

  const host = mockHost({
    requests: {
      'gitee.workspace.context': () => ({
        repository: 'team/repo', hasToken: true, source: 'focused-workspace' as const,
        currentBranch: 'feat/x', defaultBranch: 'master', currentBranchPr: null
      }),
      'gitee.pulls.list': input => input.head === 'feat/x'
        ? { repository: 'team/repo', items: [forkPr], hasNext: false }
        : { repository: input.repository, items: input.repository === 'team/repo' ? [samplePr] : [], hasNext: false },
      'gitee.pulls.detail': input => {
        detailCalls++
        return {
          repository: input.repository,
          pull: { ...samplePr, body: 'body', canMergeCheck: true, pruneBranch: false, closeRelatedIssue: false, commitsCount: 1, changedFiles: 0, additions: 0, deletions: 0, commentsCount: 0 },
          files: [], commits: [], comments: [], linkedIssues: [], checks: []
        }
      },
      'gitee.pulls.update': input => {
        updatePayloads.push(input)
        return { repository: input.repository, pull: { ...samplePr, title: input.title || samplePr.title, body: input.body ?? '', canMergeCheck: true, pruneBranch: false, closeRelatedIssue: false, commitsCount: 1, changedFiles: 0, additions: 0, deletions: 0, commentsCount: 0 } }
      },
      'gitee.pulls.review': async () => {
        await reviewGate
        return { repository: 'team/repo', number: 18, reviewed: true }
      }
    }
  })

  const view = await mount(panel, { host })
  await view.emit('workspace.changed', { context: { workspaceId: 'w1', branch: 'feat/x', displayName: 'repo', terminals: [] } })
  // Open PR #18, edit title only -> labels must be omitted (not sent!)
  await view.press({ label: '#18 全功能连接器' })
  await view.press({ text: '编辑' })
  await view.type({ label: '标题' }, '更新后的标题', { replace: true })
  await view.press({ text: '保存修改' })
  assert.equal('labels' in updatePayloads[0], false, 'unchanged labels must be omitted on edit')

  // Emptying existing labels shows confirmation checkbox; only checking it sends clearLabels: true
  await view.press({ text: '编辑' })
  await view.type({ label: '标签（逗号分隔）' }, '', { replace: true })
  await view.press({ text: '保存修改' })
  assert.deepEqual(updatePayloads[1].labels, [])
  assert.equal(updatePayloads[1].clearLabels, undefined, 'clearLabels must not be set without confirmation checkbox')
  await view.press({ text: '编辑' })
  await view.type({ label: '标签（逗号分隔）' }, '', { replace: true })
  await view.toggle({ label: '确认清空全部标签' })
  await view.press({ text: '保存修改' })
  assert.deepEqual(updatePayloads[2].labels, [])
  assert.equal(updatePayloads[2].clearLabels, true, 'clearLabels must be true after checking confirmation')

  // Trigger slow review on team/repo, switch A -> B -> A (list view) while review is in flight, then let review resolve
  const beforeSwitchDetails = detailCalls
  const reviewPress = view.press({ text: '审查通过' })
  const switched = new Promise<void>(resolve => setTimeout(() => {
    void view.post('gitee.navigate', { view: 'pulls', repository: 'other/repo' })
      .then(() => view.post('gitee.navigate', { view: 'pulls', repository: 'team/repo' }))
      .then(resolve)
  }, 10))
  setTimeout(() => releaseReview(), 40)
  await reviewPress
  await switched
  assert.equal(detailCalls, beforeSwitchDetails, 'A->B->A stale post-write review must not refetch or reopen old detail')
  assert.equal(view.find({ text: '返回列表' }), null, 'old repo PR detail must not reopen after A->B->A return to list')
  assert.equal(view.find({ text: /当前分支 PR #99/ }), null, 'fork PR with same headRef must not match currentBranchPr')
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('ignores stale refreshCurrentBranchPr response after A -> B -> A switch', async () => {
  const stalePr = { ...samplePr, id: 90011, number: '11', prNumber: 11, title: '旧分支 PR', headRepo: 'team/repo', headRef: 'feat/x' }
  const freshPr = { ...samplePr, id: 90022, number: '22', prNumber: 22, title: '新分支 PR', headRepo: 'team/repo', headRef: 'feat/x' }
  let headFetchCount = 0
  let resolveStale!: (value: { repository: string; items: (typeof stalePr)[]; hasNext: boolean }) => void
  const host = mockHost({
    requests: {
      'gitee.workspace.context': () => ({
        repository: 'team/repo', hasToken: true, source: 'focused-workspace' as const,
        currentBranch: 'feat/x', defaultBranch: 'master', currentBranchPr: null
      }),
      'gitee.pulls.list': input => {
        if (input.head === 'feat/x') {
          headFetchCount++
          if (headFetchCount === 1) return new Promise(resolve => { resolveStale = resolve })
          return { repository: 'team/repo', items: [freshPr], hasNext: false }
        }
        return { repository: input.repository, items: [], hasNext: false }
      }
    }
  })

  const view = await mount(panel, { host })
  await view.emit('workspace.changed', { context: { workspaceId: 'w1', branch: 'feat/x', displayName: 'repo', terminals: [] } })
  // First A -> B -> A triggers slow refreshCurrentBranchPr (headFetchCount === 1);
  // second A -> B -> A triggers fast refreshCurrentBranchPr (headFetchCount === 2) before stale resolves.
  await view.post('gitee.navigate', { view: 'pulls', repository: 'other/repo' })
  const firstReturn = view.post('gitee.navigate', { view: 'pulls', repository: 'team/repo' })
  const secondSwitch = new Promise<void>(resolve => setTimeout(() => {
    void view.post('gitee.navigate', { view: 'pulls', repository: 'other/repo' })
      .then(() => view.post('gitee.navigate', { view: 'pulls', repository: 'team/repo' }))
      .then(resolve)
  }, 15))
  setTimeout(() => resolveStale({ repository: 'team/repo', items: [stalePr], hasNext: false }), 50)
  await firstReturn
  await secondSwitch
  assert.equal(headFetchCount, 2, 'expected both stale and fresh refreshCurrentBranchPr requests')
  assert.ok(view.find({ text: /当前分支 PR #22/ }), 'stale refresh response must not overwrite fresh PR #22')
  assert.equal(view.find({ text: /当前分支 PR #11/ }), null, 'stale PR #11 must be ignored')
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})
