import {
  Badge, Button, Callout, Card, Checkbox, Collapsible, EmptyState, Input, KeyValue, List, ListItem,
  Markdown, plugin, read, RelativeTime, Row, Select, Separator, set, Spinner, Stack, Text, Textarea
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

function normalizeLabels(text: string): string[] {
  return text.split(',').map(v => v.trim()).filter(Boolean)
}

function sameLabels(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

async function submitCreateIssue() {
  const repo = read(S.repository) || read(S.requested)
  if (!repo) return
  const guard = S.captureWriteGuard(repo)
  S.markLocalMutation()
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
  if (res && S.isSameDetail(guard)) {
    set(S.creatingIssue, false)
    set(S.newIssueTitle, '')
    set(S.newIssueBody, '')
    set(S.newIssueLabels, '')
    set(S.newIssueAssignee, '')
    set(S.newIssueType, '')
    await S.loadIssues()
    if (S.isSameContext(guard)) {
      await S.openIssueDetail(res.issue.number, { preserveNotice: true, repoOverride: res.repository })
    }
  }
}

async function submitEditIssue(repo: string, number: string) {
  const guard = S.captureWriteGuard(repo)
  const current = read(S.selectedIssue)
  const origLabels = current && current.issue.number === number ? current.issue.labels.map(l => l.name) : []
  const nextLabels = normalizeLabels(read(S.editIssueLabels))
  const labelsChanged = !sameLabels(nextLabels, origLabels)
  const clearLabels = labelsChanged && nextLabels.length === 0 && read(S.editIssueClearLabels) ? true : undefined
  S.markLocalMutation()
  const res = await S.withBusy(
    () => plugin.request('gitee.issues.update', S.cleanInput({
      repository: repo,
      number,
      title: read(S.editIssueTitle).trim() || undefined,
      body: read(S.editIssueBody),
      assignee: read(S.editIssueAssignee).trim(),
      labels: labelsChanged ? nextLabels : undefined,
      clearLabels
    })),
    '已更新 Issue 信息。'
  )
  if (res && S.isSameDetail(guard)) {
    set(S.editingIssue, false)
    set(S.editIssueClearLabels, false)
    await S.openIssueDetail(number, { preserveNotice: true, repoOverride: repo })
    if (S.isSameContext(guard)) await S.loadIssues()
  }
}

async function submitIssueComment(repo: string, number: string) {
  const body = read(S.issueCommentDraft).trim()
  if (!body) return
  const guard = S.captureWriteGuard(repo)
  S.markLocalMutation()
  const res = await S.withBusy(
    () => plugin.request('gitee.issues.comment.create', { repository: repo, number, body }),
    '已发表评论。'
  )
  if (res && S.isSameDetail(guard)) {
    set(S.issueCommentDraft, '')
    await S.openIssueDetail(number, { preserveNotice: true, repoOverride: repo })
  }
}

async function submitEditIssueComment(repo: string, number: string, commentId: number) {
  const body = read(S.editingCommentDraft).trim()
  if (!body) return
  const guard = S.captureWriteGuard(repo)
  S.markLocalMutation()
  const res = await S.withBusy(
    () => plugin.request('gitee.issues.comment.update', { repository: repo, commentId, body }),
    '已更新评论。'
  )
  if (res && S.isSameDetail(guard)) {
    set(S.editingCommentId, null)
    set(S.editingCommentDraft, '')
    await S.openIssueDetail(number, { preserveNotice: true, repoOverride: repo })
  }
}

async function deleteIssueCommentAction(repo: string, number: string, commentId: number) {
  const guard = S.captureWriteGuard(repo)
  S.markLocalMutation()
  const res = await S.withBusy(
    () => plugin.request('gitee.issues.comment.delete', { repository: repo, commentId }),
    '已删除评论。'
  )
  if (res && S.isSameDetail(guard)) {
    await S.openIssueDetail(number, { preserveNotice: true, repoOverride: repo })
  }
}

async function updateIssueStateAction(repo: string, number: string) {
  const guard = S.captureWriteGuard(repo)
  S.markLocalMutation()
  const res = await S.withBusy(
    () => plugin.request('gitee.issues.update', { repository: repo, number, state: read(S.editIssueState) }),
    '已更新 Issue 状态。'
  )
  if (res && S.isSameDetail(guard)) {
    await S.openIssueDetail(number, { preserveNotice: true, repoOverride: repo })
    if (S.isSameContext(guard)) await S.loadIssues()
  }
}

async function createWorktreeForIssue(repo: string, number: string, launchAgent: boolean) {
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
        <Input label="标签（逗号分隔）" value={read(S.newIssueLabels)} placeholder="bug, enhancement"
          onChange={v => set(S.newIssueLabels, v)} />
        <Input label="负责人" value={read(S.newIssueAssignee)} placeholder="Gitee 用户名"
          onChange={v => set(S.newIssueAssignee, v)} />
        <Input label="任务类型" value={read(S.newIssueType)} placeholder="可选：缺陷 / 需求 / 任务"
          onChange={v => set(S.newIssueType, v)} />
        <Row gap="xs" wrap>
          <Button size="sm" disabled={isBusy || !read(S.newIssueTitle).trim()}
            onPress={() => submitCreateIssue()}>提交创建 Issue</Button>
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
  const { issue, comments, linkedPulls, sectionErrors } = detail
  const repo = detail.repository
  const isBusy = read(S.busy)
  const isEditing = read(S.editingIssue)
  const editCmtId = read(S.editingCommentId)
  const hasDefaultAgent = Boolean(read(S.connectorSettings)?.defaultAgent)
  const bodyTruncated = issue.body.length > 12000

  return (
    <Stack gap="sm">
      <Row justify="between" wrap gap="xs">
        <Button size="sm" variant="ghost" onPress={() => {
          S.bumpDetailGeneration()
          set(S.selectedIssue, null)
          set(S.editingIssue, false)
          if (read(S.issues).length === 0 && read(S.requested)) return S.loadIssues()
        }}>返回列表</Button>
        <Row gap="xs" wrap>
          <Button size="sm" variant="outline" icon="edit" disabled={isBusy} onPress={() => {
            set(S.editIssueTitle, issue.title)
            set(S.editIssueBody, issue.body)
            set(S.editIssueLabels, issue.labels.map(l => l.name).join(', '))
            set(S.editIssueClearLabels, false)
            set(S.editIssueAssignee, issue.assignee || '')
            set(S.editingIssue, !isEditing)
          }}>{isEditing ? '取消编辑' : '编辑'}</Button>
          <Button size="sm" variant="outline" icon="branch" disabled={isBusy}
            onPress={() => createWorktreeForIssue(repo, issue.number, false)}>创建工作区</Button>
          {hasDefaultAgent && (
            <Button size="sm" icon="agent" disabled={isBusy}
              onPress={() => createWorktreeForIssue(repo, issue.number, true)}>启动 Agent</Button>
          )}
          <Button size="sm" variant="ghost" icon="open-external" onPress={() => S.openExternal(issue.url)}>Gitee</Button>
        </Row>
      </Row>

      {sectionErrors && Object.keys(sectionErrors).length > 0 && (
        <Callout tone="warning" title="部分信息加载失败">
          {Object.entries(sectionErrors).map(([k, msg]) => `${k}: ${msg}`).join('；')}
        </Callout>
      )}

      {isEditing ? (
        <Card title={`编辑 #${issue.number}`}>
          <Stack gap="xs">
            <Input label="标题" value={read(S.editIssueTitle)} onChange={v => set(S.editIssueTitle, v)} />
            <Textarea label="描述（Markdown）" rows={5} value={read(S.editIssueBody)} onChange={v => set(S.editIssueBody, v)} />
            <Input label="标签（逗号分隔）" value={read(S.editIssueLabels)} onChange={v => {
              set(S.editIssueLabels, v)
              if (normalizeLabels(v).length > 0) set(S.editIssueClearLabels, false)
            }} />
            {issue.labels.length > 0 && normalizeLabels(read(S.editIssueLabels)).length === 0 && (
              <Checkbox label="确认清空全部标签" checked={read(S.editIssueClearLabels)}
                onChange={v => set(S.editIssueClearLabels, v)} />
            )}
            <Input label="负责人" value={read(S.editIssueAssignee)} onChange={v => set(S.editIssueAssignee, v)} />
            <Row gap="xs" wrap>
              <Button size="sm" disabled={isBusy || !read(S.editIssueTitle).trim()}
                onPress={() => submitEditIssue(repo, issue.number)}>保存修改</Button>
              <Button size="sm" variant="ghost" disabled={isBusy} onPress={() => set(S.editingIssue, false)}>取消</Button>
            </Row>
          </Stack>
        </Card>
      ) : (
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
            <Row gap="xs" align="end" wrap>
              <Select label="变更状态" value={read(S.editIssueState)}
                options={[{ value: 'open', label: '待处理' }, { value: 'progressing', label: '处理中' }, { value: 'closed', label: '已关闭' }]}
                onChange={v => set(S.editIssueState, v)} />
              <Button size="sm" disabled={isBusy} onPress={() => updateIssueStateAction(repo, issue.number)}>更新状态</Button>
            </Row>
            <Separator />
            <Markdown content={issue.body ? issue.body.slice(0, 12000) : '*（无描述）*'} />
            {bodyTruncated && <Text size="xs" muted>正文较长已截断，完整内容请在 Gitee 查看。</Text>}
          </Stack>
        </Card>
      )}

      {linkedPulls.length > 0 && (
        <Collapsible title={`关联 PR (${linkedPulls.length})`} defaultOpen>
          <List label="关联 PR">
            {linkedPulls.map(p => (
              <ListItem key={String(p.number)} title={`#${p.number} ${p.title}`} description={p.state}
                icon="branch" onPress={() => { set(S.tab, 'pulls'); return S.openPullDetail(p.number, { repoOverride: repo }) }} />
            ))}
          </List>
        </Collapsible>
      )}

      <Collapsible title={`评论 (${comments.length}${detail.commentsHasNext ? '+' : ''})`} defaultOpen>
        <Stack gap="xs">
          {comments.length === 0 ? <Text size="xs" muted>暂无评论。</Text> : comments.map(c => {
            const ts = parseTimestamp(c.createdAt)
            return (
              <Card key={String(c.id)} title={`@${c.author}`}>
                <Stack gap="xs">
                  <Row justify="between" align="center" wrap>
                    {ts ? <RelativeTime at={ts} format="short" muted /> : <Text size="xs" muted>{c.createdAt}</Text>}
                    <Row gap="xs">
                      <Button size="xs" variant="ghost" disabled={isBusy} onPress={() => {
                        set(S.editingCommentId, c.id)
                        set(S.editingCommentDraft, c.body)
                      }}>编辑</Button>
                      <Button size="xs" variant="ghost" tone="danger" disabled={isBusy}
                        onPress={() => deleteIssueCommentAction(repo, issue.number, c.id)}>删除</Button>
                    </Row>
                  </Row>
                  {editCmtId === c.id ? (
                    <Stack gap="xs">
                      <Textarea label="编辑评论" rows={3} value={read(S.editingCommentDraft)}
                        onChange={v => set(S.editingCommentDraft, v)}
                        onSubmit={() => void submitEditIssueComment(repo, issue.number, c.id)} />
                      <Row gap="xs">
                        <Button size="xs" disabled={isBusy || !read(S.editingCommentDraft).trim()}
                          onPress={() => submitEditIssueComment(repo, issue.number, c.id)}>保存</Button>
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
          {detail.commentsHasNext && <Text size="xs" muted>评论较多，仅显示最新一页，完整讨论请在 Gitee 查看。</Text>}
          <Textarea label="发表评论" rows={3} value={read(S.issueCommentDraft)} placeholder="输入 Markdown 评论（Cmd+Enter 发送）..."
            onChange={v => set(S.issueCommentDraft, v)}
            onSubmit={() => void submitIssueComment(repo, issue.number)} />
          <Button size="sm" disabled={isBusy || !read(S.issueCommentDraft).trim()}
            onPress={() => submitIssueComment(repo, issue.number)}>发表评论</Button>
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
  const isBusy = read(S.busy)
  return (
    <Stack gap="sm">
      <Row gap="xs" wrap align="end">
        <Select label="Issue 状态" value={read(S.issueState)}
          options={states.issues.map(v => ({ value: v, label: S.stateLabels[v] }))}
          onChange={v => { set(S.issueState, v as State); set(S.issuePage, 1); void S.loadIssues() }} />
        <Button size="sm" icon="add" disabled={!hasRepo} onPress={() => { S.bumpDetailGeneration(); set(S.creatingIssue, true) }}>新建 Issue</Button>
      </Row>
      <Row gap="xs" align="end" wrap>
        <Input label="搜索 Issue" type="search" value={read(S.issueQuery)} placeholder="按关键词筛选"
          onChange={v => set(S.issueQuery, v)}
          onSubmit={() => { set(S.issuePage, 1); void S.loadIssues() }} />
        <Button size="sm" variant="outline" disabled={!hasRepo} onPress={() => { set(S.issuePage, 1); return S.loadIssues() }}>搜索</Button>
        {read(S.issueQuery) && (
          <Button size="sm" variant="ghost" onPress={() => { set(S.issueQuery, ''); set(S.issuePage, 1); return S.loadIssues() }}>清空</Button>
        )}
      </Row>
      {read(S.loading) || isBusy ? <Spinner label={isBusy ? '加载 Issue 详情中' : '加载 Issue 列表中'} /> : !hasRepo ? (
        <EmptyState title="未检测到 Gitee 仓库" description="请输入 owner/repo 或切换至本地 Gitee 工作区。" icon="branch" />
      ) : items.length === 0 ? (
        <EmptyState title="没有符合条件的 Issue" description="可调整状态筛选或点击上方新建 Issue。" icon="info" />
      ) : (
        <List label="Issue 列表">
          {items.map(item => (
            <ListItem key={item.number} title={`#${item.number} ${item.title}`}
              description={`${S.stateLabels[item.state as State] ?? item.state} · @${item.author}${item.labels.length ? ` · ${item.labels.map(l => l.name).join(', ')}` : ''}`}
              onPress={() => S.openIssueDetail(item.number)} />
          ))}
        </List>
      )}
      {read(S.repository) && (
        <Row justify="between" align="center">
          <Button size="sm" disabled={page <= 1 || read(S.loading)}
            onPress={() => { set(S.issuePage, page - 1); return S.loadIssues() }}>上一页</Button>
          <Text size="xs">{`第 ${page} 页`}</Text>
          <Button size="sm" disabled={!read(S.issuesHasNext) || read(S.loading)}
            onPress={() => { set(S.issuePage, page + 1); return S.loadIssues() }}>下一页</Button>
        </Row>
      )}
    </Stack>
  )
}
