import {
  API_ORIGIN, cleanText, createCancelledError, encodeSeg, giteeRequest, hasNextPage, loginOf, mapLabels,
  normalizePage, parsePrCreateHead, parsePrFilterHead, requireOptionalBoolean,
  requirePathSegment, requirePositiveInt, requirePrNumber, requireRef, requireRepository, requireToken, STATES
} from './http.mjs'

function mapPrSummary(row, repository) {
  if (!row || typeof row !== 'object') throw new Error('Gitee 返回的条目格式无效。')
  if (typeof row.number !== 'number' || !Number.isSafeInteger(row.number) || row.number <= 0 ||
      typeof row.title !== 'string' || typeof row.state !== 'string') {
    throw new Error('Gitee 返回的条目格式无效。')
  }
  return {
    id: typeof row.id === 'number' && Number.isSafeInteger(row.id) && row.id > 0 ? row.id : null,
    number: String(row.number),
    prNumber: row.number,
    title: row.title,
    state: row.state,
    draft: Boolean(row.draft),
    mergeable: typeof row.mergeable === 'boolean' ? row.mergeable : null,
    merged: row.state === 'merged' || Boolean(row.merged_at),
    author: loginOf(row.user),
    headRef: cleanText(row.head?.ref),
    headSha: cleanText(row.head?.sha),
    headRepo: cleanText(row.head?.repo?.full_name) || null,
    baseRef: cleanText(row.base?.ref),
    baseSha: cleanText(row.base?.sha),
    baseRepo: cleanText(row.base?.repo?.full_name) || null,
    labels: mapLabels(row.labels),
    assignees: Array.isArray(row.assignees)
      ? row.assignees.map(a => ({ login: loginOf(a, ''), accept: Boolean(a?.accept) })).filter(a => a.login)
      : [],
    testers: Array.isArray(row.testers)
      ? row.testers.map(t => ({ login: loginOf(t, ''), accept: Boolean(t?.accept) })).filter(t => t.login)
      : [],
    createdAt: cleanText(row.created_at),
    updatedAt: cleanText(row.updated_at),
    url: `${API_ORIGIN}/${repository}/pulls/${row.number}`
  }
}

function mapPrDetail(row, repository) {
  const base = mapPrSummary(row, repository)
  return {
    ...base,
    body: cleanText(row.body),
    canMergeCheck: Boolean(row.can_merge_check),
    pruneBranch: Boolean(row.prune_branch),
    closeRelatedIssue: Boolean(row.close_related_issue),
    commitsCount: typeof row.commits === 'number' ? row.commits : null,
    changedFiles: typeof row.changed_files === 'number' ? row.changed_files : null,
    additions: typeof row.additions === 'number' ? row.additions : null,
    deletions: typeof row.deletions === 'number' ? row.deletions : null,
    commentsCount: typeof row.comments === 'number' ? row.comments : 0
  }
}

function mapPrComment(row) {
  if (!row || typeof row !== 'object' || typeof row.id !== 'number') {
    throw new Error('Gitee 返回的评论格式无效。')
  }
  const pos = typeof row.position === 'number' && Number.isSafeInteger(row.position)
    ? row.position
    : typeof row.position === 'string' && /^\d+$/.test(row.position.trim())
      ? Number(row.position.trim())
      : null
  return {
    id: row.id,
    body: cleanText(row.body),
    author: loginOf(row.user),
    commentType: cleanText(row.comment_type, row.path ? 'diff_comment' : 'pr_comment'),
    path: cleanText(row.path) || null,
    position: pos,
    commitId: cleanText(row.commit_id) || null,
    resolved: typeof row.resolved === 'boolean' ? row.resolved : null,
    createdAt: cleanText(row.created_at),
    updatedAt: cleanText(row.updated_at)
  }
}

export async function listPulls(input, token = null) {
  if (!input || typeof input !== 'object') throw new Error('请求参数无效，请重新选择仓库。')
  const { repository, owner, repo } = requireRepository(input.repository)
  const state = input.state ?? 'open'
  if (!STATES.pulls.includes(state)) throw new Error('筛选状态无效，请重新选择。')
  const { page, perPage } = normalizePage(input.page ?? 1, input.perPage ?? 20)
  const head = parsePrFilterHead(input.head)
  const base = input.base ? requireRef(input.base, 'PR base 筛选条件') : undefined
  const { data, response } = await giteeRequest({
    path: `/repos/${owner}/${repo}/pulls`,
    query: {
      state,
      page,
      per_page: perPage,
      head,
      base,
      author: input.author,
      assignee: input.assignee,
      tester: input.tester,
      milestone_number: input.milestoneNumber,
      labels: Array.isArray(input.labels) ? input.labels.join(',') : input.labels,
      sort: input.sort,
      direction: input.direction
    },
    token
  })
  if (!Array.isArray(data)) throw new Error('Gitee 返回的列表格式无效，请稍后重试。')
  const items = data.map(row => mapPrSummary(row, repository))
  return { repository, items, hasNext: hasNextPage(response, page, items.length, perPage) }
}

