import {
  Badge, Button, Card, Checkbox, CodeView, Collapsible, EmptyState, Input, KeyValue,
  List, ListItem, Markdown, plugin, read, Row, Select, Separator, set, Spinner, Stack, Text, Textarea
} from 'orca'
import { states, type State } from '../protocol'
import * as S from './state'

function splitCsv(text: string): string[] | undefined {
  const arr = text.split(',').map(v => v.trim()).filter(Boolean)
  return arr.length ? arr : undefined
}

async function submitCreatePull() {
  const repo = read(S.repository) || read(S.requested)
  if (!repo) return
  const res = await S.withBusy(
    () => plugin.request('gitee.pulls.create', S.cleanInput({
      repository: repo,
      title: read(S.prTitle).trim(),
      head: read(S.prHead).trim(),
      base: read(S.prBase).trim() || read(S.defaultBranch) || 'master',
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
  if (res) {
    set(S.creatingPull, false)
    await S.loadPulls()
    await S.openPullDetail(res.pull.prNumber)
  }
}

async function submitPrComment(number: number) {
  const repo = read(S.repository) || read(S.requested)
  const body = read(S.commentDraft).trim()
  if (!repo || !body) return
  const res = await S.withBusy(
    () => plugin.request('gitee.pulls.comment.create', { repository: repo, number, body }),
    '已发表 PR 评论。'
  )
  if (res) {
    set(S.commentDraft, '')
    await S.openPullDetail(number)
  }
}

async function toggleResolveComment(prNumber: number, commentId: number, resolved: boolean) {
  const repo = read(S.repository) || read(S.requested)
  if (!repo) return
  const res = await S.withBusy(
    () => plugin.request('gitee.pulls.comment.resolve', { repository: repo, commentId, resolved }),
    resolved ? '已标记为已解决。' : '已取消解决标记。'
  )
  if (res) await S.openPullDetail(prNumber)
}

async function reviewOrTestPull(number: number, kind: 'review' | 'test') {
  const repo = read(S.repository) || read(S.requested)
  if (!repo) return
  const res = await S.withBusy(
    () => plugin.request(kind === 'review' ? 'gitee.pulls.review' : 'gitee.pulls.test', { repository: repo, number }),
    kind === 'review' ? '已标记审查通过。' : '已标记测试通过。'
  )
  if (res) await S.openPullDetail(number)
}

async function setPullStateAction(number: number, state: 'open' | 'closed') {
  const repo = read(S.repository) || read(S.requested)
  if (!repo) return
  const res = await S.withBusy(
    () => plugin.request('gitee.pulls.update', { repository: repo, number, state }),
    state === 'closed' ? '已关闭 Pull Request。' : '已重新打开 Pull Request。'
  )
  if (res) {
    await S.openPullDetail(number)
    void S.loadPulls()
  }
}

async function mergePullAction(number: number) {
  const repo = read(S.repository) || read(S.requested)
  if (!repo) return
  const res = await S.withBusy(
    () => plugin.request('gitee.pulls.merge', {
      repository: repo,
      number,
      mergeMethod: read(S.mergeMethod),
      pruneSourceBranch: read(S.mergePrune),
      closeRelatedIssue: read(S.mergeCloseIssue)
    }),
    'Pull Request 已合并。'
  )
  if (res) {
    await S.openPullDetail(number)
    void S.loadPulls()
  }
}

async function createReviewWorktree(number: number, launchAgent: boolean) {
  const repo = read(S.repository) || read(S.requested)
  if (!repo) return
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
        <Row gap="xs">
          <Input label="源分支（head）" value={read(S.prHead)} placeholder="feat/my-branch"
            onChange={v => set(S.prHead, v)} />
          <Input label="目标分支（base）" value={read(S.prBase)} placeholder="master"
            onChange={v => set(S.prBase, v)} />
        </Row>
        <Textarea label="说明（Markdown）" rows={5} value={read(S.prBody)}
          placeholder="变更背景、测试验证与注意事项" onChange={v => set(S.prBody, v)} />
        <Row gap="xs">
          <Input label="关联 Issue 编号" value={read(S.prIssue)} placeholder="可选，如 I6AB12"
            onChange={v => set(S.prIssue, v)} />
          <Input label="标签（逗号分隔）" value={read(S.prLabels)} placeholder="enhancement"
            onChange={v => set(S.prLabels, v)} />
        </Row>
        <Row gap="xs">
          <Input label="审查人（逗号分隔）" value={read(S.prAssignees)} placeholder="用户名"
            onChange={v => set(S.prAssignees, v)} />
          <Input label="测试人（逗号分隔）" value={read(S.prTesters)} placeholder="用户名"
            onChange={v => set(S.prTesters, v)} />
        </Row>
        <Checkbox label="草稿 PR（Draft）" checked={read(S.prDraft)} onChange={v => set(S.prDraft, v)} />
        <Checkbox label="合并后删除源分支" checked={read(S.prPrune)} onChange={v => set(S.prPrune, v)} />
        <Checkbox label="合并后关闭关联 Issue" checked={read(S.prCloseIssue)} onChange={v => set(S.prCloseIssue, v)} />
        <Row gap="xs">
          <Button size="sm" disabled={isBusy || !read(S.prTitle).trim() || !read(S.prHead).trim() || !read(S.prBase).trim()}
            onPress={() => void submitCreatePull()}>提交创建 PR</Button>
          <Button size="sm" variant="ghost" disabled={isBusy}
            onPress={() => set(S.creatingPull, false)}>取消</Button>
        </Row>
      </Stack>
    </Card>
  )
}

function checkTone(status: string, conclusion: string | null) {
  if (conclusion === 'success') return 'success' as const
  if (conclusion === 'failure' || conclusion === 'timed_out' || conclusion === 'cancelled') return 'danger' as const
  if (status === 'in_progress' || status === 'queued') return 'warning' as const
  return 'neutral' as const
}

function PullDetailView() {
  const detail = read(S.selectedPull)
  if (!detail) return null
  const { pull, files, commits, comments, linkedIssues, checks } = detail
  const isBusy = read(S.busy)
  const isOpen = pull.state === 'open'
  const hasDefaultAgent = Boolean(read(S.connectorSettings)?.defaultAgent)
  return (
    <Stack gap="sm">
      <Row justify="between" wrap>
        <Button size="sm" variant="ghost" onPress={() => set(S.selectedPull, null)}>返回列表</Button>
        <Row gap="xs">
          <Button size="sm" variant="outline" icon="branch" disabled={isBusy}
            onPress={() => void createReviewWorktree(pull.prNumber, false)}>评审工作区</Button>
          {hasDefaultAgent && (
            <Button size="sm" icon="agent" disabled={isBusy}
              onPress={() => void createReviewWorktree(pull.prNumber, true)}>Agent 评审</Button>
          )}
          <Button size="sm" variant="ghost" icon="open-external" onPress={() => S.openExternal(pull.url)}>Gitee</Button>
        </Row>
      </Row>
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
            { label: '分支流向', value: `${pull.headRef} -> ${pull.baseRef}`, code: true },
            { label: '作者', value: `@${pull.author}` },
            ...(pull.changedFiles !== null ? [{ label: '变更统计', value: `${pull.changedFiles} 文件 (+${pull.additions ?? 0} / -${pull.deletions ?? 0})` }] : []),
            ...(pull.assignees.length ? [{ label: '审查人', value: pull.assignees.map(a => `${a.accept ? '✓' : '·'}@${a.login}`).join(' ') }] : []),
            ...(pull.testers.length ? [{ label: '测试人', value: pull.testers.map(t => `${t.accept ? '✓' : '·'}@${t.login}`).join(' ') }] : [])
          ]} />
          <Separator />
          <Markdown content={pull.body ? pull.body.slice(0, 12000) : '*（无描述）*'} />
        </Stack>
      </Card>
      {isOpen && (
        <Card title="评审与合并操作">
          <Stack gap="xs">
            <Row gap="xs" wrap>
              <Button size="sm" variant="outline" icon="check" disabled={isBusy}
                onPress={() => void reviewOrTestPull(pull.prNumber, 'review')}>审查通过</Button>
              <Button size="sm" variant="outline" icon="check" disabled={isBusy}
                onPress={() => void reviewOrTestPull(pull.prNumber, 'test')}>测试通过</Button>
              <Button size="sm" variant="ghost" tone="danger" icon="close" disabled={isBusy}
                onPress={() => void setPullStateAction(pull.prNumber, 'closed')}>关闭 PR</Button>
            </Row>
            <Separator />
            <Select label="合并方式" value={read(S.mergeMethod)}
              options={[
                { value: 'merge', label: '标准合并（Merge）' },
                { value: 'squash', label: '扁平化合并（Squash）' },
                { value: 'rebase', label: '变基合并（Rebase）' }
              ]}
              onChange={v => set(S.mergeMethod, v as 'merge' | 'squash' | 'rebase')} />
            <Checkbox label="合并后删除源分支" checked={read(S.mergePrune)} onChange={v => set(S.mergePrune, v)} />
            <Checkbox label="合并后关闭关联 Issue" checked={read(S.mergeCloseIssue)} onChange={v => set(S.mergeCloseIssue, v)} />
            <Button size="sm" tone="success" icon="check" disabled={isBusy}
              onPress={() => void mergePullAction(pull.prNumber)}>合并 Pull Request</Button>
          </Stack>
        </Card>
      )}
      {!isOpen && !pull.merged && (
        <Button size="sm" variant="outline" disabled={isBusy}
          onPress={() => void setPullStateAction(pull.prNumber, 'open')}>重新打开 PR</Button>
      )}
      {checks.length > 0 && (
        <Collapsible title={`CI 检查项 (${checks.length})`} defaultOpen>
          <Stack gap="xs">
            {checks.map(c => (
              <Row key={String(c.id || c.name)} justify="between" align="center" wrap>
                <Text size="xs" weight="medium">{c.name}</Text>
                <Badge tone={checkTone(c.status, c.conclusion)}>{c.conclusion || c.status}</Badge>
              </Row>
            ))}
          </Stack>
        </Collapsible>
      )}
      {linkedIssues.length > 0 && (
        <Collapsible title={`关联 Issue (${linkedIssues.length})`}>
          <List label="关联 Issue">
            {linkedIssues.map(i => (
              <ListItem key={i.number} title={`#${i.number} ${i.title}`} description={i.state}
                onPress={() => { set(S.tab, 'issues'); void S.openIssueDetail(i.number) }} />
            ))}
          </List>
        </Collapsible>
      )}
      <Collapsible title={`变更文件 (${files.length})`}>
        <Stack gap="xs">
          {files.length === 0 ? <Text size="xs" muted>暂无变更文件信息。</Text> : files.slice(0, 30).map(f => (
            <Collapsible key={f.filename} title={`${f.filename} (+${f.additions}/-${f.deletions})`} description={f.status}>
              {f.patch ? <CodeView code={f.patch.slice(0, 10000)} language="diff" maxHeight="md" /> : <Text size="xs" muted>无文本 diff</Text>}
            </Collapsible>
          ))}
        </Stack>
      </Collapsible>
      <Collapsible title={`提交记录 (${commits.length})`}>
        <Stack gap="xs">
          {commits.length === 0 ? <Text size="xs" muted>暂无提交记录。</Text> : commits.slice(0, 30).map(c => (
            <Row key={c.sha} gap="xs" wrap>
              <Badge tone="neutral">{c.sha.slice(0, 7)}</Badge>
              <Text size="xs">{c.message.split('\n')[0]}</Text>
            </Row>
          ))}
        </Stack>
      </Collapsible>
      <Collapsible title={`评审与评论 (${comments.length})`} defaultOpen>
        <Stack gap="xs">
          {comments.length === 0 ? <Text size="xs" muted>暂无评论。</Text> : comments.map(c => (
            <Card key={String(c.id)} title={`@${c.author}${c.path ? ` · ${c.path}` : ''}`} description={c.createdAt}>
              <Stack gap="xs">
                {c.resolved !== null && (
                  <Row justify="between" align="center">
                    <Badge tone={c.resolved ? 'success' : 'warning'}>{c.resolved ? '已解决' : '待处理'}</Badge>
                    <Button size="xs" variant="ghost" disabled={isBusy}
                      onPress={() => void toggleResolveComment(pull.prNumber, c.id, !c.resolved)}>
                      {c.resolved ? '标为未解决' : '标为已解决'}
                    </Button>
                  </Row>
                )}
                <Markdown content={c.body.slice(0, 8000)} />
              </Stack>
            </Card>
          ))}
          <Textarea label="发表 PR 评论" rows={3} value={read(S.commentDraft)} placeholder="输入评审意见（支持 Markdown）..."
            onChange={v => set(S.commentDraft, v)} />
          <Button size="sm" disabled={isBusy || !read(S.commentDraft).trim()}
            onPress={() => void submitPrComment(pull.prNumber)}>发表评论</Button>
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
  return (
    <Stack gap="sm">
      <Row gap="xs" wrap align="end">
        <Select label="PR 状态" value={read(S.pullState)}
          options={states.pulls.map(v => ({ value: v, label: S.stateLabels[v] }))}
          onChange={v => { set(S.pullState, v as State); set(S.pullPage, 1); void S.loadPulls() }} />
        <Button size="sm" icon="add" disabled={!hasRepo} onPress={() => S.openCreatePrForm()}>新建 PR</Button>
      </Row>
      {read(S.loading) ? <Spinner label="加载 PR 列表中" /> : !hasRepo ? (
        <EmptyState title="未检测到 Gitee 仓库" description="请输入 owner/repo 或切换至本地 Gitee 工作区。" icon="branch" />
      ) : items.length === 0 ? (
        <EmptyState title="没有符合条件的 Pull Request" description="可调整状态筛选或点击上方新建 PR。" icon="branch" />
      ) : (
        <List label="PR 列表">
          {items.map(item => (
            <ListItem key={item.number} title={`#${item.number} ${item.title}`}
              description={`${S.stateLabels[item.state as State] ?? item.state}${item.draft ? ' · 草稿' : ''} · ${item.headRef} -> ${item.baseRef} · @${item.author}`}
              onPress={() => void S.openPullDetail(item.prNumber)} />
          ))}
        </List>
      )}
      {read(S.repository) && (
        <Row justify="between" align="center">
          <Button size="sm" disabled={page <= 1 || read(S.loading)}
            onPress={() => { set(S.pullPage, page - 1); void S.loadPulls() }}>上一页</Button>
          <Text size="xs">第 {page} 页</Text>
          <Button size="sm" disabled={!read(S.pullsHasNext) || read(S.loading)}
            onPress={() => { set(S.pullPage, page + 1); void S.loadPulls() }}>下一页</Button>
        </Row>
      )}
    </Stack>
  )
}
