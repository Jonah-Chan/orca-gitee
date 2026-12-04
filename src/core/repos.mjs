import {
  API_ORIGIN, cleanText, createCancelledError, encodeSeg, giteeRequest, hasNextPage, loginOf,
  mapLabels, normalizePage, requireRef, requireRepository, requireToken
} from './http.mjs'

export async function getCurrentUser(token) {
  const tok = requireToken(token, '查询当前登录用户')
  const { data } = await giteeRequest({ path: '/user', token: tok })
  if (!data || typeof data !== 'object' || typeof data.login !== 'string') {
    throw new Error('Gitee 返回的用户信息格式无效。')
  }
  return {
    id: typeof data.id === 'number' ? data.id : 0,
    login: data.login,
    name: cleanText(data.name, data.login),
    email: cleanText(data.email),
    url: `${API_ORIGIN}/${encodeSeg(data.login)}`
  }
}

export async function getRepository(repoInput, token = null, opts) {
  const { repository, owner, repo } = requireRepository(repoInput)
  const { data } = await giteeRequest({ path: `/repos/${owner}/${repo}`, token, signal: opts?.signal })
  if (!data || typeof data !== 'object' || typeof data.full_name !== 'string') {
    throw new Error('Gitee 返回的仓库信息格式无效。')
  }
  return {
    repository,
    fullName: data.full_name,
    name: cleanText(data.name, repo),
    description: cleanText(data.description),
    defaultBranch: cleanText(data.default_branch),
    private: Boolean(data.private),
    fork: Boolean(data.fork),
    stars: typeof data.stargazers_count === 'number' ? data.stargazers_count : 0,
    forks: typeof data.forks_count === 'number' ? data.forks_count : 0,
    openIssues: typeof data.open_issues_count === 'number' ? data.open_issues_count : 0,
    pushedAt: cleanText(data.pushed_at),
    updatedAt: cleanText(data.updated_at),
    permissions: {
      admin: Boolean(data.permission?.admin),
      push: Boolean(data.permission?.push),
      pull: Boolean(data.permission?.pull)
    },
    url: `${API_ORIGIN}/${repository}`
  }
}

export async function listUserRepositories(input = {}, token) {
  const tok = requireToken(token, '列出我的仓库')
  const { page, perPage } = normalizePage(input.page ?? 1, input.perPage ?? 20)
  const { data, response } = await giteeRequest({
    path: '/user/repos',
    query: {
      visibility: input.visibility || 'all',
      sort: input.sort || 'updated',
      direction: input.direction || 'desc',
      q: input.q,
      page,
      per_page: perPage
    },
    token: tok
  })
  if (!Array.isArray(data)) throw new Error('Gitee 返回的仓库列表格式无效。')
  const items = data.map(row => ({
    repository: cleanText(row?.full_name),
    description: cleanText(row?.description),
    defaultBranch: cleanText(row?.default_branch),
    private: Boolean(row?.private),
    stars: typeof row?.stargazers_count === 'number' ? row.stargazers_count : 0,
    updatedAt: cleanText(row?.updated_at),
    url: row?.full_name ? `${API_ORIGIN}/${row.full_name}` : API_ORIGIN
  })).filter(r => r.repository)
  return { items, hasNext: hasNextPage(response, page, items.length, perPage) }
}

export async function listBranches(repoInput, input = {}, token = null) {
  const { repository, owner, repo } = requireRepository(repoInput)
  const { page, perPage } = normalizePage(input.page ?? 1, input.perPage ?? 30)
  const { data, response } = await giteeRequest({
    path: `/repos/${owner}/${repo}/branches`,
    query: { sort: input.sort || 'updated', direction: input.direction || 'desc', page, per_page: perPage },
    token
  })
  if (!Array.isArray(data)) throw new Error('Gitee 返回的分支列表格式无效。')
  const items = data.map(row => ({
    name: cleanText(row?.name),
    sha: cleanText(row?.commit?.sha),
    protected: Boolean(row?.protected),
    url: `${API_ORIGIN}/${repository}/tree/${encodeSeg(cleanText(row?.name))}`
  })).filter(b => b.name)
  return { repository, items, hasNext: hasNextPage(response, page, items.length, perPage) }
}