export async function getPull(input, token = null) {
  const { repository, owner, repo } = requireRepository(input?.repository)
  const number = requirePrNumber(input?.number)
  const { data } = await giteeRequest({ path: `/repos/${owner}/${repo}/pulls/${number}`, token })
  return { repository, pull: mapPrDetail(data, repository) }
}

export async function createPull(input, token) {
  const tok = requireToken(token, '创建 Pull Request')
  const { repository, owner, repo } = requireRepository(input?.repository)
  const title = typeof input?.title === 'string' ? input.title.trim() : ''
  if (!title) throw new Error('Pull Request 标题不能为空。')
  const parsedHead = parsePrCreateHead(input?.head)
  const base = requireRef(input?.base, '目标分支（base）')
  const sameRepo = !parsedHead.headRepo || parsedHead.headRepo.toLowerCase() === repository.toLowerCase()
  if (sameRepo && parsedHead.branch === base) {
    throw new Error('同仓库下源分支与目标分支不能相同。')
  }
  const payload = { title, head: parsedHead.raw, base }
  if (typeof input.body === 'string') payload.body = input.body
  if (typeof input.issue === 'string' && input.issue.trim()) payload.issue = input.issue.trim()
  if (Array.isArray(input.labels) && input.labels.length) payload.labels = input.labels.join(',')
  else if (typeof input.labels === 'string' && input.labels.trim()) payload.labels = input.labels.trim()
  if (Array.isArray(input.assignees) && input.assignees.length) payload.assignees = input.assignees.join(',')
  else if (typeof input.assignees === 'string' && input.assignees.trim()) payload.assignees = input.assignees.trim()
  if (Array.isArray(input.testers) && input.testers.length) payload.testers = input.testers.join(',')
  else if (typeof input.testers === 'string' && input.testers.trim()) payload.testers = input.testers.trim()
  if (input.milestoneNumber !== undefined && input.milestoneNumber !== null && input.milestoneNumber !== '') {
    payload.milestone_number = requirePositiveInt(input.milestoneNumber, '里程碑编号')
  }
  const draft = requireOptionalBoolean(input.draft, 'draft')
  const prune = requireOptionalBoolean(input.pruneSourceBranch, 'pruneSourceBranch')
  const closeIssue = requireOptionalBoolean(input.closeRelatedIssue, 'closeRelatedIssue')
  const squash = requireOptionalBoolean(input.squash, 'squash')
  if (draft !== undefined) payload.draft = draft
  if (prune !== undefined) payload.prune_source_branch = prune
  if (closeIssue !== undefined) payload.close_related_issue = closeIssue
  if (squash !== undefined) payload.squash = squash
  const { data } = await giteeRequest({ method: 'POST', path: `/repos/${owner}/${repo}/pulls`, body: payload, token: tok })
  return { repository, pull: mapPrDetail(data, repository) }
}

export async function updatePull(input, token) {
  const tok = requireToken(token, '更新 Pull Request')
  const { repository, owner, repo } = requireRepository(input?.repository)
  const number = requirePrNumber(input?.number)
  const payload = {}
  if (typeof input.title === 'string' && input.title.trim()) payload.title = input.title.trim()
  if (typeof input.body === 'string') payload.body = input.body
  if (input.state !== undefined) {
    if (input.state !== 'open' && input.state !== 'closed') {
      throw new Error('PR 目标状态无效，仅支持 open 或 closed。')
    }
    payload.state = input.state
  }
  const draft = requireOptionalBoolean(input.draft, 'draft')
  const closeIssue = requireOptionalBoolean(input.closeRelatedIssue, 'closeRelatedIssue')
  const squash = requireOptionalBoolean(input.squash, 'squash')
  if (draft !== undefined) payload.draft = draft
  if (closeIssue !== undefined) payload.close_related_issue = closeIssue
  if (squash !== undefined) payload.squash = squash
  const clearLabels = requireOptionalBoolean(input.clearLabels, 'clearLabels')
  if (Array.isArray(input.labels) || typeof input.labels === 'string') {
    const normalized = (Array.isArray(input.labels) ? input.labels : input.labels.split(','))
      .map(v => typeof v === 'string' ? v.trim() : '')
      .filter(Boolean)
    if (!normalized.length && clearLabels !== true) {
      throw new Error('清空 PR 标签需要显式确认（clearLabels: true），防止普通编辑误清空标签。')
    }
    payload.labels = normalized.join(',')
  }
  if (input.milestoneNumber !== undefined && input.milestoneNumber !== null && input.milestoneNumber !== '') {
    payload.milestone_number = requirePositiveInt(input.milestoneNumber, '里程碑编号')
  }
  const { data } = await giteeRequest({ method: 'PATCH', path: `/repos/${owner}/${repo}/pulls/${number}`, body: payload, token: tok })
  return { repository, pull: mapPrDetail(data, repository) }
}

