import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'

test('browses, pages, opens links and manages the token', async () => {
  const calls: unknown[] = []
  const host = mockHost({ requests: {
    'gitee.context': () => ({ repository: 'team/repo', hasToken: false }),
    'gitee.list': input => { calls.push(input); return { repository: input.repository, items: [{ number: '7', title: '示例', state: 'open', author: 'alice', url: 'https://gitee.com/team/repo/issues/7' }], hasNext: input.page === 1 } },
    'gitee.token': input => ({ hasToken: !!input.token })
  } })
  const view = await mount(panel, { host })
  await view.emit('workspace.changed', { context: null })
  assert.equal(view.find({ label: '#7 示例' })?.label, '#7 示例')
  await view.press({ label: '#7 示例' })
  await view.press({ text: '打开仓库' })
  assert.equal(host.callsOf('shell.openExternal').length, 2)
  await view.select({ label: '状态' }, 'progressing')
  await view.select({ label: '类型' }, 'pulls')
  assert.equal(view.valueOf({ label: '状态' }), 'open')
  await view.select({ label: '状态' }, 'merged')
  await view.press({ text: '下一页' })
  assert.deepEqual(calls[calls.length - 1], { repository: 'team/repo', kind: 'pulls', state: 'merged', page: 2 })
  assert.equal(view.find({ label: '私人令牌（PAT）' }), null)
  await view.press({ text: '访问设置' })
  await view.type({ label: '私人令牌（PAT）' }, 'secret')
  await view.press({ text: '保存令牌' })
  assert.equal(view.valueOf({ label: '私人令牌（PAT）' }), '')
  await view.press({ text: '移除令牌' })
  assert.deepEqual(view.persisted.plugin, {})
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('uses only the verified canonical repository and retains it on terminal changes', async () => {
  let detections = 0
  const host = mockHost({ requests: {
    'gitee.context': () => { detections++; return { repository: null, hasToken: false } },
    'gitee.list': input => {
      if (input.repository === 'invalid') throw new Error('仓库无效')
      return { repository: 'team/repo', items: [], hasNext: false }
    }
  } })
  const view = await mount(panel, { host })
  const context = { workspaceId: 'workspace-1', branch: 'main', displayName: 'repo', terminals: [] }
  await view.emit('workspace.changed', { context })
  const before = detections
  await view.type({ label: '仓库（owner/repo）' }, 'git@gitee.com:team/repo.git', { replace: true })
  await view.press({ text: '使用仓库' })
  await view.press({ text: '打开仓库' })
  assert.deepEqual(host.callsOf('shell.openExternal'), [{ url: 'https://gitee.com/team/repo' }])
  await view.emit('workspace.changed', { context: { ...context, terminals: [{ id: 'new' }] } })
  assert.equal(detections, before)
  assert.equal(view.valueOf({ label: '仓库（owner/repo）' }), 'git@gitee.com:team/repo.git')
  await view.type({ label: '仓库（owner/repo）' }, 'invalid', { replace: true })
  await view.press({ text: '使用仓库' })
  assert.equal(view.find({ text: '打开仓库' }), null)
  assert.equal(view.find({ text: '仓库无效' })?.text, '仓库无效')
  await view.unmount()
})

test('ignores an older list response after switching repositories', async () => {
  let resolveOld: (value: { repository: string; items: never[]; hasNext: boolean }) => void = () => {}
  let detected = 0
  const host = mockHost({ requests: {
    'gitee.context': () => ({ repository: ++detected === 1 ? null : 'new/repo', hasToken: false }),
    'gitee.list': input => input.repository === 'old/repo'
      ? new Promise(resolve => { resolveOld = resolve })
      : { repository: input.repository, items: [], hasNext: false }
  } })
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
  await view.unmount()
})

test('allows a manual repository after detection fails', async () => {
  const host = mockHost({ requests: {
    'gitee.context': () => { throw new Error('检测失败') },
    'gitee.list': input => ({ repository: input.repository, items: [], hasNext: false })
  } })
  const view = await mount(panel, { host })
  await view.emit('workspace.changed', { context: null })
  assert.equal(view.find({ text: '检测失败' })?.text, '检测失败')
  await view.type({ label: '仓库（owner/repo）' }, 'manual/repo')
  await view.press({ text: '使用仓库' })
  assert.equal(view.find({ text: '没有符合条件的条目。' })?.text, '没有符合条件的条目。')
  await view.unmount()
})
