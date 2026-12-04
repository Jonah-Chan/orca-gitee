import {
  API_ORIGIN, cleanText, encodeSeg, giteeRequest, hasNextPage, loginOf, mapLabels,
  normalizePage, requireIssueNumber, requirePositiveInt, requireRepository, requireToken, STATES
} from './http.mjs'

function mapIssueSummary(row, repository) {
  if (!row || typeof row !== 'object') throw new Error('Gitee 返回的条目格式无效。')
  if (typeof row.number !== 'string' || !/^[a-z\d]+$/i.test(row.number) ||
      typeof row.title !== 'string' || typeof row.state !== 'string') {
    throw new Error('Gitee 返回的条目格式无效。')
  }
  return {
    number: row.number,
    title: row.title,
    state: row.state,
    author: loginOf(row.user),
    assignee: row.assignee ? loginOf(row.assignee, '') : null,
    labels: mapLabels(row.labels),
    commentsCount: typeof row.comments === 'number' ? row.comments : 0,
    issueType: cleanText(row.issue_type),
    createdAt: cleanText(row.created_at),
    updatedAt: cleanText(row.updated_at),
    url: `${API_ORIGIN}/${repository}/issues/${row.number}`
  }
}

function mapIssueDetail(row, repository) {
  const base = mapIssueSummary(row, repository)
  return {
    ...base,
    body: cleanText(row.body),
    branch: cleanText(row.branch) || null,
    milestone: row.milestone && typeof row.milestone === 'object'
      ? { number: Number(row.milestone.number) || 0, title: cleanText(row.milestone.title) }
      : null,
    collaborators: Array.isArray(row.collaborators)
      ? row.collaborators.map(u => loginOf(u, '')).filter(Boolean)
      : []
  }
}

function mapComment(row) {
  if (!row || typeof row !== 'object' || typeof row.id !== 'number') {
    throw new Error('Gitee 返回的评论格式无效。')
  }
  return {
    id: row.id,
    body: cleanText(row.body),
    author: loginOf(row.user),
    createdAt: cleanText(row.created_at),
    updatedAt: cleanText(row.updated_at)
  }
}

export async function listIssues(input, token = null) {
  if (!input || typeof input !== 'object') throw new Error('请求参数无效，请重新选择仓库。')
  const { repository, owner, repo } = requireRepository(input.repository)
  const state = input.state ?? 'open'
  if (!STATES.issues.includes(state)) throw new Error('筛选状态无效，请重新选择。')
  const { page, perPage } = normalizePage(input.page ?? 1, input.perPage ?? 20)
  const { data, response } = await giteeRequest({
    path: `/repos/${owner}/${repo}/issues`,
    query: {
      state,
      page,
      per_page: perPage,
      labels: Array.isArray(input.labels) ? input.labels.join(',') : input.labels,
      assignee: input.assignee,
      creator: input.creator,
      milestone: input.milestone,
      sort: input.sort,
      direction: input.direction,
      q: input.q
    },
    token
  })
  if (!Array.isArray(data)) throw new Error('Gitee 返回的列表格式无效，请稍后重试。')
  const items = data.map(row => mapIssueSummary(row, repository))
  return { repository, items, hasNext: hasNextPage(response, page, items.length, perPage) }
}

export async function getIssue(input, token = null) {
  const { repository, owner, repo } = requireRepository(input?.repository)
  const number = requireIssueNumber(input?.number)
  const { data } = await giteeRequest({ path: `/repos/${owner}/${repo}/issues/${number}`, token })
  return { repository, issue: mapIssueDetail(data, repository) }
}

export async function createIssue(input, token) {
  const tok = requireToken(token, '创建 Issue')
  const { repository, owner, repo } = requireRepository(input?.repository)
  const title = typeof input?.title === 'string' ? input.title.trim() : ''
  if (!title) throw new Error('Issue 标题不能为空。')
  const payload = { repo, title }
  if (typeof input.body === 'string') payload.body = input.body
  if (typeof input.issueType === 'string' && input.issueType.trim()) payload.issue_type = input.issueType.trim()
  if (typeof input.assignee === 'string' && input.assignee.trim()) payload.assignee = input.assignee.trim()
  if (Array.isArray(input.labels) && input.labels.length) payload.labels = input.labels.join(',')
  else if (typeof input.labels === 'string' && input.labels.trim()) payload.labels = input.labels.trim()
  if (input.milestone !== undefined && input.milestone !== null && input.milestone !== '') {
    payload.milestone = requirePositiveInt(input.milestone, '里程碑编号')
  }
  if (typeof input.branch === 'string' && input.branch.trim()) payload.branch = input.branch.trim()
  const { data } = await giteeRequest({ method: 'POST', path: `/repos/${owner}/issues`, body: payload, token: tok })
  return { repository, issue: mapIssueDetail(data, repository) }
}