export async function mergePull(input, token) {
  const tok = requireToken(token, '合并 Pull Request')
  const { repository, owner, repo } = requireRepository(input?.repository)
  const number = requirePrNumber(input?.number)
  const mergeMethod = input?.mergeMethod || 'merge'
  if (!['merge', 'squash', 'rebase'].includes(mergeMethod)) {
    throw new Error('合并方式无效，仅支持 merge、squash 或 rebase。')
  }
  const payload = { merge_method: mergeMethod }
  const prune = requireOptionalBoolean(input?.pruneSourceBranch, 'pruneSourceBranch')
  const closeIssue = requireOptionalBoolean(input?.closeRelatedIssue, 'closeRelatedIssue')
  if (prune !== undefined) payload.prune_source_branch = prune
  if (closeIssue !== undefined) payload.close_related_issue = closeIssue
  if (typeof input.title === 'string' && input.title.trim()) payload.title = input.title.trim()
  if (typeof input.description === 'string' && input.description.trim()) payload.description = input.description.trim()
  const { data } = await giteeRequest({
    method: 'PUT',
    path: `/repos/${owner}/${repo}/pulls/${number}/merge`,
    body: payload,
    token: tok
  })
  const merged = data && typeof data === 'object' && 'merged' in data ? data.merged === true : true
  return {
    repository,
    number,
    merged,
    sha: cleanText(data?.sha),
    message: cleanText(data?.message, merged ? 'Pull Request 已合并。' : 'Pull Request 未完成合并。')
  }
}

export async function reviewPull(input, token) {
  const tok = requireToken(token, '审查 Pull Request')
  const { repository, owner, repo } = requireRepository(input?.repository)
  const number = requirePrNumber(input?.number)
  const force = requireOptionalBoolean(input?.force, 'force') ?? false
  await giteeRequest({
    method: 'POST',
    path: `/repos/${owner}/${repo}/pulls/${number}/review`,
    body: { force },
    token: tok,
    expectEmpty: true
  })
  return { repository, number, reviewed: true, force }
}

export async function testPull(input, token) {
  const tok = requireToken(token, '测试通过 Pull Request')
  const { repository, owner, repo } = requireRepository(input?.repository)
  const number = requirePrNumber(input?.number)
  const force = requireOptionalBoolean(input?.force, 'force') ?? false
  await giteeRequest({
    method: 'POST',
    path: `/repos/${owner}/${repo}/pulls/${number}/test`,
    body: { force },
    token: tok,
    expectEmpty: true
  })
  return { repository, number, tested: true, force }
}

export async function managePullReviewers(input, token) {
  const tok = requireToken(token, '管理 PR 审查/测试人员')
  const { repository, owner, repo } = requireRepository(input?.repository)
  const number = requirePrNumber(input?.number)
  const role = input?.role
  if (role !== 'assignees' && role !== 'testers') {
    throw new Error('人员角色无效，仅支持 assignees 或 testers。')
  }
  const action = input?.action
  if (action !== 'add' && action !== 'remove') {
    throw new Error('人员操作类型无效，仅支持 add 或 remove。')
  }
  const users = Array.isArray(input?.users)
    ? input.users.map(u => typeof u === 'string' ? u.trim() : '').filter(Boolean)
    : typeof input?.users === 'string'
      ? input.users.split(',').map(u => u.trim()).filter(Boolean)
      : []
  if (!users.length) throw new Error('请指定至少一个用户名。')
  const joined = users.join(',')
  if (action === 'remove') {
    await giteeRequest({
      method: 'DELETE',
      path: `/repos/${owner}/${repo}/pulls/${number}/${role}`,
      query: { [role]: joined },
      token: tok,
      expectEmpty: true
    })
  } else {
    await giteeRequest({
      method: 'POST',
      path: `/repos/${owner}/${repo}/pulls/${number}/${role}`,
      body: { [role]: joined },
      token: tok,
      expectEmpty: true
    })
  }
  return { repository, number, role, action, users }
}

