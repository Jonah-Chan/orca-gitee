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
  let workspaceKey: string | undefined
  let initialized = false

  ctx.subscriptions.push(on('workspace.changed', ({ context }) => {
    const nextKey = `${context?.workspaceId ?? ''}:${context?.branch ?? ''}`
    if (initialized && nextKey === workspaceKey) return
    initialized = true
    workspaceKey = nextKey
    void S.detect()
  }))

  ctx.subscriptions.push(plugin.on('gitee.changed', payload => {
    S.handleExternalChange(payload)
  }))

  ctx.subscriptions.push(plugin.on('gitee.navigate', ({ view, repository: targetRepo }) => {
    if (!S.isPanelActive()) return
    const navigateNow = () => {
      if (view === 'create-pr') S.openCreatePrForm()
      else if (view === 'create-issue') {
        S.bumpDetailGeneration()
        set(S.tab, 'issues')
        set(S.selectedIssue, null)
        set(S.creatingIssue, true)
      } else if (view === 'settings') {
        set(S.tab, 'connect')
      } else if (view === 'issues' || view === 'pulls') {
        set(S.tab, view)
        void S.loadCurrentTab()
      }
    }
    if (targetRepo && !S.isCurrentRepo(targetRepo)) {
      void S.applyManualRepo(targetRepo).then(() => {
        if (S.isPanelActive() && S.isCurrentRepo(targetRepo)) navigateNow()
      })
    } else {
      navigateNow()
    }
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
  const linked = read(S.linkedItem)
  const sameWs = S.isWorkspaceRepoActive()
  const errMsg = read(S.error)
  const noticeMsg = read(S.notice)
  const authError = Boolean(errMsg && /令牌|授权|401|403|PAT/.test(errMsg))
  const showSwitcher = read(S.repoSwitcherOpen) || !repo

  return (
    <Stack gap="sm">
      <Row justify="between" align="center" wrap gap="xs">
        <Row gap="xs" align="center" wrap>
          <Heading level={2}>Gitee</Heading>
          {user && <Badge tone="success">{`@${user.login}`}</Badge>}
        </Row>
        <Row gap="xs" wrap>
          <Button size="sm" variant="ghost" icon="refresh" onPress={() => S.loadCurrentTab()}>刷新</Button>
          <Button size="sm" variant="ghost" onPress={() => S.detect()}>检测</Button>
          {repo && (
            <Button size="sm" variant="ghost" onPress={() => set(S.repoSwitcherOpen, !read(S.repoSwitcherOpen))}>
              {read(S.repoSwitcherOpen) ? '收起' : '切换'}
            </Button>
          )}
        </Row>
      </Row>

      {showSwitcher && (
        <Row gap="xs" align="end" wrap>
          <Input label="仓库（owner/repo）" value={read(S.manual)} placeholder="owner/repo 或 Gitee 克隆地址"
            onChange={v => set(S.manual, v)} onSubmit={() => void S.applyManualRepo()} />
          <Button size="sm" onPress={() => S.applyManualRepo()}>使用仓库</Button>
        </Row>
      )}

      {repo && (
        <Row justify="between" align="center" wrap gap="xs">
          <Row gap="xs" align="center" wrap>
            <Text size="xs" weight="medium">{repo}</Text>
            {sameWs && branch && <Badge tone="neutral">{branch}</Badge>}
          </Row>
          <Button size="sm" variant="ghost" icon="open-external"
            onPress={() => S.openExternal(`https://gitee.com/${repo}`)}>打开仓库</Button>
        </Row>
      )}

      {sameWs && linked && (
        <Row justify="between" align="center" wrap gap="xs">
          <Text size="xs" muted>{`关联 ${linked.kind === 'pull' ? 'PR' : 'Issue'} #${linked.number} ${linked.title}`}</Text>
          <Button size="xs" variant="ghost" onPress={() => {
            if (linked.kind === 'pull') {
              set(S.tab, 'pulls')
              return S.openPullDetail(linked.number, { repoOverride: linked.repository })
            }
            set(S.tab, 'issues')
            return S.openIssueDetail(linked.number, { repoOverride: linked.repository })
          }}>查看</Button>
        </Row>
      )}

      {sameWs && repo && branch && branchPr && (
        <Callout tone="accent" title={`当前分支 PR #${branchPr.number}：${branchPr.title}`}>
          <Row gap="xs" wrap>
            <Button size="sm" onPress={() => { set(S.tab, 'pulls'); return S.openPullDetail(branchPr.prNumber) }}>查看详情</Button>
            <Button size="sm" variant="ghost" icon="open-external" onPress={() => S.openExternal(branchPr.url)}>Gitee</Button>
          </Row>
        </Callout>
      )}

      {sameWs && repo && branch && defBranch && branch !== defBranch && !branchPr && (
        <Callout tone="neutral" title={`当前分支 ${branch} 尚未创建 PR`}>
          <Button size="sm" icon="add" onPress={() => S.openCreatePrForm()}>为当前分支创建 PR</Button>
        </Callout>
      )}

      {errMsg && (
        <Callout tone="danger" title="操作失败">
          <Stack gap="xs">
            <Text size="xs">{errMsg}</Text>
            <Row gap="xs" wrap>
              {authError && <Button size="xs" onPress={() => set(S.tab, 'connect')}>去配置令牌</Button>}
              <Button size="xs" variant="ghost" onPress={() => set(S.error, '')}>关闭</Button>
            </Row>
          </Stack>
        </Callout>
      )}

      {noticeMsg && (
        <Callout tone="success">
          <Row justify="between" align="center" wrap>
            <Text size="xs">{noticeMsg}</Text>
            <Button size="xs" variant="ghost" onPress={() => set(S.notice, '')}>关闭</Button>
          </Row>
        </Callout>
      )}

      <Tabs label="Gitee 功能视图" value={read(S.tab)} onChange={value => {
        const next = value as S.TabKey
        set(S.tab, next)
        if (next === 'pulls' || next === 'issues' || next === 'repo') void S.loadCurrentTab()
      }}>
        <Tab value="pulls" label="PR" icon="branch"><PullsTabView /></Tab>
        <Tab value="issues" label="Issue" icon="bug"><IssuesTabView /></Tab>
        <Tab value="repo" label="仓库" icon="folder"><RepoTabView /></Tab>
        <Tab value="connect" label="设置" icon="settings"><ConnectTabView /></Tab>
      </Tabs>
    </Stack>
  )
}
