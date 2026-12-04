import {
  Badge, Button, Callout, Card, Checkbox, Code, Collapsible, EmptyState, Input, KeyValue,
  List, ListItem, plugin, read, Row, set, Spinner, Stack, Text, Textarea
} from 'orca'
import * as S from './state'

async function submitCreateBranch() {
  const repo = read(S.repository) || read(S.requested)
  const branchName = read(S.newBranchName).trim()
  const refs = read(S.newBranchRefs).trim() || read(S.defaultBranch) || undefined
  if (!repo || !branchName) return
  const guard = S.captureWriteGuard(repo)
  S.markLocalMutation()
  const res = await S.withBusy(
    () => plugin.request('gitee.repo.branch.create', S.cleanInput({ repository: repo, branchName, refs })),
    `已创建分支 ${branchName}。`
  )
  if (res && S.isSameContext(guard)) {
    set(S.newBranchName, '')
    await S.loadRepo()
  }
}

async function submitCreateRelease() {
  const repo = read(S.repository) || read(S.requested)
  const tagName = read(S.newReleaseTag).trim()
  if (!repo || !tagName) return
  const guard = S.captureWriteGuard(repo)
  S.markLocalMutation()
  const res = await S.withBusy(
    () => plugin.request('gitee.repo.release.create', S.cleanInput({
      repository: repo,
      tagName,
      name: read(S.newReleaseName).trim() || tagName,
      targetCommitish: read(S.newReleaseTarget).trim() || read(S.defaultBranch) || undefined,
      body: read(S.newReleaseBody),
      prerelease: read(S.newReleasePre)
    })),
    `已创建 Release ${tagName}。`
  )
  if (res && S.isSameContext(guard)) {
    set(S.newReleaseTag, '')
    set(S.newReleaseName, '')
    set(S.newReleaseBody, '')
    set(S.newReleasePre, false)
    await S.loadRepo()
  }
}

export function RepoTabView() {
  if (read(S.loading)) return <Spinner label="加载仓库信息中" />
  const info = read(S.repoInfo)
  if (!info) {
    return (
      <EmptyState title="尚未加载仓库信息" description="请先选择 Gitee 仓库并点击加载。" icon="branch">
        <Button size="sm" disabled={!read(S.requested)} onPress={() => S.loadRepo()}>加载仓库信息</Button>
      </EmptyState>
    )
  }
  const { repo, branches, releases } = info
  const isBusy = read(S.busy)
  const shownBranches = branches.slice(0, 30)
  return (
    <Stack gap="sm">
      <Card title={repo.fullName} description={repo.description || '暂无仓库简介'}>
        <Stack gap="xs">
          <KeyValue items={[
            { label: '默认分支', value: repo.defaultBranch || '未指定', code: Boolean(repo.defaultBranch) },
            { label: '可见性', value: repo.private ? '私有仓库' : '公开仓库', tone: repo.private ? 'warning' : 'success' },
            { label: 'Star / Fork', value: `${repo.stars} / ${repo.forks}` },
            { label: '待处理 Issue', value: repo.openIssues }
          ]} />
          <Row gap="xs" wrap>
            <Button size="sm" variant="outline" icon="open-external" onPress={() => S.openExternal(repo.url)}>在 Gitee 打开</Button>
            <Button size="sm" variant="ghost" icon="refresh" onPress={() => S.loadRepo()}>刷新</Button>
          </Row>
        </Stack>
      </Card>
      <Collapsible title={`分支 (${branches.length})`} defaultOpen>
        <Stack gap="xs">
          <List label="分支列表">
            {shownBranches.map(b => (
              <ListItem key={b.name} title={b.name} description={`${b.protected ? '保护分支 · ' : ''}${b.sha.slice(0, 8)}`}
                icon="branch" onPress={() => S.openExternal(b.url)} />
            ))}
          </List>
          {branches.length > shownBranches.length && (
            <Text size="xs" muted>{`仅展示前 ${shownBranches.length} / ${branches.length} 个分支，其余请在 Gitee 查看。`}</Text>
          )}
          <Card title="新建分支">
            <Stack gap="xs">
              <Input label="新分支名" value={read(S.newBranchName)} placeholder="feat/my-branch" onChange={v => set(S.newBranchName, v)} />
              <Input label="起点引用" value={read(S.newBranchRefs)} placeholder={repo.defaultBranch || '请输入起点分支或提交'} onChange={v => set(S.newBranchRefs, v)} />
              <Button size="sm" disabled={isBusy || !read(S.newBranchName).trim()} onPress={() => submitCreateBranch()}>创建分支</Button>
            </Stack>
          </Card>
        </Stack>
      </Collapsible>
      <Collapsible title={`Releases (${releases.length})`}>
        <Stack gap="xs">
          {releases.length === 0 ? <Text size="xs" muted>暂无 Release 记录。</Text> : (
            <List label="Release 列表">
              {releases.map(r => (
                <ListItem key={String(r.id || r.tagName)} title={`${r.tagName} · ${r.name}`}
                  description={r.prerelease ? '预发布' : '正式发布'} icon="package" onPress={() => S.openExternal(r.url)} />
              ))}
            </List>
          )}
          <Card title="发布新 Release">
            <Stack gap="xs">
              <Input label="Tag 名称" value={read(S.newReleaseTag)} placeholder="v0.2.0" onChange={v => set(S.newReleaseTag, v)} />
              <Input label="目标分支或提交" value={read(S.newReleaseTarget)} placeholder={repo.defaultBranch || '请输入目标分支或提交'} onChange={v => set(S.newReleaseTarget, v)} />
              <Input label="发布标题" value={read(S.newReleaseName)} placeholder="可选，默认同 Tag" onChange={v => set(S.newReleaseName, v)} />
              <Textarea label="发布说明" rows={3} value={read(S.newReleaseBody)} onChange={v => set(S.newReleaseBody, v)} />
              <Checkbox label="标记为预发布（Prerelease）" checked={read(S.newReleasePre)} onChange={v => set(S.newReleasePre, v)} />
              <Button size="sm" disabled={isBusy || !read(S.newReleaseTag).trim()} onPress={() => submitCreateRelease()}>创建 Release</Button>
            </Stack>
          </Card>
        </Stack>
      </Collapsible>
    </Stack>
  )
}

