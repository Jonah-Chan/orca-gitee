import {
  Badge, Button, Callout, Heading, Input, on, plugin, read, Row, set, Stack, Tab, Tabs,
  Text, type PanelContext
} from 'orca'
import { IssuesTabView } from './panel/issues-view'
import { PullsTabView } from './panel/pulls-view'
import { ConnectTabView, RepoTabView } from './panel/repo-view'
import * as S from './panel/state'

export function setup(ctx: PanelContext) {
  S.setPanelActive(true)
  let workspace: string | null | undefined
  let initialized = false

  ctx.subscriptions.push(on('workspace.changed', ({ context }) => {
    const next = context?.workspaceId ?? null
    if (initialized && next === workspace) return
    initialized = true
    workspace = next
    void S.detect()
  }))

  ctx.subscriptions.push(plugin.on('gitee.changed', ({ kind }) => {
    if (!S.isPanelActive()) return
    if (kind === 'pulls' && read(S.tab) === 'pulls') void S.loadPulls()
    else if (kind === 'issues' && read(S.tab) === 'issues') void S.loadIssues()
    else if (kind === 'repo' && read(S.tab) === 'repo') void S.loadRepo()
  }))

  ctx.subscriptions.push(plugin.on('gitee.navigate', ({ view }) => {
    if (!S.isPanelActive()) return
    if (view === 'create-pr') S.openCreatePrForm()
    else if (view === 'create-issue') { set(S.tab, 'issues'); set(S.selectedIssue, null); set(S.creatingIssue, true) }
    else if (view === 'settings') set(S.tab, 'connect')
    else if (view === 'issues' || view === 'pulls') { set(S.tab, view); void S.loadCurrentTab() }
  }))

  ctx.signal.addEventListener('abort', () => {
    S.setPanelActive(false)
  })
}

export default function Panel() {
  const repo = read(S.repository)
  const branch = read(S.currentBranch)
  const defBranch = read(S.defaultBranch)
  const branchPr = read(S.currentBranchPr)
  const user = read(S.currentUser)

  return (
    <Stack gap="sm">
      <Row justify="between" align="center" wrap>
        <Row gap="xs" align="center">
          <Heading level={2}>Gitee 连接器</Heading>
          {user && <Badge tone="success">{`@${user.login}`}</Badge>}
        </Row>
        <Row gap="xs">
          <Button size="sm" variant="ghost" icon="refresh" onPress={() => void S.loadCurrentTab()}>刷新</Button>
          <Button size="sm" variant="ghost" onPress={() => void S.detect()}>检测仓库</Button>
        </Row>
      </Row>

      <Row gap="xs" align="end">
        <Input label="仓库（owner/repo）" value={read(S.manual)} placeholder="owner/repo 或 Gitee 克隆地址"
          onChange={v => set(S.manual, v)} onSubmit={() => S.applyManualRepo()} />
        <Button size="sm" onPress={() => S.applyManualRepo()}>使用仓库</Button>
      </Row>

      {repo && (
        <Row justify="between" align="center" wrap>
          <Row gap="xs" align="center" wrap>
            <Text size="xs" weight="medium">{repo}</Text>
            {branch && <Badge tone="neutral">{branch}</Badge>}
          </Row>
          <Button size="sm" variant="ghost" icon="open-external"
            onPress={() => S.openExternal(`https://gitee.com/${repo}`)}>打开仓库</Button>
        </Row>
      )}

      {repo && branch && branchPr && (
        <Callout tone="accent" title={`当前分支 PR #${branchPr.number}：${branchPr.title}`}>
          <Row gap="xs" wrap>
            <Button size="sm" onPress={() => { set(S.tab, 'pulls'); void S.openPullDetail(branchPr.prNumber) }}>查看详情</Button>
            <Button size="sm" variant="ghost" icon="open-external" onPress={() => S.openExternal(branchPr.url)}>Gitee</Button>
          </Row>
        </Callout>
      )}

      {repo && branch && branch !== defBranch && !branchPr && (
        <Callout tone="neutral" title={`当前分支 ${branch} 尚未创建 PR`}>
          <Button size="sm" icon="add" onPress={() => S.openCreatePrForm()}>为当前分支创建 PR</Button>
        </Callout>
      )}

      {read(S.error) && <Callout tone="danger" title="操作失败">{read(S.error)}</Callout>}
      {read(S.notice) && <Callout tone="success">{read(S.notice)}</Callout>}

      <Tabs label="Gitee 功能视图" value={read(S.tab)} onChange={value => {
        const next = value as S.TabKey
        set(S.tab, next)
        if (next === 'pulls' || next === 'issues' || next === 'repo') void S.loadCurrentTab()
      }}>
        <Tab value="pulls" label="Pull Requests" icon="branch"><PullsTabView /></Tab>
        <Tab value="issues" label="Issues" icon="bug"><IssuesTabView /></Tab>
        <Tab value="repo" label="仓库" icon="folder"><RepoTabView /></Tab>
        <Tab value="connect" label="连接与设置" icon="settings"><ConnectTabView /></Tab>
      </Tabs>
    </Stack>
  )
}