export async function createBranch(input, token, opts) {
  const signal = opts?.signal
  if (signal?.aborted) throw createCancelledError()
  const tok = requireToken(token, '创建分支')
  const { repository, owner, repo } = requireRepository(input?.repository)
  const branchName = requireRef(input?.branchName, '新分支名')
  let refs = typeof input?.refs === 'string' && input.refs.trim() ? requireRef(input.refs, '起点分支或提交') : ''
  if (!refs) {
    const repoDetail = await getRepository(repository, tok, { signal })
    if (signal?.aborted) throw createCancelledError()
    if (!repoDetail.defaultBranch) throw new Error('无法确定仓库默认分支，请显式传入 refs。')
    refs = requireRef(repoDetail.defaultBranch, '仓库默认分支')
  }
  if (signal?.aborted) throw createCancelledError()
  const { data } = await giteeRequest({
    method: 'POST',
    path: `/repos/${owner}/${repo}/branches`,
    body: { branch_name: branchName, refs },
    token: tok
  })
  return {
    repository,
    name: cleanText(data?.name, branchName),
    sha: cleanText(data?.commit?.sha),
    protected: Boolean(data?.protected),
    url: `${API_ORIGIN}/${repository}/tree/${encodeSeg(branchName)}`
  }
}

export async function listLabels(repoInput, token = null) {
  const { repository, owner, repo } = requireRepository(repoInput)
  const { data } = await giteeRequest({ path: `/repos/${owner}/${repo}/labels`, token })
  return { repository, items: mapLabels(data) }
}

export async function listMilestones(repoInput, input = {}, token = null) {
  const { repository, owner, repo } = requireRepository(repoInput)
  const { page, perPage } = normalizePage(input.page ?? 1, input.perPage ?? 30)
  const { data, response } = await giteeRequest({
    path: `/repos/${owner}/${repo}/milestones`,
    query: { state: input.state || 'open', page, per_page: perPage },
    token
  })
  if (!Array.isArray(data)) throw new Error('Gitee 返回的里程碑格式无效。')
  const items = data.map(row => ({
    number: Number(row?.number) || 0,
    title: cleanText(row?.title),
    state: cleanText(row?.state),
    dueOn: cleanText(row?.due_on) || null,
    openIssues: typeof row?.open_issues === 'number' ? row.open_issues : 0,
    closedIssues: typeof row?.closed_issues === 'number' ? row.closed_issues : 0
  })).filter(m => m.number > 0)
  return { repository, items, hasNext: hasNextPage(response, page, items.length, perPage) }
}

export async function listCollaborators(repoInput, input = {}, token = null) {
  const { repository, owner, repo } = requireRepository(repoInput)
  const { page, perPage } = normalizePage(input.page ?? 1, input.perPage ?? 30)
  const { data, response } = await giteeRequest({
    path: `/repos/${owner}/${repo}/collaborators`,
    query: { page, per_page: perPage },
    token
  })
  if (!Array.isArray(data)) throw new Error('Gitee 返回的仓库成员格式无效。')
  const items = data.map(row => ({
    login: loginOf(row, ''),
    name: cleanText(row?.name, loginOf(row, '')),
    admin: Boolean(row?.permissions?.admin),
    push: Boolean(row?.permissions?.push)
  })).filter(u => u.login)
  return { repository, items, hasNext: hasNextPage(response, page, items.length, perPage) }
}

