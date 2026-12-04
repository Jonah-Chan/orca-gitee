import {
  Badge, Button, Card, Collapsible, EmptyState, Input, KeyValue, List, ListItem,
  Markdown, plugin, read, Row, Select, Separator, set, Spinner, Stack, Text, Textarea
} from 'orca'
import { states, type State } from '../protocol'
import * as S from './state'

function splitCsv(text: string): string[] | undefined {
  const arr = text.split(',').map(v => v.trim()).filter(Boolean)
  return arr.length ? arr : undefined
}

async function submitCreateIssue() {
  const repo = read(S.repository) || read(S.requested)
  if (!repo) return
  const res = await S.withBusy(
    () => plugin.request('gitee.issues.create', S.cleanInput({
      repository: repo,
      title: read(S.newIssueTitle).trim(),
      body: read(S.newIssueBody),
      labels: splitCsv(read(S.newIssueLabels)),
      assignee: read(S.newIssueAssignee).trim() || undefined,
      issueType: read(S.newIssueType).trim() || undefined
    })),
    '已创建 Issue。'
  )
  if (res) {
    set(S.creatingIssue, false)
    set(S.newIssueTitle, '')
    set(S.newIssueBody, '')
    set(S.newIssueLabels, '')
    set(S.newIssueAssignee, '')
    set(S.newIssueType, '')
    await S.loadIssues()
    await S.openIssueDetail(res.issue.number)
  }
}

async function submitIssueComment(number: string) {
  const repo = read(S.repository) || read(S.requested)
  const body = read(S.commentDraft).trim()
  if (!repo || !body) return
  const res = await S.withBusy(
    () => plugin.request('gitee.issues.comment.create', { repository: repo, number, body }),
    '已发表评论。'
  )
  if (res) {
    set(S.commentDraft, '')
    await S.openIssueDetail(number)
  }
}

async function updateIssueStateAction(number: string) {
  const repo = read(S.repository) || read(S.requested)
  if (!repo) return
  const res = await S.withBusy(
    () => plugin.request('gitee.issues.update', { repository: repo, number, state: read(S.editIssueState) }),
    '已更新 Issue 状态。'
  )
  if (res) {
    await S.openIssueDetail(number)
    void S.loadIssues()
  }
}

async function createWorktreeForIssue(number: string, launchAgent: boolean) {
  const repo = read(S.repository) || read(S.requested)
  if (!repo) return
  await S.withBusy(
    () => plugin.request('gitee.workspace.createFromIssue', { repository: repo, number, launchAgent }),
    launchAgent ? '已创建工作区并启动 Agent。' : '已为该 Issue 创建新工作区。'
  )
}

function IssueCreateForm() {
  const isBusy = read(S.busy)
  return (
    <Card title="新建 Issue">
      <Stack gap="xs">
        <Input label="标题" value={read(S.newIssueTitle)} placeholder="简要描述问题或需求"
          onChange={v => set(S.newIssueTitle, v)} />
        <Textarea label="详细描述（Markdown）" rows={5} value={read(S.newIssueBody)}
          placeholder="支持 Markdown 语法" onChange={v => set(S.newIssueBody, v)} />
        <Row gap="xs">
          <Input label="标签（逗号分隔）" value={read(S.newIssueLabels)} placeholder="bug, enhancement"
            onChange={v => set(S.newIssueLabels, v)} />
          <Input label="负责人" value={read(S.newIssueAssignee)} placeholder="Gitee 用户名"
            onChange={v => set(S.newIssueAssignee, v)} />
        </Row>
        <Input label="任务类型" value={read(S.newIssueType)} placeholder="可选：缺陷 / 需求 / 任务"
          onChange={v => set(S.newIssueType, v)} />
        <Row gap="xs">
          <Button size="sm" disabled={isBusy || !read(S.newIssueTitle).trim()}
            onPress={() => void submitCreateIssue()}>提交创建 Issue</Button>
          <Button size="sm" variant="ghost" disabled={isBusy}
            onPress={() => set(S.creatingIssue, false)}>取消</Button>
        </Row>
      </Stack>
    </Card>
  )
}

