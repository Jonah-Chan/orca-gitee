export * from './http.mjs'
export * from './repos.mjs'
export * from './issues.mjs'
export * from './pulls.mjs'
export * from './git-local.mjs'
import { listIssues } from './issues.mjs'
import { listPulls } from './pulls.mjs'
import { STATES } from './http.mjs'

export async function listItems(input, token = null) {
  if (!input || typeof input !== 'object') throw new Error('请求参数无效，请重新选择仓库。')
  const { kind, state } = input
  if (kind !== 'issues' && kind !== 'pulls') throw new Error('列表类型无效，请选择 Issue 或 Pull Request。')
  if (!STATES[kind].includes(state)) throw new Error('筛选状态无效，请重新选择。')
  const res = kind === 'issues' ? await listIssues(input, token) : await listPulls(input, token)
  return {
    repository: res.repository,
    hasNext: res.hasNext,
    items: res.items.map(item => ({
      number: item.number,
      title: item.title,
      state: item.state,
      author: item.author,
      url: item.url
    }))
  }
}