export async function listCommits(input, token = null) {
  const { repository, owner, repo } = requireRepository(input?.repository)
  const { page, perPage } = normalizePage(input?.page ?? 1, input?.perPage ?? 20)
  const { data, response } = await giteeRequest({
    path: `/repos/${owner}/${repo}/commits`,
    query: { sha: input?.sha, path: input?.path, author: input?.author, page, per_page: perPage },
    token
  })
  if (!Array.isArray(data)) throw new Error('Gitee 返回的提交列表格式无效。')
  const items = data.map(row => ({
    sha: cleanText(row?.sha),
    message: cleanText(row?.commit?.message),
    author: cleanText(row?.commit?.author?.name, loginOf(row?.author)),
    date: cleanText(row?.commit?.author?.date),
    url: row?.sha ? `${API_ORIGIN}/${repository}/commit/${encodeSeg(row.sha)}` : `${API_ORIGIN}/${repository}`
  })).filter(c => c.sha)
  return { repository, items, hasNext: hasNextPage(response, page, items.length, perPage) }
}

export async function getCommit(input, token = null) {
  const { repository, owner, repo } = requireRepository(input?.repository)
  const sha = requireRef(input?.sha, '提交 SHA')
  const { data } = await giteeRequest({ path: `/repos/${owner}/${repo}/commits/${encodeSeg(sha)}`, token })
  if (!data || typeof data !== 'object' || typeof data.sha !== 'string') {
    throw new Error('Gitee 返回的提交详情格式无效。')
  }
  const files = Array.isArray(data.files) ? data.files.map(f => ({
    filename: cleanText(f?.filename),
    status: cleanText(f?.status),
    additions: typeof f?.additions === 'number' ? f.additions : 0,
    deletions: typeof f?.deletions === 'number' ? f.deletions : 0,
    patch: cleanText(f?.patch)
  })) : []
  return {
    repository,
    commit: {
      sha: data.sha,
      message: cleanText(data.commit?.message),
      author: cleanText(data.commit?.author?.name, loginOf(data.author)),
      date: cleanText(data.commit?.author?.date),
      stats: data.stats && typeof data.stats === 'object'
        ? { additions: Number(data.stats.additions) || 0, deletions: Number(data.stats.deletions) || 0, total: Number(data.stats.total) || 0 }
        : null,
      files,
      url: `${API_ORIGIN}/${repository}/commit/${encodeSeg(data.sha)}`
    }
  }
}

export async function compareRefs(input, token = null) {
  const { repository, owner, repo } = requireRepository(input?.repository)
  const base = requireRef(input?.base, '基准引用')
  const head = requireRef(input?.head, '目标引用')
  const { data } = await giteeRequest({
    path: `/repos/${owner}/${repo}/compare/${encodeSeg(base)}...${encodeSeg(head)}`,
    token
  })
  if (!data || typeof data !== 'object') throw new Error('Gitee 返回的比较数据格式无效。')
  const commits = Array.isArray(data.commits) ? data.commits.map(row => ({
    sha: cleanText(row?.sha),
    message: cleanText(row?.commit?.message),
    author: cleanText(row?.commit?.author?.name, loginOf(row?.author)),
    date: cleanText(row?.commit?.author?.date)
  })) : []
  const files = Array.isArray(data.files) ? data.files.map(f => ({
    filename: cleanText(f?.filename),
    status: cleanText(f?.status),
    additions: typeof f?.additions === 'number' ? f.additions : 0,
    deletions: typeof f?.deletions === 'number' ? f.deletions : 0,
    patch: cleanText(f?.patch),
    truncated: Boolean(f?.truncated)
  })) : []
  return { repository, base, head, truncated: Boolean(data.truncated), commits, files }
}

