import {
  atom, read, set, on, plugin, shell, Stack, Row, Heading, Text, Button,
  Input, Select, List, ListItem, Spinner, type PanelContext
} from 'orca'
import { states, type Item, type Kind, type State } from './protocol'

const stateLabels: Record<State, string> = {
  open: '待处理', progressing: '处理中', merged: '已合并',
  closed: '已关闭', rejected: '已拒绝', all: '全部'
}

const repository = atom('')
const requested = atom('')
const manual = atom('')
const token = atom('')
const hasToken = atom(false)
const accessOpen = atom(false)
const kind = atom<Kind>('issues')
const state = atom<State>('open')
const page = atom(1)
const items = atom<Item[]>([])
const hasNext = atom(false)
const loading = atom(false)
const error = atom('')
let generation = 0
let contextGeneration = 0
let active = true

async function load() {
  const id = ++generation
  const repo = read(requested)
  set(repository, '')
  set(items, [])
  set(hasNext, false)
  set(error, '')
  if (!repo) {
    set(loading, false)
    return
  }
  set(loading, true)
  try {
    const result = await plugin.request('gitee.list', {
      repository: repo, kind: read(kind), state: read(state), page: read(page)
    })
    if (active && id === generation) {
      set(repository, result.repository)
      set(requested, result.repository)
      set(items, result.items)
      set(hasNext, result.hasNext)
    }
  } catch (e) {
    if (active && id === generation) set(error, e instanceof Error ? e.message : String(e))
  } finally {
    if (active && id === generation) set(loading, false)
  }
}

async function detect() {
  const id = ++contextGeneration
  ++generation
  set(repository, '')
  set(requested, '')
  set(items, [])
  set(loading, true)
  set(error, '')
  try {
    const result = await plugin.request('gitee.context')
    if (!active || id !== contextGeneration) return
    set(hasToken, result.hasToken)
    set(requested, result.repository || '')
    set(manual, result.repository || '')
    set(page, 1)
    await load()
  } catch (e) {
    if (active && id === contextGeneration) {
      set(loading, false)
      set(error, e instanceof Error ? e.message : String(e))
    }
  }
}

export function setup(ctx: PanelContext) {
  active = true
  let workspace: string | null | undefined
  let initialized = false
  ctx.subscriptions.push(on('workspace.changed', ({ context }) => {
    const next = context?.workspaceId ?? null
    if (initialized && next === workspace) return
    initialized = true
    workspace = next
    void detect()
  }))
  ctx.signal.addEventListener('abort', () => {
    active = false
    ++generation
    ++contextGeneration
  })
}

async function saveToken(value: string) {
  set(error, '')
  try {
    const result = await plugin.request('gitee.token', { token: value })
    if (!active) return
    set(token, '')
    set(hasToken, result.hasToken)
    await load()
  } catch (e) {
    if (active) set(error, e instanceof Error ? e.message : String(e))
  }
}

function open(url: string) {
  void shell.openExternal(url).then(result => {
    if (!result.opened && active) set(error, '无法打开链接，请重试。')
  }).catch(e => {
    if (active) set(error, e instanceof Error ? e.message : String(e))
  })
}

export default function Panel() {
  const repo = read(repository)
  const currentPage = read(page)
  return (
    <Stack gap="sm">
      <Row justify="between">
        <Heading>Gitee 工作台</Heading>
        <Button size="sm" variant="ghost" onPress={() => void detect()}>检测仓库</Button>
      </Row>
      <Row gap="xs">
        <Input label="仓库（owner/repo）" value={read(manual)} placeholder="owner/repo"
          onChange={value => set(manual, value)} />
        <Button size="sm" onPress={() => {
          ++contextGeneration
          set(requested, read(manual).trim())
          set(page, 1)
          void load()
        }}>使用仓库</Button>
      </Row>
      {repo && <Row gap="xs">
        <Text size="xs" muted>{repo}</Text>
        <Button size="sm" variant="ghost" onPress={() => open(`https://gitee.com/${repo}`)}>打开仓库</Button>
      </Row>}
      <Row gap="xs">
        <Select label="类型" value={read(kind)}
          options={[{ value: 'issues', label: 'Issue' }, { value: 'pulls', label: 'Pull Request' }]}
          onChange={value => {
            const next = value as Kind
            set(kind, next)
            if (!states[next].some(option => option === read(state))) set(state, 'open')
            set(page, 1)
            void load()
          }} />
        <Select label="状态" value={read(state)}
          options={states[read(kind)].map(value => ({ value, label: stateLabels[value] }))}
          onChange={value => {
            set(state, value as State)
            set(page, 1)
            void load()
          }} />
        <Button size="sm" disabled={!read(requested)} onPress={() => void load()}>刷新</Button>
      </Row>
      {read(error) && <Text tone="danger">{read(error)}</Text>}
      {read(loading) ? <Spinner label="加载中" /> : !read(requested) ?
        <Text muted>未检测到仓库，请输入 owner/repo。</Text> :
        read(items).length === 0 && !read(error) ? <Text muted>没有符合条件的条目。</Text> :
        <List label="条目">{read(items).map(item =>
          <ListItem key={item.number} title={`#${item.number} ${item.title}`}
            description={`${stateLabels[item.state as State] ?? item.state} · ${item.author}`} onPress={() => open(item.url)} />
        )}</List>}
      {repo && <Row justify="between">
        <Button size="sm" disabled={currentPage <= 1 || read(loading)} onPress={() => {
          set(page, currentPage - 1)
          void load()
        }}>上一页</Button>
        <Text size="xs">第 {currentPage} 页</Text>
        <Button size="sm" disabled={!read(hasNext) || read(loading)} onPress={() => {
          set(page, currentPage + 1)
          void load()
        }}>下一页</Button>
      </Row>}
      <Button size="sm" variant="ghost" onPress={() => set(accessOpen, !read(accessOpen))}>
        {read(accessOpen) ? '收起访问设置' : '访问设置'}
      </Button>
      {read(accessOpen) && <Stack gap="xs">
        <Input label="私人令牌（PAT）" type="password" value={read(token)}
          placeholder={read(hasToken) ? '已保存，可输入新令牌替换' : '可选，用于私有仓库'}
          onChange={value => set(token, value)} />
        <Row gap="xs">
          <Button size="sm" disabled={!read(token).trim()} onPress={() => void saveToken(read(token).trim())}>保存令牌</Button>
          <Button size="sm" variant="ghost" disabled={!read(hasToken)} onPress={() => void saveToken('')}>移除令牌</Button>
        </Row>
      </Stack>}
    </Stack>
  )
}