export async function updateIssue(input, token) {
  const tok = requireToken(token, '更新 Issue')
  const { repository, owner, repo } = requireRepository(input?.repository)
  const number = requireIssueNumber(input?.number)
  const payload = { repo }
  if (typeof input.title === 'string' && input.title.trim()) payload.title = input.title.trim()
  if (typeof input.body === 'string') payload.body = input.body
  if (input.state !== undefined) {
    if (!['open', 'progressing', 'closed'].includes(input.state)) {
      throw new Error('Issue 目标状态无效，仅支持 open、progressing 或 closed。')
    }
    payload.state = input.state
  }
  if (typeof input.assignee === 'string') payload.assignee = input.assignee.trim()
  if (Array.isArray(input.labels)) payload.labels = input.labels.join(',')
  else if (typeof input.labels === 'string') payload.labels = input.labels.trim()
  if (input.milestone !== undefined && input.milestone !== null && input.milestone !== '') {
    payload.milestone = requirePositiveInt(input.milestone, '里程碑编号')
  }
  if (typeof input.branch === 'string') payload.branch = input.branch.trim()
  const { data } = await giteeRequest({
    method: 'PATCH',
    path: `/repos/${owner}/issues/${number}`,
    body: payload,
    token: tok
  })
  return { repository, issue: mapIssueDetail(data, repository) }
}

export async function listIssueComments(input, token = null) {
  const { repository, owner, repo } = requireRepository(input?.repository)
  const number = requireIssueNumber(input?.number)
  const { page, perPage } = normalizePage(input?.page ?? 1, input?.perPage ?? 30)
  const { data, response } = await giteeRequest({
    path: `/repos/${owner}/${repo}/issues/${number}/comments`,
    query: { page, per_page: perPage, order: input?.order || 'asc' },
    token
  })
  if (!Array.isArray(data)) throw new Error('Gitee 返回的评论列表格式无效。')
  const items = data.map(mapComment)
  return { repository, number, items, hasNext: hasNextPage(response, page, items.length, perPage) }
}

export async function createIssueComment(input, token) {
  const tok = requireToken(token, '发表 Issue 评论')
  const { repository, owner, repo } = requireRepository(input?.repository)
  const number = requireIssueNumber(input?.number)
  const body = typeof input?.body === 'string' ? input.body.trim() : ''
  if (!body) throw new Error('评论内容不能为空。')
  const { data } = await giteeRequest({
    method: 'POST',
    path: `/repos/${owner}/${repo}/issues/${number}/comments`,
    body: { body },
    token: tok
  })
  return { repository, number, comment: mapComment(data) }
}

export async function updateIssueComment(input, token) {
  const tok = requireToken(token, '编辑 Issue 评论')
  const { repository, owner, repo } = requireRepository(input?.repository)
  const id = requirePositiveInt(input?.commentId, '评论 ID')
  const body = typeof input?.body === 'string' ? input.body.trim() : ''
  if (!body) throw new Error('评论内容不能为空。')
  const { data } = await giteeRequest({
    method: 'PATCH',
    path: `/repos/${owner}/${repo}/issues/comments/${id}`,
    body: { body },
    token: tok
  })
  return { repository, comment: mapComment(data) }
}

export async function deleteIssueComment(input, token) {
  const tok = requireToken(token, '删除 Issue 评论')
  const { repository, owner, repo } = requireRepository(input?.repository)
  const id = requirePositiveInt(input?.commentId, '评论 ID')
  await giteeRequest({
    method: 'DELETE',
    path: `/repos/${owner}/${repo}/issues/comments/${id}`,
    token: tok,
    expectEmpty: true
  })
  return { repository, commentId: id, deleted: true }
}

export async function listIssueLinkedPulls(input, token = null) {
  const { repository, owner, repo } = requireRepository(input?.repository)
  const number = requireIssueNumber(input?.number)
  const { data } = await giteeRequest({
    path: `/repos/${owner}/issues/${number}/pull_requests`,
    query: { repo },
    token
  })
  if (!Array.isArray(data)) return { repository, number, items: [] }
  const items = data.flatMap(row => {
    if (!row || typeof row !== 'object' || typeof row.number !== 'number') return []
    return [{
      number: row.number,
      title: cleanText(row.title),
      state: cleanText(row.state),
      url: `${API_ORIGIN}/${repository}/pulls/${row.number}`
    }]
  })
  return { repository, number, items }
}

export async function setIssueLabels(input, token) {
  const tok = requireToken(token, '更新 Issue 标签')
  const { repository, owner, repo } = requireRepository(input?.repository)
  const number = requireIssueNumber(input?.number)
  const mode = input?.mode || 'replace'
  const labels = Array.isArray(input?.labels)
    ? input.labels.map(v => String(v).trim()).filter(Boolean)
    : []
  if (mode === 'remove') {
    if (!labels.length) throw new Error('请指定要移除的标签名称。')
    for (const name of labels) {
      await giteeRequest({
        method: 'DELETE',
        path: `/repos/${owner}/${repo}/issues/${number}/labels/${encodeSeg(name)}`,
        token: tok,
        expectEmpty: true
      })
    }
    return { repository, number, labels, mode }
  }
  const method = mode === 'add' ? 'POST' : 'PUT'
  const { data } = await giteeRequest({
    method,
    path: `/repos/${owner}/${repo}/issues/${number}/labels`,
    body: labels,
    token: tok
  })
  return { repository, number, labels: mapLabels(data).map(l => l.name), mode }
}
