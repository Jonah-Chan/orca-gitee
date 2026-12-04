import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'

const samplePr = {
  number: '18', prNumber: 18, title: '全功能连接器', state: 'open', draft: false,
  mergeable: true, merged: false, author: 'alice', headRef: 'feat/x', headSha: 'abc1234',
  baseRef: 'master', baseSha: 'def5678', labels: [{ name: 'feat', color: '00f' }],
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

test('browses PRs, creates a PR from current branch, reviews, comments and merges', async () => {
  const actions: string[] = []
  const host = mockHost({
    requests: {
      'gitee.workspace.context': () => ({
        repository: 'team/repo', hasToken: true, currentBranch: 'feat/new', defaultBranch: 'master',
        headSubject: 'feat: new', user: { id: 1, login: 'alice', name: 'Alice', email: '', url: 'https://gitee.com/alice' },
        currentBranchPr: null
      }),
      'gitee.pulls.list': () => ({ repository: 'team/repo', items: [samplePr], hasNext: true }),
      'gitee.pulls.create': input => {
        actions.push(`create:${input.title}:${input.head}->${input.base}`)
        return { repository: 'team/repo', pull: { ...samplePr, body: input.body || '', canMergeCheck: true, pruneBranch: false, closeRelatedIssue: false, commitsCount: 1, changedFiles: 1, additions: 3, deletions: 1, commentsCount: 0 } }
      },
      'gitee.pulls.detail': () => ({
        repository: 'team/repo',
        pull: { ...samplePr, body: '详细变更说明', canMergeCheck: true, pruneBranch: false, closeRelatedIssue: false, commitsCount: 1, changedFiles: 1, additions: 3, deletions: 1, commentsCount: 1 },
        files: [{ filename: 'src/a.ts', status: 'modified', additions: 3, deletions: 1, patch: '@@ -1 +1 @@\n+ok' }],
        commits: [{ sha: 'abc1234', message: 'feat: init', author: 'alice', date: '2026-12-04' }],
        comments: [{ id: 5, body: '请检查', author: 'bob', commentType: 'diff_comment', path: 'src/a.ts', position: 2, commitId: 'abc1234', resolved: false, createdAt: '2026-12-04', updatedAt: '2026-12-04' }],
        linkedIssues: [],
        checks: [{ id: 1, name: 'CI', status: 'completed', conclusion: 'success', startedAt: null, completedAt: null, detailsUrl: null, summary: '' }]
      }),
      'gitee.pulls.review': () => { actions.push('review'); return { repository: 'team/repo', number: 18, reviewed: true } },
      'gitee.pulls.test': () => { actions.push('test'); return { repository: 'team/repo', number: 18, tested: true } },
      'gitee.pulls.comment.create': input => { actions.push(`comment:${input.body}`); return { repository: 'team/repo', number: 18, comment: { id: 6, body: input.body, author: 'alice', commentType: 'pr_comment', path: null, position: null, commitId: null, resolved: null, createdAt: '', updatedAt: '' } } },
      'gitee.pulls.merge': input => { actions.push(`merge:${input.mergeMethod}`); return { repository: 'team/repo', number: 18, merged: true, sha: '999', message: 'ok' } }
    }
  })

  const view = await mount(panel, { host })
  await view.emit('workspace.changed', { context: null })
  assert.ok(view.find({ text: '为当前分支创建 PR' }))
  await view.press({ text: '为当前分支创建 PR' })
  assert.equal(view.valueOf({ label: '源分支（head）' }), 'feat/new')
  await view.type({ label: '说明（Markdown）' }, '完整实现')
  await view.press({ text: '提交创建 PR' })
  assert.ok(actions.includes('create:feat: new:feat/new->master'))

  await view.press({ text: '审查通过' })
  await view.press({ text: '测试通过' })
  await view.type({ label: '发表 PR 评论' }, 'LGTM')
  await view.press({ text: '发表评论' })
  await view.select({ label: '合并方式' }, 'squash')
  await view.press({ text: '合并 Pull Request' })
  assert.deepEqual(actions.slice(1), ['review', 'test', 'comment:LGTM', 'merge:squash'])
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('manages issues, creates worktree, updates token and handles worker navigation events', async () => {
  const calls: string[] = []
  const host = mockHost({
    requests: {
      'gitee.workspace.context': () => ({
        repository: 'team/repo', hasToken: false, currentBranch: 'master', defaultBranch: 'master',
        bridge: { active: true, stateDir: '~/.orca/gitee', socketPath: '~/.orca/gitee/bridge.sock', cliPath: '~/.orca/bin/orca-gitee', mcpLauncherPath: '~/.orca/gitee/mcp-launcher.mjs', toolCount: 39 }
      }),
      'gitee.pulls.list': () => ({ repository: 'team/repo', items: [], hasNext: false }),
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
      'gitee.issues.update': input => { calls.push(`issue.update:${input.state}`); return { repository: 'team/repo', issue: { ...sampleIssue, state: input.state || 'closed', body: '', branch: null, milestone: null, collaborators: [] } } },
      'gitee.workspace.createFromIssue': input => { calls.push(`ws:${input.number}`); return { workspaceId: 'ws-1', branchName: 'gitee-issue-i7a' } },
      'gitee.token': input => { calls.push(`token:${Boolean(input.token)}`); return { hasToken: Boolean(input.token) } },
      'gitee.auth.status': () => ({ hasToken: true, user: { id: 1, login: 'jonah', name: 'Jonah', email: '', url: 'https://gitee.com/jonah' } })
    }
  })
  const view = await mount(panel, { host })
  await view.emit('workspace.changed', { context: null })
  await view.select({ label: 'Gitee 功能视图' }, 'issues')
  assert.ok(view.find({ label: '#I7A 支持创建 PR' }))

  await view.press({ text: '新建 Issue' })
  await view.type({ label: '标题' }, '新增 CLI 命令')
  await view.press({ text: '提交创建 Issue' })
  await view.select({ label: '变更状态' }, 'closed')
  await view.press({ text: '更新状态' })
  await view.press({ text: '创建工作区' })

  await view.select({ label: 'Gitee 功能视图' }, 'connect')
  await view.type({ label: '私人令牌（PAT）' }, 'secret-token')
  await view.press({ text: '保存令牌' })
  assert.equal(view.valueOf({ label: '私人令牌（PAT）' }), '')
  assert.ok(view.find({ text: /@jonah/ }), `expected @jonah in panel, summary=${JSON.stringify(view.summary())}`)

  // Worker navigate event jumps straight into Create PR form
  await view.post('gitee.navigate', { view: 'create-pr' })
  assert.ok(view.find({ text: '提交创建 PR' }))
  assert.deepEqual(calls, ['issue.create:新增 CLI 命令', 'issue.update:closed', 'ws:I7A', 'token:true'])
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
