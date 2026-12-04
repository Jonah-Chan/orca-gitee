import {
  Badge, Button, Callout, Card, Checkbox, CodeView, Collapsible, EmptyState, Input, KeyValue,
  List, ListItem, Markdown, plugin, read, RelativeTime, Row, Select, Separator, set, Spinner,
  Stack, Text, Textarea
} from 'orca'
import { states, type State } from '../protocol'
import * as S from './state'

function splitCsv(text: string): string[] | undefined {
  const arr = text.split(',').map(v => v.trim()).filter(Boolean)
  return arr.length ? arr : undefined
}

function parseTimestamp(iso: string): number | null {
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : null
}

function checkTone(status: string, conclusion: string | null) {
  if (conclusion === 'success') return 'success' as const
  if (conclusion === 'failure' || conclusion === 'timed_out' || conclusion === 'cancelled') return 'danger' as const
  if (status === 'in_progress' || status === 'queued') return 'warning' as const
  return 'neutral' as const
}

function normalizeLabels(text: string): string[] {
  return text.split(',').map(v => v.trim()).filter(Boolean)
}

function sameLabels(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

async function submitCreatePull() {
  const repo = read(S.repository) || read(S.requested)
  if (!repo) return
  const guard = S.captureWriteGuard(repo)
  S.markLocalMutation()
  const res = await S.withBusy(
    () => plugin.request('gitee.pulls.create', S.cleanInput({
      repository: repo,
      title: read(S.prTitle).trim(),
      head: read(S.prHead).trim(),
      base: read(S.prBase).trim(),
      body: read(S.prBody),
      issue: read(S.prIssue).trim() || undefined,
      labels: splitCsv(read(S.prLabels)),
      assignees: splitCsv(read(S.prAssignees)),
      testers: splitCsv(read(S.prTesters)),
      draft: read(S.prDraft),
      pruneSourceBranch: read(S.prPrune),
      closeRelatedIssue: read(S.prCloseIssue)
    })),
    'Pull Request 创建成功。'
  )
  if (res && S.isSameDetail(guard)) {
    set(S.creatingPull, false)
    await S.loadPulls()
    await S.refreshCurrentBranchPr()
    if (S.isSameContext(guard)) {
      await S.openPullDetail(res.pull.prNumber, { preserveNotice: true, repoOverride: res.repository })
    }
  }
}

async function submitEditPull(repo: string, number: number) {
  const guard = S.captureWriteGuard(repo)
  const current = read(S.selectedPull)
  const origLabels = current && current.pull.prNumber === number ? current.pull.labels.map(l => l.name) : []
  const nextLabels = normalizeLabels(read(S.editPrLabels))
  const labelsChanged = !sameLabels(nextLabels, origLabels)
  const clearLabels = labelsChanged && nextLabels.length === 0 && read(S.editPrClearLabels) ? true : undefined
  S.markLocalMutation()
  const res = await S.withBusy(
    () => plugin.request('gitee.pulls.update', S.cleanInput({
      repository: repo,
      number,
      title: read(S.editPrTitle).trim() || undefined,
      body: read(S.editPrBody),
      labels: labelsChanged ? nextLabels : undefined,
      clearLabels
    })),
    '已更新 Pull Request。'
  )
  if (res && S.isSameDetail(guard)) {
    set(S.editingPull, false)
    set(S.editPrClearLabels, false)
    await S.openPullDetail(number, { preserveNotice: true, repoOverride: repo })
    if (S.isSameContext(guard)) await S.loadPulls()
  }
}

async function toggleDraftAction(repo: string, number: number, draft: boolean) {
  const guard = S.captureWriteGuard(repo)
  S.markLocalMutation()
  const res = await S.withBusy(
    () => plugin.request('gitee.pulls.update', { repository: repo, number, draft }),
    draft ? '已转为草稿 PR。' : '已标记为可评审（Ready for Review）。'
  )
  if (res && S.isSameDetail(guard)) {
    await S.openPullDetail(number, { preserveNotice: true, repoOverride: repo })
    if (S.isSameContext(guard)) await S.refreshCurrentBranchPr()
  }
}

async function manageReviewersAction(repo: string, number: number, role: 'assignees' | 'testers', action: 'add' | 'remove', raw: string) {
  const users = splitCsv(raw)
  if (!users) return
  const guard = S.captureWriteGuard(repo)
  S.markLocalMutation()
  const res = await S.withBusy(
    () => plugin.request('gitee.pulls.reviewers', { repository: repo, number, role, action, users }),
    action === 'add' ? '已指派人员。' : '已移除人员。'
  )
  if (res && S.isSameDetail(guard)) {
    if (role === 'assignees') set(S.reviewerInput, '')
    else set(S.testerInput, '')
    await S.openPullDetail(number, { preserveNotice: true, repoOverride: repo })
  }
}

async function submitPrComment(repo: string, number: number) {
  const body = read(S.prCommentDraft).trim()
  if (!body) return
  const guard = S.captureWriteGuard(repo)
  S.markLocalMutation()
  const res = await S.withBusy(
    () => plugin.request('gitee.pulls.comment.create', { repository: repo, number, body }),
    '已发表 PR 评论。'
  )
  if (res && S.isSameDetail(guard)) {
    set(S.prCommentDraft, '')
    await S.openPullDetail(number, { preserveNotice: true, repoOverride: repo })
  }
}

async function submitEditPrComment(repo: string, prNumber: number, commentId: number) {
  const body = read(S.editingCommentDraft).trim()
  if (!body) return
  const guard = S.captureWriteGuard(repo)
  S.markLocalMutation()
  const res = await S.withBusy(
    () => plugin.request('gitee.pulls.comment.update', { repository: repo, commentId, body }),
    '已更新评论。'
  )
  if (res && S.isSameDetail(guard)) {
    set(S.editingCommentId, null)
    set(S.editingCommentDraft, '')
    await S.openPullDetail(prNumber, { preserveNotice: true, repoOverride: repo })
  }
}

async function deletePrCommentAction(repo: string, prNumber: number, commentId: number) {
  const guard = S.captureWriteGuard(repo)
  S.markLocalMutation()
  const res = await S.withBusy(
    () => plugin.request('gitee.pulls.comment.delete', { repository: repo, commentId }),
    '已删除评论。'
  )
  if (res && S.isSameDetail(guard)) await S.openPullDetail(prNumber, { preserveNotice: true, repoOverride: repo })
}

async function toggleResolveComment(repo: string, prNumber: number, commentId: number, resolved: boolean) {
  const guard = S.captureWriteGuard(repo)
  S.markLocalMutation()
  const res = await S.withBusy(
    () => plugin.request('gitee.pulls.comment.resolve', { repository: repo, commentId, resolved }),
    resolved ? '已标记为已解决。' : '已取消解决标记。'
  )
  if (res && S.isSameDetail(guard)) await S.openPullDetail(prNumber, { preserveNotice: true, repoOverride: repo })
}

async function reviewOrTestPull(repo: string, number: number, kind: 'review' | 'test') {
  const guard = S.captureWriteGuard(repo)
  S.markLocalMutation()
  const res = await S.withBusy(
    () => plugin.request(kind === 'review' ? 'gitee.pulls.review' : 'gitee.pulls.test', { repository: repo, number }),
    kind === 'review' ? '已标记审查通过。' : '已标记测试通过。'
  )
  if (res && S.isSameDetail(guard)) await S.openPullDetail(number, { preserveNotice: true, repoOverride: repo })
}

async function setPullStateAction(repo: string, number: number, state: 'open' | 'closed') {
  const guard = S.captureWriteGuard(repo)
  S.markLocalMutation()
  set(S.confirmAction, '')
  const res = await S.withBusy(
    () => plugin.request('gitee.pulls.update', { repository: repo, number, state }),
    state === 'closed' ? '已关闭 Pull Request。' : '已重新打开 Pull Request。'
  )
  if (res && S.isSameDetail(guard)) {
    await S.openPullDetail(number, { preserveNotice: true, repoOverride: repo })
    if (S.isSameContext(guard)) {
      await S.loadPulls()
      await S.refreshCurrentBranchPr()
    }
  }
}

async function mergePullAction(repo: string, number: number) {
  const guard = S.captureWriteGuard(repo)
  S.markLocalMutation()
  set(S.confirmAction, '')
  const res = await S.withBusy(async () => {
    const out = await plugin.request('gitee.pulls.merge', {
      repository: repo,
      number,
      mergeMethod: read(S.mergeMethod),
      pruneSourceBranch: read(S.mergePrune),
      closeRelatedIssue: read(S.mergeCloseIssue)
    })
    if (!out.merged) throw new Error(out.message || 'Pull Request 未能合并，请检查评审、测试或冲突状态。')
    return out
  }, 'Pull Request 已合并。')
  if (res && S.isSameDetail(guard)) {
    await S.openPullDetail(number, { preserveNotice: true, repoOverride: repo })
    if (S.isSameContext(guard)) {
      await S.loadPulls()
      await S.refreshCurrentBranchPr()
    }
  }
}

async function createReviewWorktree(repo: string, number: number, launchAgent: boolean) {
  await S.withBusy(
    () => plugin.request('gitee.workspace.reviewPull', { repository: repo, number, launchAgent }),
    launchAgent ? '已创建评审工作区并启动 Agent。' : '已创建 PR 评审工作区。'
  )
}

function PullCreateForm() {
  const isBusy = read(S.busy)
  return (
    <Card title="创建 Pull Request">
      <Stack gap="xs">
        <Input label="标题" value={read(S.prTitle)} placeholder="feat: 描述此次变更"
          onChange={v => set(S.prTitle, v)} />
        <Input label="源分支（head，跨 Fork 支持 owner/repo:branch）" value={read(S.prHead)} placeholder="feat/my-branch"
          onChange={v => set(S.prHead, v)} />
        <Input label="目标分支（base）" value={read(S.prBase)} placeholder="如 main 或 master"
          onChange={v => set(S.prBase, v)} />
        <Textarea label="说明（Markdown）" rows={5} value={read(S.prBody)}
          placeholder="变更背景、测试验证与注意事项" onChange={v => set(S.prBody, v)} />
        <Input label="关联 Issue 编号" value={read(S.prIssue)} placeholder="可选，如 I6AB12"
          onChange={v => set(S.prIssue, v)} />
        <Input label="标签（逗号分隔）" value={read(S.prLabels)} placeholder="enhancement"
          onChange={v => set(S.prLabels, v)} />
        <Input label="审查人（逗号分隔）" value={read(S.prAssignees)} placeholder="用户名"
          onChange={v => set(S.prAssignees, v)} />
        <Input label="测试人（逗号分隔）" value={read(S.prTesters)} placeholder="用户名"
          onChange={v => set(S.prTesters, v)} />
        <Checkbox label="草稿 PR（Draft）" checked={read(S.prDraft)} onChange={v => set(S.prDraft, v)} />
        <Checkbox label="合并后删除源分支" checked={read(S.prPrune)} onChange={v => set(S.prPrune, v)} />
        <Checkbox label="合并后关闭关联 Issue" checked={read(S.prCloseIssue)} onChange={v => set(S.prCloseIssue, v)} />
        <Row gap="xs" wrap>
          <Button size="sm" disabled={isBusy || !read(S.prTitle).trim() || !read(S.prHead).trim() || !read(S.prBase).trim()}
            onPress={() => submitCreatePull()}>提交创建 PR</Button>
          <Button size="sm" variant="ghost" disabled={isBusy}
            onPress={() => set(S.creatingPull, false)}>取消</Button>
        </Row>
      </Stack>
    </Card>
  )
}

function toggleDiffOpen(filename: string, nextOpen: boolean) {
  const cur = read(S.openDiffFiles)
  if (nextOpen) {
    if (!cur.includes(filename)) set(S.openDiffFiles, [...cur, filename])
  } else {
    set(S.openDiffFiles, cur.filter(f => f !== filename))
  }
}

function PullDetailView() {
  const detail = read(S.selectedPull)
  if (!detail) return null
  const { pull, files, commits, comments, linkedIssues, checks, sectionErrors } = detail
  const repo = detail.repository
  const isBusy = read(S.busy)
  const isOpen = pull.state === 'open'
  const isEditing = read(S.editingPull)
  const pendingConfirm = read(S.confirmAction)
  const expandedDiffs = read(S.openDiffFiles)
  const editCmtId = read(S.editingCommentId)
  const hasDefaultAgent = Boolean(read(S.connectorSettings)?.defaultAgent)
  const mergeBlocked = pull.draft || pull.mergeable === false
  const bodyTruncated = pull.body.length > 12000

  return (
    <Stack gap="sm">
      <Row justify="between" wrap gap="xs">
        <Button size="sm" variant="ghost" onPress={() => {
          S.bumpDetailGeneration()
          set(S.selectedPull, null)
          set(S.editingPull, false)
          set(S.confirmAction, '')
          if (read(S.pulls).length === 0 && read(S.requested)) return S.loadPulls()
        }}>返回列表</Button>
        <Row gap="xs" wrap>
          <Button size="sm" variant="outline" icon="edit" disabled={isBusy} onPress={() => {
            set(S.editPrTitle, pull.title)
            set(S.editPrBody, pull.body)
            set(S.editPrLabels, pull.labels.map(l => l.name).join(', '))
            set(S.editPrClearLabels, false)
            set(S.editingPull, !isEditing)
          }}>{isEditing ? '取消编辑' : '编辑'}</Button>
          <Button size="sm" variant="outline" icon="branch" disabled={isBusy}
            onPress={() => createReviewWorktree(repo, pull.prNumber, false)}>评审工作区</Button>
          {hasDefaultAgent && (
            <Button size="sm" icon="agent" disabled={isBusy}
              onPress={() => createReviewWorktree(repo, pull.prNumber, true)}>Agent 评审</Button>
          )}
          <Button size="sm" variant="ghost" icon="open-external" onPress={() => S.openExternal(pull.url)}>Gitee</Button>
        </Row>
      </Row>

      {sectionErrors && Object.keys(sectionErrors).length > 0 && (
        <Callout tone="warning" title="部分关联数据加载失败">
          {Object.entries(sectionErrors).map(([k, msg]) => `${k}: ${msg}`).join('；')}
        </Callout>
      )}

      {isEditing ? (
        <Card title={`编辑 PR #${pull.number}`}>
          <Stack gap="xs">
            <Input label="标题" value={read(S.editPrTitle)} onChange={v => set(S.editPrTitle, v)} />
            <Textarea label="说明（Markdown）" rows={5} value={read(S.editPrBody)} onChange={v => set(S.editPrBody, v)} />
            <Input label="标签（逗号分隔）" value={read(S.editPrLabels)} onChange={v => {
              set(S.editPrLabels, v)
              if (normalizeLabels(v).length > 0) set(S.editPrClearLabels, false)
            }} />
            {pull.labels.length > 0 && normalizeLabels(read(S.editPrLabels)).length === 0 && (
              <Checkbox label="确认清空全部标签" checked={read(S.editPrClearLabels)}
                onChange={v => set(S.editPrClearLabels, v)} />
            )}
            <Row gap="xs" wrap>
              <Button size="sm" disabled={isBusy || !read(S.editPrTitle).trim()}
                onPress={() => submitEditPull(repo, pull.prNumber)}>保存修改</Button>
              <Button size="sm" variant="ghost" disabled={isBusy} onPress={() => set(S.editingPull, false)}>取消</Button>
            </Row>
          </Stack>
        </Card>
      ) : (
        <Card title={`#${pull.number} ${pull.title}`}>
          <Stack gap="xs">
            <Row gap="xs" wrap>
              <Badge tone={pull.merged ? 'success' : isOpen ? 'accent' : 'neutral'}>
                {S.stateLabels[pull.state as State] ?? pull.state}
              </Badge>
              {pull.draft && <Badge tone="warning">草稿</Badge>}
              {pull.mergeable === true && isOpen && <Badge tone="success">可合并</Badge>}
              {pull.mergeable === false && isOpen && <Badge tone="danger">存在冲突</Badge>}
              {pull.labels.map(l => <Badge key={l.name}>{l.name}</Badge>)}
            </Row>
            <KeyValue items={[
              { label: '分支流向', value: `${pull.headRepo && pull.headRepo !== repo ? `${pull.headRepo}:` : ''}${pull.headRef} -> ${pull.baseRef}`, code: true },
              { label: '作者', value: `@${pull.author}` },
              ...(pull.changedFiles !== null ? [{ label: '变更统计', value: `${pull.changedFiles} 文件 (+${pull.additions ?? 0} / -${pull.deletions ?? 0})` }] : []),
              ...(pull.assignees.length ? [{ label: '审查人', value: pull.assignees.map(a => `${a.accept ? '✓' : '·'}@${a.login}`).join(' ') }] : []),
              ...(pull.testers.length ? [{ label: '测试人', value: pull.testers.map(t => `${t.accept ? '✓' : '·'}@${t.login}`).join(' ') }] : [])
            ]} />
            <Separator />
            <Markdown content={pull.body ? pull.body.slice(0, 12000) : '*（无描述）*'} />
            {bodyTruncated && <Text size="xs" muted>正文较长已截断，完整内容请在 Gitee 查看。</Text>}
          </Stack>
        </Card>
      )}

      {isOpen && (
        <Card title="评审、人员与合并操作">
          <Stack gap="xs">
            <Row gap="xs" wrap>
              <Button size="sm" variant="outline" icon="check" disabled={isBusy}
                onPress={() => reviewOrTestPull(repo, pull.prNumber, 'review')}>审查通过</Button>
              <Button size="sm" variant="outline" icon="check" disabled={isBusy}
                onPress={() => reviewOrTestPull(repo, pull.prNumber, 'test')}>测试通过</Button>
              <Button size="sm" variant="outline" disabled={isBusy}
                onPress={() => toggleDraftAction(repo, pull.prNumber, !pull.draft)}>
                {pull.draft ? '标记可评审' : '转为草稿'}
              </Button>
              {pendingConfirm === 'close-pr' ? (
                <Row gap="xs">
                  <Button size="sm" tone="danger" disabled={isBusy}
                    onPress={() => setPullStateAction(repo, pull.prNumber, 'closed')}>确认关闭 PR</Button>
                  <Button size="sm" variant="ghost" onPress={() => set(S.confirmAction, '')}>取消</Button>
                </Row>
              ) : (
                <Button size="sm" variant="ghost" tone="danger" icon="close" disabled={isBusy}
                  onPress={() => set(S.confirmAction, 'close-pr')}>关闭 PR</Button>
              )}
            </Row>
            <Collapsible title="指派审查人 / 测试人">
              <Stack gap="xs">
                <Input label="审查人用户名（逗号分隔）" value={read(S.reviewerInput)} placeholder="alice, bob"
                  onChange={v => set(S.reviewerInput, v)} />
                <Row gap="xs" wrap>
                  <Button size="xs" variant="outline" disabled={isBusy || !read(S.reviewerInput).trim()}
                    onPress={() => manageReviewersAction(repo, pull.prNumber, 'assignees', 'add', read(S.reviewerInput))}>添加审查人</Button>
                  <Button size="xs" variant="ghost" disabled={isBusy || !read(S.reviewerInput).trim()}
                    onPress={() => manageReviewersAction(repo, pull.prNumber, 'assignees', 'remove', read(S.reviewerInput))}>移除审查人</Button>
                </Row>
                <Input label="测试人用户名（逗号分隔）" value={read(S.testerInput)} placeholder="qa1"
                  onChange={v => set(S.testerInput, v)} />
                <Row gap="xs" wrap>
                  <Button size="xs" variant="outline" disabled={isBusy || !read(S.testerInput).trim()}
                    onPress={() => manageReviewersAction(repo, pull.prNumber, 'testers', 'add', read(S.testerInput))}>添加测试人</Button>
                  <Button size="xs" variant="ghost" disabled={isBusy || !read(S.testerInput).trim()}
                    onPress={() => manageReviewersAction(repo, pull.prNumber, 'testers', 'remove', read(S.testerInput))}>移除测试人</Button>
                </Row>
              </Stack>
            </Collapsible>
            <Separator />
            {mergeBlocked && (
              <Callout tone="warning">
                {pull.draft ? '草稿 PR 不可合并，请先点击「标记可评审」。' : '当前 PR 存在合并冲突，请先在本地解决冲突后再合并。'}
              </Callout>
            )}
            <Select label="合并方式" value={read(S.mergeMethod)}
              options={[
                { value: 'merge', label: '标准合并（Merge）' },
                { value: 'squash', label: '扁平化合并（Squash）' },
                { value: 'rebase', label: '变基合并（Rebase）' }
              ]}
              onChange={v => set(S.mergeMethod, v as 'merge' | 'squash' | 'rebase')} />
            <Checkbox label="合并后删除源分支" checked={read(S.mergePrune)} onChange={v => set(S.mergePrune, v)} />
            <Checkbox label="合并后关闭关联 Issue" checked={read(S.mergeCloseIssue)} onChange={v => set(S.mergeCloseIssue, v)} />
            {pendingConfirm === 'merge-pr' ? (
              <Row gap="xs" wrap>
                <Button size="sm" tone="success" icon="check" disabled={isBusy || mergeBlocked}
                  onPress={() => mergePullAction(repo, pull.prNumber)}>确认合并 PR</Button>
                <Button size="sm" variant="ghost" onPress={() => set(S.confirmAction, '')}>取消</Button>
              </Row>
            ) : (
              <Button size="sm" tone="success" icon="check" disabled={isBusy || mergeBlocked}
                onPress={() => set(S.confirmAction, 'merge-pr')}>合并 Pull Request</Button>
            )}
          </Stack>
        </Card>
      )}

      {!isOpen && !pull.merged && (
        <Button size="sm" variant="outline" disabled={isBusy}
          onPress={() => setPullStateAction(repo, pull.prNumber, 'open')}>重新打开 PR</Button>
      )}

      {checks.length > 0 && (
        <Collapsible title={`CI 检查项 (${checks.length})`} defaultOpen>
          <Stack gap="xs">
            {checks.map(c => (
              <Stack key={String(c.id || c.name)} gap="none">
                <Row justify="between" align="center" wrap gap="xs">
                  <Text size="xs" weight="medium">{c.name}</Text>
                  <Row gap="xs" align="center">
                    <Badge tone={checkTone(c.status, c.conclusion)}>{c.conclusion || c.status}</Badge>
                    {c.detailsUrl && (
                      <Button size="xs" variant="ghost" icon="open-external"
                        onPress={() => S.openExternal(c.detailsUrl!)}>详情</Button>
                    )}
                  </Row>
                </Row>
                {c.summary && <Text size="xs" muted>{c.summary.slice(0, 200)}</Text>}
              </Stack>
            ))}
          </Stack>
        </Collapsible>
      )}

      {linkedIssues.length > 0 && (
        <Collapsible title={`关联 Issue (${linkedIssues.length}${detail.linkedIssuesHasNext ? '+' : ''})`}>
          <List label="关联 Issue">
            {linkedIssues.map(i => (
              <ListItem key={i.number} title={`#${i.number} ${i.title}`} description={i.state}
                onPress={() => { set(S.tab, 'issues'); return S.openIssueDetail(i.number, { repoOverride: repo }) }} />
            ))}
          </List>
        </Collapsible>
      )}

      <Collapsible title={`变更文件 (${files.length})`}>
        <Stack gap="xs">
          {files.length === 0 ? <Text size="xs" muted>暂无变更文件信息。</Text> : files.slice(0, 30).map(f => {
            const isExpanded = expandedDiffs.includes(f.filename)
            return (
              <Collapsible key={f.filename} title={`${f.filename} (+${f.additions}/-${f.deletions})`}
                description={f.status} open={isExpanded} onChange={next => toggleDiffOpen(f.filename, next)}>
                {isExpanded && (
                  f.patch ? (
                    <Stack gap="xs">
                      <CodeView code={f.patch.slice(0, 8000)} language="diff" maxHeight="md" />
                      {f.patch.length > 8000 && <Text size="xs" muted>Diff 过长已截断，完整差异请在 Gitee 查看。</Text>}
                    </Stack>
                  ) : <Text size="xs" muted>无文本 diff</Text>
                )}
              </Collapsible>
            )
          })}
          {files.length > 30 && <Text size="xs" muted>{`仅展示前 30 / ${files.length} 个变更文件，其余请在 Gitee 查看。`}</Text>}
        </Stack>
      </Collapsible>

      <Collapsible title={`提交记录 (${commits.length})`}>
        <Stack gap="xs">
          {commits.length === 0 ? <Text size="xs" muted>暂无提交记录。</Text> : (
            <List label="提交列表">
              {commits.slice(0, 30).map(c => (
                <ListItem key={c.sha} title={`${c.sha.slice(0, 7)} ${c.message.split('\n')[0]}`}
                  description={c.author} icon="code"
                  onPress={c.url ? () => S.openExternal(c.url!) : undefined} />
              ))}
            </List>
          )}
          {commits.length > 30 && <Text size="xs" muted>{`仅展示前 30 / ${commits.length} 条提交。`}</Text>}
        </Stack>
      </Collapsible>

      <Collapsible title={`评审与评论 (${comments.length}${detail.commentsHasNext ? '+' : ''})`} defaultOpen>
        <Stack gap="xs">
          {comments.length === 0 ? <Text size="xs" muted>暂无评论。</Text> : comments.map(c => {
            const ts = parseTimestamp(c.createdAt)
            const location = c.path ? `${c.path}${c.position !== null ? `:${c.position}` : ''}` : ''
            return (
              <Card key={String(c.id)} title={`@${c.author}${location ? ` · ${location}` : ''}`}>
                <Stack gap="xs">
                  <Row justify="between" align="center" wrap gap="xs">
                    <Row gap="xs" align="center">
                      {ts ? <RelativeTime at={ts} format="short" muted /> : <Text size="xs" muted>{c.createdAt}</Text>}
                      {c.resolved !== null && (
                        <Badge tone={c.resolved ? 'success' : 'warning'}>{c.resolved ? '已解决' : '待处理'}</Badge>
                      )}
                    </Row>
                    <Row gap="xs" wrap>
                      {c.resolved !== null && (
                        <Button size="xs" variant="ghost" disabled={isBusy}
                          onPress={() => toggleResolveComment(repo, pull.prNumber, c.id, !c.resolved)}>
                          {c.resolved ? '标为未解决' : '标为已解决'}
                        </Button>
                      )}
                      <Button size="xs" variant="ghost" disabled={isBusy} onPress={() => {
                        set(S.editingCommentId, c.id)
                        set(S.editingCommentDraft, c.body)
                      }}>编辑</Button>
                      <Button size="xs" variant="ghost" tone="danger" disabled={isBusy}
                        onPress={() => deletePrCommentAction(repo, pull.prNumber, c.id)}>删除</Button>
                    </Row>
                  </Row>
                  {editCmtId === c.id ? (
                    <Stack gap="xs">
                      <Textarea label="编辑 PR 评论" rows={3} value={read(S.editingCommentDraft)}
                        onChange={v => set(S.editingCommentDraft, v)}
                        onSubmit={() => void submitEditPrComment(repo, pull.prNumber, c.id)} />
                      <Row gap="xs">
                        <Button size="xs" disabled={isBusy || !read(S.editingCommentDraft).trim()}
                          onPress={() => submitEditPrComment(repo, pull.prNumber, c.id)}>保存</Button>
                        <Button size="xs" variant="ghost" onPress={() => set(S.editingCommentId, null)}>取消</Button>
                      </Row>
                    </Stack>
                  ) : (
                    <Markdown content={c.body.slice(0, 6000)} />
                  )}
                </Stack>
              </Card>
            )
          })}
          {detail.commentsHasNext && <Text size="xs" muted>评论较多，仅显示最新一页，完整评审请在 Gitee 查看。</Text>}
          <Textarea label="发表 PR 评论" rows={3} value={read(S.prCommentDraft)} placeholder="输入评审意见（Cmd+Enter 发送）..."
            onChange={v => set(S.prCommentDraft, v)}
            onSubmit={() => void submitPrComment(repo, pull.prNumber)} />
          <Button size="sm" disabled={isBusy || !read(S.prCommentDraft).trim()}
            onPress={() => submitPrComment(repo, pull.prNumber)}>发表评论</Button>
        </Stack>
      </Collapsible>
    </Stack>
  )
}

export function PullsTabView() {
  if (read(S.creatingPull)) return <PullCreateForm />
  if (read(S.selectedPull)) return <PullDetailView />
  const items = read(S.pulls)
  const page = read(S.pullPage)
  const hasRepo = Boolean(read(S.requested))
  const isBusy = read(S.busy)
  return (
    <Stack gap="sm">
      <Row gap="xs" wrap align="end">
        <Select label="PR 状态" value={read(S.pullState)}
          options={states.pulls.map(v => ({ value: v, label: S.stateLabels[v] }))}
          onChange={v => { set(S.pullState, v as State); set(S.pullPage, 1); void S.loadPulls() }} />
        <Button size="sm" icon="add" disabled={!hasRepo} onPress={() => S.openCreatePrForm()}>新建 PR</Button>
      </Row>
      <Row gap="xs" align="end" wrap>
        <Input label="按作者筛选" value={read(S.pullAuthor)} placeholder="可选：Gitee 用户名"
          onChange={v => set(S.pullAuthor, v)}
          onSubmit={() => { set(S.pullPage, 1); void S.loadPulls() }} />
        <Button size="sm" variant="outline" disabled={!hasRepo} onPress={() => { set(S.pullPage, 1); return S.loadPulls() }}>筛选</Button>
        {read(S.pullAuthor) && (
          <Button size="sm" variant="ghost" onPress={() => { set(S.pullAuthor, ''); set(S.pullPage, 1); return S.loadPulls() }}>清空</Button>
        )}
      </Row>
      {read(S.loading) || isBusy ? <Spinner label={isBusy ? '加载 PR 详情中' : '加载 PR 列表中'} /> : !hasRepo ? (
        <EmptyState title="未检测到 Gitee 仓库" description="请输入 owner/repo 或切换至本地 Gitee 工作区。" icon="branch" />
      ) : items.length === 0 ? (
        <EmptyState title="没有符合条件的 Pull Request" description="可调整状态筛选或点击上方新建 PR。" icon="branch" />
      ) : (
        <List label="PR 列表">
          {items.map(item => (
            <ListItem key={item.number} title={`#${item.number} ${item.title}`}
              description={`${S.stateLabels[item.state as State] ?? item.state}${item.draft ? ' · 草稿' : ''} · ${item.headRef} -> ${item.baseRef} · @${item.author}`}
              onPress={() => S.openPullDetail(item.prNumber)} />
          ))}
        </List>
      )}
      {read(S.repository) && (
        <Row justify="between" align="center">
          <Button size="sm" disabled={page <= 1 || read(S.loading)}
            onPress={() => { set(S.pullPage, page - 1); return S.loadPulls() }}>上一页</Button>
          <Text size="xs">{`第 ${page} 页`}</Text>
          <Button size="sm" disabled={!read(S.pullsHasNext) || read(S.loading)}
            onPress={() => { set(S.pullPage, page + 1); return S.loadPulls() }}>下一页</Button>
        </Row>
      )}
    </Stack>
  )
}