function IssueDetailView() {
  const detail = read(S.selectedIssue)
  if (!detail) return null
  const { issue, comments, linkedPulls } = detail
  const isBusy = read(S.busy)
  const hasDefaultAgent = Boolean(read(S.connectorSettings)?.defaultAgent)
  return (
    <Stack gap="sm">
      <Row justify="between" wrap>
        <Button size="sm" variant="ghost" onPress={() => set(S.selectedIssue, null)}>返回列表</Button>
        <Row gap="xs">
          <Button size="sm" variant="outline" icon="branch" disabled={isBusy}
            onPress={() => void createWorktreeForIssue(issue.number, false)}>创建工作区</Button>
          {hasDefaultAgent && (
            <Button size="sm" icon="agent" disabled={isBusy}
              onPress={() => void createWorktreeForIssue(issue.number, true)}>启动 Agent</Button>
          )}
          <Button size="sm" variant="ghost" icon="open-external" onPress={() => S.openExternal(issue.url)}>Gitee</Button>
        </Row>
      </Row>
      <Card title={`#${issue.number} ${issue.title}`}>
        <Stack gap="xs">
          <Row gap="xs" wrap>
            <Badge tone={issue.state === 'open' ? 'accent' : issue.state === 'closed' ? 'success' : 'warning'}>
              {S.stateLabels[issue.state as State] ?? issue.state}
            </Badge>
            {issue.labels.map(l => <Badge key={l.name}>{l.name}</Badge>)}
          </Row>
          <KeyValue items={[
            { label: '作者', value: `@${issue.author}` },
            { label: '负责人', value: issue.assignee ? `@${issue.assignee}` : '未指派' },
            ...(issue.issueType ? [{ label: '类型', value: issue.issueType }] : []),
            ...(issue.branch ? [{ label: '关联分支', value: issue.branch, code: true }] : [])
          ]} />
          <Row gap="xs" align="end">
            <Select label="变更状态" value={read(S.editIssueState)}
              options={[{ value: 'open', label: '待处理' }, { value: 'progressing', label: '处理中' }, { value: 'closed', label: '已关闭' }]}
              onChange={v => set(S.editIssueState, v)} />
            <Button size="sm" disabled={isBusy} onPress={() => void updateIssueStateAction(issue.number)}>更新状态</Button>
          </Row>
          <Separator />
          <Markdown content={issue.body ? issue.body.slice(0, 12000) : '*（无描述）*'} />
        </Stack>
      </Card>
      {linkedPulls.length > 0 && (
        <Collapsible title={`关联 PR (${linkedPulls.length})`} defaultOpen>
          <List label="关联 PR">
            {linkedPulls.map(p => (
              <ListItem key={String(p.number)} title={`#${p.number} ${p.title}`} description={p.state}
                icon="branch" onPress={() => { set(S.tab, 'pulls'); void S.openPullDetail(p.number) }} />
            ))}
          </List>
        </Collapsible>
      )}
      <Collapsible title={`评论 (${comments.length})`} defaultOpen>
        <Stack gap="xs">
          {comments.length === 0 ? <Text size="xs" muted>暂无评论。</Text> : comments.map(c => (
            <Card key={String(c.id)} title={`@${c.author}`} description={c.createdAt}>
              <Markdown content={c.body.slice(0, 8000)} />
            </Card>
          ))}
          <Textarea label="发表评论" rows={3} value={read(S.commentDraft)} placeholder="输入 Markdown 评论..."
            onChange={v => set(S.commentDraft, v)} />
          <Button size="sm" disabled={isBusy || !read(S.commentDraft).trim()}
            onPress={() => void submitIssueComment(issue.number)}>发表评论</Button>
        </Stack>
      </Collapsible>
    </Stack>
  )
}

export function IssuesTabView() {
  if (read(S.creatingIssue)) return <IssueCreateForm />
  if (read(S.selectedIssue)) return <IssueDetailView />
  const items = read(S.issues)
  const page = read(S.issuePage)
  const hasRepo = Boolean(read(S.requested))
  return (
    <Stack gap="sm">
      <Row gap="xs" wrap align="end">
        <Select label="Issue 状态" value={read(S.issueState)}
          options={states.issues.map(v => ({ value: v, label: S.stateLabels[v] }))}
          onChange={v => { set(S.issueState, v as State); set(S.issuePage, 1); void S.loadIssues() }} />
        <Input label="搜索" type="search" value={read(S.issueQuery)} placeholder="按关键词筛选"
          onChange={v => set(S.issueQuery, v)}
          onSubmit={() => { set(S.issuePage, 1); void S.loadIssues() }} />
        <Button size="sm" icon="add" disabled={!hasRepo} onPress={() => set(S.creatingIssue, true)}>新建 Issue</Button>
      </Row>
      {read(S.loading) ? <Spinner label="加载 Issue 列表中" /> : !hasRepo ? (
        <EmptyState title="未检测到 Gitee 仓库" description="请输入 owner/repo 或切换至本地 Gitee 工作区。" icon="branch" />
      ) : items.length === 0 ? (
        <EmptyState title="没有符合条件的 Issue" description="可调整状态筛选或点击上方新建 Issue。" icon="info" />
      ) : (
        <List label="Issue 列表">
          {items.map(item => (
            <ListItem key={item.number} title={`#${item.number} ${item.title}`}
              description={`${S.stateLabels[item.state as State] ?? item.state} · @${item.author}${item.labels.length ? ` · ${item.labels.map(l => l.name).join(', ')}` : ''}`}
              onPress={() => void S.openIssueDetail(item.number)} />
          ))}
        </List>
      )}
      {read(S.repository) && (
        <Row justify="between" align="center">
          <Button size="sm" disabled={page <= 1 || read(S.loading)}
            onPress={() => { set(S.issuePage, page - 1); void S.loadIssues() }}>上一页</Button>
          <Text size="xs">第 {page} 页</Text>
          <Button size="sm" disabled={!read(S.issuesHasNext) || read(S.loading)}
            onPress={() => { set(S.issuePage, page + 1); void S.loadIssues() }}>下一页</Button>
        </Row>
      )}
    </Stack>
  )
}
