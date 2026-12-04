export const API_ORIGIN = 'https://gitee.com'
export const API_BASE = `${API_ORIGIN}/api/v5`
const API_PREFIX = '/api/v5/'

export const STATES = {
  issues: ['open', 'progressing', 'closed', 'rejected', 'all'],
  pulls: ['open', 'merged', 'closed', 'all']
}

export function parseRepository(value, allowBare = true) {
  if (typeof value !== 'string') return null
  let path = value.trim()
  if (/^https:\/\/gitee\.com\//i.test(path)) path = path.replace(/^https:\/\/gitee\.com\//i, '')
  else if (/^git@gitee\.com:/i.test(path)) path = path.replace(/^git@gitee\.com:/i, '')
  else if (/^ssh:\/\/git@gitee\.com\//i.test(path)) path = path.replace(/^ssh:\/\/git@gitee\.com\//i, '')
  else if (!allowBare) return null
  path = path.replace(/\/$/, '').replace(/\.git$/, '')
  const parts = path.split('/')
  return parts.length === 2 && parts.every(p => /^[\w.-]+$/.test(p) && p !== '.' && p !== '..')
    ? path : null
}

export function requireRepository(value) {
  const repository = parseRepository(value)
  if (!repository) throw new Error('仓库格式无效，请输入 owner/repo 或 Gitee HTTPS/SSH 地址。')
  const [owner, repo] = repository.split('/')
  return { repository, owner, repo }
}

export function requireIssueNumber(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text || !/^[a-z\d]+$/i.test(text)) throw new Error('Issue 编号无效，应为 Gitee Issue 编号（如 I6AB12）。')
  return text
}

export function requirePrNumber(value) {
  const raw = typeof value === 'string' ? value.trim().replace(/^[#!]/, '') : value
  const num = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw
  if (typeof num !== 'number' || !Number.isSafeInteger(num) || num <= 0 || num > 2147483647) {
    throw new Error('PR 编号无效，应为正整数。')
  }
  return num
}

export function requirePositiveInt(value, label) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0 || value > 2147483647) {
    throw new Error(`${label}无效，请使用正整数。`)
  }
  return value
}

export function requireOptionalBoolean(value, label) {
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') throw new Error(`${label}必须为布尔值（true 或 false）。`)
  return value
}

export function requireRef(value, label = '分支或引用') {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text || text.length > 256 || /[\x00-\x1f\x7f\s?#~^:\\]/.test(text) || text.includes('..') || text.startsWith('/') || text.endsWith('/') || text.split('/').some(s => s === '.' || s === '..')) {
    throw new Error(`${label}格式无效。`)
  }
  return text
}

export function parsePrCreateHead(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text || text.length > 320 || /[\x00-\x1f\x7f\s?#~^\\]/.test(text)) {
    throw new Error('源分支（head）格式无效，应为 branch 或 owner/repo:branch。')
  }
  const colon = text.indexOf(':')
  if (colon === -1) {
    return { raw: requireRef(text, '源分支（head）'), headRepo: null, branch: text }
  }
  if (text.indexOf(':', colon + 1) !== -1) {
    throw new Error('源分支（head）格式无效，只允许一个冒号分隔符。')
  }
  const prefix = text.slice(0, colon)
  const branch = requireRef(text.slice(colon + 1), '源分支（head）')
  const forkRepo = parseRepository(prefix, true)
  if (forkRepo) {
    return { raw: `${forkRepo}:${branch}`, headRepo: forkRepo, branch }
  }
  if (/^[\w.-]+$/.test(prefix) && prefix !== '.' && prefix !== '..') {
    return { raw: `${prefix}:${branch}`, headRepo: prefix, branch }
  }
  throw new Error('源分支（head）仓库前缀无效，应为 owner/repo:branch 或 username:branch。')
}

export function requirePathSegment(value, label = '路径段') {
  const text = typeof value === 'string' ? value : ''
  if (!text || text === '.' || text === '..' || /[\\/\x00-\x1f\x7f]/.test(text)) {
    throw new Error(`${label}无效，禁止包含路径分隔符、点段或控制字符。`)
  }
  return text
}

export function parsePrFilterHead(value) {
  if (value === undefined || value === null || value === '') return undefined
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text || text.length > 320 || /[\x00-\x1f\x7f\s?#~^\\]/.test(text)) {
    throw new Error('PR head 筛选条件格式无效。')
  }
  const colon = text.indexOf(':')
  if (colon === -1) return requireRef(text, 'PR head 筛选条件')
  if (text.indexOf(':', colon + 1) !== -1) throw new Error('PR head 筛选条件格式无效。')
  const user = text.slice(0, colon)
  const branch = requireRef(text.slice(colon + 1), 'PR head 筛选条件')
  if (!/^[\w.-]+$/.test(user) || user === '.' || user === '..') {
    throw new Error('PR head 筛选用户前缀无效。')
  }
  return `${user}:${branch}`
}

export function requireToken(token, action = '此操作') {
  const trimmed = typeof token === 'string' ? token.trim() : ''
  if (!trimmed) throw new Error(`${action}需要 Gitee 私人令牌（PAT），请先在 Orca 面板保存令牌或设置 GITEE_TOKEN。`)
  return trimmed
}

export function encodeSeg(value) {
  return encodeURIComponent(String(value))
}

export function cleanText(value, fallback = '') {
  return typeof value === 'string' ? value : fallback
}

export function stripControlChars(text) {
  return String(text).replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').replace(/\s+/g, ' ').trim()
}

export function loginOf(user, fallback = '未知用户') {
  return user && typeof user === 'object' && typeof user.login === 'string' && user.login ? user.login : fallback
}

export function mapLabels(raw) {
  if (!Array.isArray(raw)) return []
  return raw.flatMap(entry => {
    if (typeof entry === 'string') return [{ name: entry, color: '' }]
    if (entry && typeof entry === 'object' && typeof entry.name === 'string') {
      return [{ name: entry.name, color: typeof entry.color === 'string' ? entry.color : '' }]
    }
    return []
  })
}

export function hasNextPage(response, page, count, perPage) {
  const totalPages = response.headers.get('total_page')
  const link = response.headers.get('link')
  if (totalPages !== null && /^\d+$/.test(totalPages)) return page < Number(totalPages)
  if (link !== null) return /;\s*rel=["']next["']/.test(link)
  return count === perPage
}

export function normalizePage(page = 1, perPage = 20) {
  const safePage = requirePositiveInt(page, '页码')
  const safePerPage = requirePositiveInt(perPage, '每页条数')
  if (safePerPage > 100) throw new Error('每页条数不能超过 100。')
  return { page: safePage, perPage: safePerPage }
}

function buildSafeApiUrl(path, query) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || /[\\\x00-\x1f\x7f?#]/.test(path)) {
    throw new Error('Gitee API 路径无效。')
  }
  const rawSegments = path.slice(1).split('/')
  if (rawSegments.some(seg => seg === '.' || seg === '..' || /^%2e$/i.test(seg) || /^%2e%2e$/i.test(seg))) {
    throw new Error('Gitee API 路径包含非法点段。')
  }
  const url = new URL(`${API_BASE}${path}`)
  if (url.origin !== API_ORIGIN || !url.pathname.startsWith(API_PREFIX)) {
    throw new Error('Gitee API 目标地址超出允许范围。')
  }
  if (query && typeof query === 'object') {
    const params = new URLSearchParams()
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null || v === '') continue
      params.set(k, String(v))
    }
    const qs = params.toString()
    if (qs) url.search = qs
  }
  return url
}