export function ConnectTabView() {
  const authed = read(S.hasToken)
  const user = read(S.currentUser)
  const bridge = read(S.bridgeInfo)
  const isBusy = read(S.busy)
  return (
    <Stack gap="sm">
      <Card title="Gitee 身份认证（OS 钥匙串加密存储）">
        <Stack gap="xs">
          <Row gap="xs" align="center" wrap>
            <Badge tone={authed ? 'success' : 'warning'}>{authed ? '已配置令牌' : '匿名只读'}</Badge>
            {user && <Text size="xs">{`@${user.login} (${user.name})`}</Text>}
          </Row>
          <Input label="私人令牌（PAT）" type="password" value={read(S.tokenDraft)}
            placeholder={authed ? '已保存，输入新令牌可验证并覆盖' : '粘贴具有 projects/pull_requests/issues 权限的 PAT'}
            onChange={v => set(S.tokenDraft, v)} />
          <Row gap="xs" wrap>
            <Button size="sm" disabled={isBusy || !read(S.tokenDraft).trim()} onPress={() => S.saveToken(read(S.tokenDraft).trim())}>保存令牌</Button>
            <Button size="sm" variant="ghost" disabled={isBusy || !authed} onPress={() => S.saveToken('')}>移除令牌</Button>
            <Button size="sm" variant="ghost" icon="open-external" onPress={() => S.openExternal('https://gitee.com/personal_access_tokens')}>申请令牌</Button>
          </Row>
        </Stack>
      </Card>
      <Card title="CLI 与 MCP 连接器状态">
        <Stack gap="xs">
          <KeyValue items={[
            { label: '本地鉴权桥接', value: bridge?.active ? '运行中（Agent/CLI 共享钥匙串令牌）' : '未激活（CLI/MCP 可用 GITEE_TOKEN）', tone: bridge?.active ? 'success' : 'neutral' },
            { label: 'MCP Server', value: bridge ? `gitee（${bridge.toolCount} 个工具）` : 'gitee（标准 MCP）', code: true },
            { label: 'CLI 入口', value: bridge?.cliPath || '~/.orca/bin/orca-gitee', code: true }
          ]} />
          <Callout tone="accent" title="常用 CLI 示例（Agent 中可用 $GITEE_CONNECTOR_CLI）">
            <Code block>{'orca-gitee pr status --json\norca-gitee pr create --fill --json\norca-gitee issue create --title "bug: ..." --labels bug'}</Code>
          </Callout>
        </Stack>
      </Card>
    </Stack>
  )
}