export async function listPullCommits(input, token = null) {
  const { repository, owner, repo } = requireRepository(input?.repository)
  const number = requirePrNumber(input?.number)
  const { data } = await giteeRequest({ path: `/repos/${owner}/${repo}/pulls/${number}/commits`, token })
  if (!Array.isArray(data)) throw new Error('Gitee 返回的 PR 提交列表格式无效。')
  const items = data.map(row => ({
    sha: cleanText(row?.sha),
    message: cleanText(row?.commit?.message),
    author: cleanText(row?.commit?.author?.name, loginOf(row?.author)),
    date: cleanText(row?.commit?.author?.date),
    url: row?.sha ? `${API_ORIGIN}/${repository}/commit/${encodeSeg(row.sha)}` : `${API_ORIGIN}/${repository}/pulls/${number}`
  })).filter(c => c.sha)
  return { repository, number, items }
}

export async function listPullFiles(input, token = null) {
  const { repository, owner, repo } = requireRepository(input?.repository)
  const number = requirePrNumber(input?.number)
  const { data } = await giteeRequest({ path: `/repos/${owner}/${repo}/pulls/${number}/files`, token })
  if (!Array.isArray(data)) throw new Error('Gitee 返回的 PR 文件变更格式无效。')
  const items = data.map(f => ({
    filename: cleanText(f?.filename),
    status: cleanText(f?.status),
    additions: typeof f?.additions === 'number' ? f.additions : Number(f?.additions) || 0,
    deletions: typeof f?.deletions === 'number' ? f.deletions : Number(f?.deletions) || 0,
    patch: typeof f?.patch === 'string' ? f.patch : cleanText(f?.patch?.diff)
  })).filter(f => f.filename)
  return { repository, number, items }
}

export async function listPullIssues(input, token = null) {
  const { repository, owner, repo } = requireRepository(input?.repository)
  const number = requirePrNumber(input?.number)
  const { page, perPage } = normalizePage(input?.page ?? 1, input?.perPage ?? 30)
  const { data, response } = await giteeRequest({
    path: `/repos/${owner}/${repo}/pulls/${number}/issues`,
    query: { page, per_page: perPage },
    token
  })
  if (!Array.isArray(data)) return { repository, number, items: [], hasNext: false }
  const items = data.flatMap(row => {
    if (!row || typeof row !== 'object' || typeof row.number !== 'string') return []
    return [{
      number: row.number,
      title: cleanText(row.title),
      state: cleanText(row.state),
      url: `${API_ORIGIN}/${repository}/issues/${row.number}`
    }]
  })
  return { repository, number, items, hasNext: hasNextPage(response, page, items.length, perPage) }
}

export async function listPullComments(input, token = null) {
  const { repository, owner, repo } = requireRepository(input?.repository)
  const number = requirePrNumber(input?.number)
  const { page, perPage } = normalizePage(input?.page ?? 1, input?.perPage ?? 30)
  const { data, response } = await giteeRequest({
    path: `/repos/${owner}/${repo}/pulls/${number}/comments`,
    query: {
      page,
      per_page: perPage,
      direction: input?.direction || 'asc',
      comment_type: input?.commentType,
      resolved: typeof input?.resolved === 'boolean' ? input.resolved : undefined
    },
    token
  })
  if (!Array.isArray(data)) throw new Error('Gitee 返回的 PR 评论列表格式无效。')
  const items = data.map(mapPrComment)
  return { repository, number, items, hasNext: hasNextPage(response, page, items.length, perPage) }
}