export async function getFileContent(input, token = null) {
  const { repository, owner, repo } = requireRepository(input?.repository)
  const rawPath = typeof input?.path === 'string' ? input.path.replace(/^\/+/, '') : ''
  const segments = rawPath ? rawPath.split('/') : []
  if (segments.some(seg => !seg || seg === '.' || seg === '..' || /[\\\x00-\x1f\x7f]/.test(seg))) {
    throw new Error('文件路径无效，禁止包含空段、点段或控制字符。')
  }
  const encodedPath = segments.length ? '/' + segments.map(encodeSeg).join('/') : ''
  const { data } = await giteeRequest({
    path: `/repos/${owner}/${repo}/contents${encodedPath}`,
    query: { ref: input?.ref },
    token
  })
  if (Array.isArray(data)) {
    return {
      repository,
      kind: 'dir',
      path: rawPath,
      entries: data.map(e => ({
        name: cleanText(e?.name),
        path: cleanText(e?.path),
        type: cleanText(e?.type),
        size: typeof e?.size === 'number' ? e.size : 0,
        sha: cleanText(e?.sha)
      }))
    }
  }
  if (!data || typeof data !== 'object') throw new Error('Gitee 返回的文件内容格式无效。')
  const encoding = cleanText(data.encoding)
  let content = cleanText(data.content)
  let contentBase64 = null
  let isBinary = false
  if (typeof data.content === 'string' && encoding === 'base64') {
    const cleanB64 = data.content.replace(/\s+/g, '')
    const buf = Buffer.from(cleanB64, 'base64')
    isBinary = buf.includes(0)
    contentBase64 = cleanB64
    content = isBinary ? '' : buf.toString('utf8')
  }
  return {
    repository,
    kind: 'file',
    path: cleanText(data.path, rawPath),
    name: cleanText(data.name),
    sha: cleanText(data.sha),
    size: typeof data.size === 'number' ? data.size : content.length,
    encoding: encoding || 'utf8',
    isBinary,
    content,
    contentBase64
  }
}

export async function listCheckRuns(input, token = null) {
  const { repository, owner, repo } = requireRepository(input?.repository)
  const ref = requireRef(input?.ref, '提交或分支引用')
  const { page, perPage } = normalizePage(input?.page ?? 1, input?.perPage ?? 30)
  const { data } = await giteeRequest({
    path: `/repos/${owner}/${repo}/commits/${encodeSeg(ref)}/check-runs`,
    query: {
      pull_request_id: input?.pullRequestId,
      check_name: input?.checkName,
      status: input?.status,
      filter: input?.filter || 'latest',
      page,
      per_page: perPage
    },
    token
  })
  const rows = Array.isArray(data?.check_runs) ? data.check_runs : Array.isArray(data) ? data : []
  const items = rows.map(r => ({
    id: Number(r?.id) || 0,
    name: cleanText(r?.name),
    status: cleanText(r?.status),
    conclusion: cleanText(r?.conclusion) || null,
    startedAt: cleanText(r?.started_at) || null,
    completedAt: cleanText(r?.completed_at) || null,
    detailsUrl: cleanText(r?.details_url) || cleanText(r?.html_url) || null,
    summary: cleanText(r?.output?.summary) || cleanText(r?.output?.title) || ''
  }))
  return { repository, ref, totalCount: typeof data?.total_count === 'number' ? data.total_count : items.length, items }
}

export async function listReleases(input, token = null) {
  const { repository, owner, repo } = requireRepository(input?.repository)
  const { page, perPage } = normalizePage(input?.page ?? 1, input?.perPage ?? 20)
  const { data, response } = await giteeRequest({
    path: `/repos/${owner}/${repo}/releases`,
    query: { page, per_page: perPage, direction: input?.direction || 'desc' },
    token
  })
  if (!Array.isArray(data)) throw new Error('Gitee 返回的 Release 列表格式无效。')
  const items = data.map(r => ({
    id: Number(r?.id) || 0,
    tagName: cleanText(r?.tag_name),
    name: cleanText(r?.name),
    body: cleanText(r?.body),
    prerelease: Boolean(r?.prerelease),
    targetCommitish: cleanText(r?.target_commitish),
    author: loginOf(r?.author),
    createdAt: cleanText(r?.created_at),
    url: `${API_ORIGIN}/${repository}/releases/tag/${encodeSeg(cleanText(r?.tag_name))}`
  }))
  return { repository, items, hasNext: hasNextPage(response, page, items.length, perPage) }
}