export function createCancelledError() {
  return Object.assign(new Error('请求已取消。'), { cancelled: true, bridgeUnavailable: false })
}

export async function giteeRequest(options) {
  const {
    method = 'GET',
    path,
    query,
    body,
    token = null,
    expectEmpty = false,
    timeoutMs = 20000,
    signal
  } = options
  if (signal?.aborted) throw createCancelledError()
  const url = buildSafeApiUrl(path, query)
  const headers = { Accept: 'application/json' }
  const cleanTok = typeof token === 'string' && token.trim() ? token.trim() : null
  if (cleanTok) headers.Authorization = `Bearer ${cleanTok}`
  let serializedBody
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json; charset=utf-8'
    serializedBody = JSON.stringify(body)
  }
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  const fetchSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal
  let response
  try {
    response = await fetch(url.toString(), {
      method,
      headers,
      body: serializedBody,
      redirect: 'error',
      credentials: 'omit',
      signal: fetchSignal
    })
  } catch {
    if (signal?.aborted) throw createCancelledError()
    throw new Error('无法连接 Gitee，请检查网络后重试（请求超时、已取消或重定向也会被阻止）。')
  }
  if (!response.ok) {
    if (response.status === 401) throw new Error('Gitee 授权失败，请检查或重新设置令牌。')
    if (response.status === 403) throw new Error('Gitee 拒绝访问，请检查仓库或令牌权限后重试。')
    if (response.status === 404) throw new Error('仓库或资源不存在或无权访问，请检查地址及令牌权限。')
    if (response.status === 429) throw new Error('Gitee 请求过于频繁，请稍后重试。')
    if (response.status === 400 || response.status === 422 || response.status === 405 || response.status === 409) {
      let detail = ''
      try {
        const parsed = await response.json()
        const raw = typeof parsed?.message === 'string'
          ? parsed.message
          : Array.isArray(parsed?.messages) && typeof parsed.messages[0] === 'string'
            ? parsed.messages[0]
            : ''
        const cleaned = raw ? stripControlChars(raw) : ''
        if (cleaned && (!cleanTok || (!cleaned.includes(cleanTok) && !cleaned.toLowerCase().includes('bearer ')))) {
          detail = cleaned.slice(0, 140)
        }
      } catch {}
      throw new Error(detail ? `Gitee 操作被拒绝（HTTP ${response.status}）：${detail}` : `Gitee 操作被拒绝（HTTP ${response.status}），请检查参数或仓库状态。`)
    }
    throw new Error(`Gitee 请求失败（HTTP ${response.status}），请稍后重试。`)
  }
  if (expectEmpty || response.status === 204) {
    return { data: null, response }
  }
  let data
  try {
    const text = await response.text()
    data = text.trim() ? JSON.parse(text) : null
  } catch {
    throw new Error('Gitee 返回的数据无法读取，请稍后重试。')
  }
  return { data, response }
}

export async function apiRequest(input, token = null, opts) {
  if (opts?.signal?.aborted) throw createCancelledError()
  if (!input || typeof input !== 'object') throw new Error('API 请求参数无效。')
  const method = String(input.method || 'GET').toUpperCase()
  if (!['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) {
    throw new Error('HTTP 方法无效，仅支持 GET、POST、PATCH、PUT、DELETE。')
  }
  const rawPath = typeof input.path === 'string' ? input.path.trim() : ''
  const path = rawPath.startsWith('/api/v5/') ? rawPath.slice('/api/v5'.length)
    : rawPath.startsWith('/v5/') ? rawPath.slice('/v5'.length)
      : rawPath.startsWith('/') ? rawPath : `/${rawPath}`
  if (method !== 'GET') requireToken(token, `Gitee API ${method} 写请求`)
  if (opts?.signal?.aborted) throw createCancelledError()
  const { data, response } = await giteeRequest({
    method,
    path,
    query: input.query && typeof input.query === 'object' ? input.query : undefined,
    body: input.body,
    token,
    expectEmpty: method === 'DELETE',
    signal: method === 'GET' ? opts?.signal : undefined
  })
  return { status: response.status, data }
}
