import { states, type Item, type Kind, type State } from './protocol'

export function parseRepository(value: string, allowBare = true): string | null {
  if (typeof value !== 'string') return null
  let path = value.trim()
  if (/^https:\/\/gitee\.com\//i.test(path)) path = path.replace(/^https:\/\/gitee\.com\//i, '')
  else if (/^git@gitee\.com:/i.test(path)) path = path.replace(/^git@gitee\.com:/i, '')
  else if (/^ssh:\/\/git@gitee\.com\//i.test(path)) path = path.replace(/^ssh:\/\/git@gitee\.com\//i, '')
  else if (!allowBare) return null
  path = path.replace(/\/$/, '').replace(/\.git$/, '')
  const parts = path.split('/')
  return parts.length === 2 && parts.every(part => /^[\w.-]+$/.test(part) && part !== '.' && part !== '..')
    ? path : null
}

// Official schema: https://gitee.com/api/v5/doc_json (Issue.number is string, PR.number is integer).
export async function listItems(
  input: { repository: string; kind: Kind; state: State; page: number },
  token: string | null
): Promise<{ items: Item[]; hasNext: boolean; repository: string }> {
  if (!input || typeof input !== 'object') throw new Error('请求参数无效，请重新选择仓库。')
  const repository = parseRepository(input.repository)
  if (!repository) throw new Error('仓库格式无效，请输入 owner/repo 或 Gitee HTTPS/SSH 地址。')
  const { kind, state, page } = input
  if (kind !== 'issues' && kind !== 'pulls') throw new Error('列表类型无效，请选择 Issue 或 Pull Request。')
  if (!states[kind].some(value => state === value)) throw new Error('筛选状态无效，请重新选择。')
  if (!Number.isSafeInteger(page) || page < 1 || page > 2147483647) throw new Error('页码无效，请使用正整数。')
  const url = new URL(`https://gitee.com/api/v5/repos/${repository}/${kind}`)
  url.search = new URLSearchParams({ state, page: String(page), per_page: '20' }).toString()
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  let response: Response
  try {
    response = await fetch(url.toString(), {
      headers, redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(20000)
    })
  } catch {
    // Transport errors can include request details; never expose them to the panel.
    throw new Error('无法连接 Gitee，请检查网络后重试（请求超时或重定向也会被阻止）。')
  }
  if (!response.ok) {
    if (response.status === 401) throw new Error('Gitee 授权失败，请检查或重新设置令牌。')
    if (response.status === 403) throw new Error('Gitee 拒绝访问，请检查仓库权限或稍后重试。')
    if (response.status === 404) throw new Error('仓库不存在或无权访问，请检查地址及令牌权限。')
    if (response.status === 429) throw new Error('Gitee 请求过于频繁，请稍后重试。')
    throw new Error(`Gitee 请求失败（HTTP ${response.status}），请稍后重试。`)
  }
  let data: unknown
  try {
    data = await response.json()
  } catch {
    throw new Error('Gitee 返回的数据无法读取，请稍后重试。')
  }
  if (!Array.isArray(data)) throw new Error('Gitee 返回的列表格式无效，请稍后重试。')
  const items: Item[] = data.map((entry: unknown) => {
    if (!entry || typeof entry !== 'object') throw new Error('Gitee 返回的条目格式无效。')
    const row = entry as Record<string, unknown>
    const validNumber = kind === 'issues'
      ? typeof row.number === 'string' && /^[a-z\d]+$/i.test(row.number)
      : typeof row.number === 'number' && Number.isSafeInteger(row.number) && row.number > 0
    if (!validNumber || typeof row.title !== 'string' || typeof row.state !== 'string') {
      throw new Error('Gitee 返回的条目格式无效。')
    }
    const user = row.user as Record<string, unknown> | null
    const author = user && typeof user.login === 'string' ? user.login : '未知用户'
    const number = String(row.number)
    return { number, title: row.title, state: row.state, author,
      url: `https://gitee.com/${repository}/${kind}/${number}` }
  })
  const totalPages = response.headers.get('total_page')
  const link = response.headers.get('link')
  // shortcut: without pagination headers a full final page offers one empty page; upgrade if Gitee drops these headers.
  const hasNext = totalPages !== null && /^\d+$/.test(totalPages)
    ? page < Number(totalPages)
    : link !== null ? /;\s*rel=["']next["']/.test(link) : items.length === 20
  return { items, hasNext, repository }
}