export async function createPullComment(input, token) {
  const tok = requireToken(token, '发表 PR 评论')
  const { repository, owner, repo } = requireRepository(input?.repository)
  const number = requirePrNumber(input?.number)
  const body = typeof input?.body === 'string' ? input.body.trim() : ''
  if (!body) throw new Error('评论内容不能为空。')
  const hasCommit = typeof input.commitId === 'string' && input.commitId.trim().length > 0
  const hasPath = typeof input.path === 'string' && input.path.trim().length > 0
  const hasPosition = input.position !== undefined && input.position !== null && input.position !== ''
  const anchorCount = Number(hasCommit) + Number(hasPath) + Number(hasPosition)
  if (anchorCount > 0 && anchorCount < 3) {
    throw new Error('代码行级评论必须同时提供 commitId、path 和 position 三个参数，普通评论请全部留空。')
  }
  const payload = { body }
  if (anchorCount === 3) {
    payload.commit_id = requireRef(input.commitId, 'commitId')
    payload.path = input.path.trim()
    payload.position = requirePositiveInt(input.position, '代码行位置')
  }
  const { data } = await giteeRequest({
    method: 'POST',
    path: `/repos/${owner}/${repo}/pulls/${number}/comments`,
    body: payload,
    token: tok
  })
  return { repository, number, comment: mapPrComment(data) }
}

export async function updatePullComment(input, token) {
  const tok = requireToken(token, '编辑 PR 评论')
  const { repository, owner, repo } = requireRepository(input?.repository)
  const id = requirePositiveInt(input?.commentId, '评论 ID')
  const body = typeof input?.body === 'string' ? input.body.trim() : ''
  if (!body) throw new Error('评论内容不能为空。')
  const { data } = await giteeRequest({
    method: 'PATCH',
    path: `/repos/${owner}/${repo}/pulls/comments/${id}`,
    body: { body },
    token: tok
  })
  return { repository, comment: mapPrComment(data) }
}

export async function deletePullComment(input, token) {
  const tok = requireToken(token, '删除 PR 评论')
  const { repository, owner, repo } = requireRepository(input?.repository)
  const id = requirePositiveInt(input?.commentId, '评论 ID')
  await giteeRequest({
    method: 'DELETE',
    path: `/repos/${owner}/${repo}/pulls/comments/${id}`,
    token: tok,
    expectEmpty: true
  })
  return { repository, commentId: id, deleted: true }
}

export async function resolvePullComment(input, token) {
  const tok = requireToken(token, '更改 PR 评论解决状态')
  const { repository, owner, repo } = requireRepository(input?.repository)
  const id = requirePositiveInt(input?.commentId, '评论 ID')
  const resolved = input?.resolved !== false
  await giteeRequest({
    method: 'PUT',
    path: `/repos/${owner}/${repo}/pulls/comments/${id}/${resolved ? 'resolve' : 'unresolve'}`,
    token: tok,
    expectEmpty: true
  })
  return { repository, commentId: id, resolved }
}

export async function setPullLabels(input, token, opts) {
  const signal = opts?.signal
  if (signal?.aborted) throw createCancelledError()
  const tok = requireToken(token, '更新 PR 标签')
  const { repository, owner, repo } = requireRepository(input?.repository)
  const number = requirePrNumber(input?.number)
  const mode = input?.mode
  if (mode !== 'add' && mode !== 'replace' && mode !== 'remove') {
    throw new Error('标签操作模式无效，仅支持 add、replace 或 remove。')
  }
  if (!Array.isArray(input?.labels)) {
    throw new Error('labels 参数必须为标签名称数组。')
  }
  const labels = input.labels.map(v => typeof v === 'string' ? v.trim() : '').filter(Boolean)
  if ((mode === 'add' || mode === 'remove') && !labels.length) {
    throw new Error(mode === 'remove' ? '请指定要移除的标签名称。' : '请指定至少一个要添加的标签。')
  }
  if (mode === 'replace' && !labels.length && input.clearAll !== true) {
    throw new Error('清空全部标签需要显式确认（clearAll: true），防止误清空。')
  }
  if (mode === 'remove') {
    const validated = labels.map(name => requirePathSegment(name, '标签名称'))
    const removed = []
    const failed = []
    for (const name of validated) {
      if (signal?.aborted) throw createCancelledError()
      try {
        await giteeRequest({
          method: 'DELETE',
          path: `/repos/${owner}/${repo}/pulls/${number}/labels/${encodeSeg(name)}`,
          token: tok,
          expectEmpty: true
        })
        removed.push(name)
      } catch (err) {
        failed.push({ name, error: err instanceof Error ? err.message : String(err) })
      }
    }
    if (failed.length && !removed.length) throw new Error(failed[0].error)
    return { repository, number, labels: removed, removed, failed, mode }
  }
  const method = mode === 'add' ? 'POST' : 'PUT'
  const { data } = await giteeRequest({
    method,
    path: `/repos/${owner}/${repo}/pulls/${number}/labels`,
    body: labels,
    token: tok
  })
  return { repository, number, labels: mapLabels(data).map(l => l.name), mode }
}