export async function createRelease(input, token, opts) {
  const signal = opts?.signal
  if (signal?.aborted) throw createCancelledError()
  const tok = requireToken(token, '创建 Release')
  const { repository, owner, repo } = requireRepository(input?.repository)
  const tagName = requireRef(input?.tagName, 'Tag 名称')
  const name = typeof input?.name === 'string' && input.name.trim() ? input.name.trim() : tagName
  let target = typeof input?.targetCommitish === 'string' && input.targetCommitish.trim()
    ? requireRef(input.targetCommitish, '目标分支或提交')
    : ''
  if (!target) {
    const repoDetail = await getRepository(repository, tok, { signal })
    if (signal?.aborted) throw createCancelledError()
    if (!repoDetail.defaultBranch) throw new Error('无法确定仓库默认分支，请显式传入 targetCommitish。')
    target = requireRef(repoDetail.defaultBranch, '仓库默认分支')
  }
  if (signal?.aborted) throw createCancelledError()
  const { data } = await giteeRequest({
    method: 'POST',
    path: `/repos/${owner}/${repo}/releases`,
    body: {
      tag_name: tagName,
      name,
      body: typeof input?.body === 'string' ? input.body : '',
      prerelease: Boolean(input?.prerelease),
      target_commitish: target
    },
    token: tok
  })
  return {
    repository,
    release: {
      id: Number(data?.id) || 0,
      tagName: cleanText(data?.tag_name, tagName),
      name: cleanText(data?.name, name),
      body: cleanText(data?.body),
      prerelease: Boolean(data?.prerelease),
      targetCommitish: cleanText(data?.target_commitish, target),
      url: `${API_ORIGIN}/${repository}/releases/tag/${encodeSeg(tagName)}`
    }
  }
}

export async function searchIssues(input, token = null) {
  const q = typeof input?.q === 'string' ? input.q.trim() : ''
  if (!q) throw new Error('搜索关键词不能为空。')
  const { page, perPage } = normalizePage(input?.page ?? 1, input?.perPage ?? 20)
  const repo = input?.repository ? requireRepository(input.repository).repository : undefined
  const { data, response } = await giteeRequest({
    path: '/search/issues',
    query: {
      q,
      repo,
      state: input?.state,
      label: input?.label,
      author: input?.author,
      assignee: input?.assignee,
      sort: input?.sort,
      order: input?.order || 'desc',
      page,
      per_page: perPage
    },
    token
  })
  if (!Array.isArray(data)) throw new Error('Gitee 返回的搜索结果格式无效。')
  const items = data.flatMap(row => {
    const repoPath = cleanText(row?.repository?.full_name) || repo || ''
    const num = cleanText(row?.number)
    if (!num) return []
    return [{
      repository: repoPath,
      number: num,
      title: cleanText(row?.title),
      state: cleanText(row?.state),
      author: loginOf(row?.user),
      labels: mapLabels(row?.labels),
      updatedAt: cleanText(row?.updated_at),
      url: repoPath ? `${API_ORIGIN}/${repoPath}/issues/${num}` : API_ORIGIN
    }]
  })
  return { items, hasNext: hasNextPage(response, page, items.length, perPage) }
}

export async function searchRepositories(input, token = null) {
  const q = typeof input?.q === 'string' ? input.q.trim() : ''
  if (!q) throw new Error('搜索关键词不能为空。')
  const { page, perPage } = normalizePage(input?.page ?? 1, input?.perPage ?? 20)
  const { data, response } = await giteeRequest({
    path: '/search/repositories',
    query: { q, owner: input?.owner, sort: input?.sort, order: input?.order || 'desc', page, per_page: perPage },
    token
  })
  if (!Array.isArray(data)) throw new Error('Gitee 返回的仓库搜索结果格式无效。')
  const items = data.map(r => ({
    repository: cleanText(r?.full_name),
    description: cleanText(r?.description),
    defaultBranch: cleanText(r?.default_branch),
    private: Boolean(r?.private),
    stars: typeof r?.stargazers_count === 'number' ? r.stargazers_count : 0,
    updatedAt: cleanText(r?.updated_at),
    url: r?.full_name ? `${API_ORIGIN}/${r.full_name}` : API_ORIGIN
  })).filter(r => r.repository)
  return { items, hasNext: hasNextPage(response, page, items.length, perPage) }
}
