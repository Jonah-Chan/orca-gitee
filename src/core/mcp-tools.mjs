const repoProp = {
  type: 'string',
  description: 'Gitee 仓库（owner/repo 或克隆地址）；省略时自动使用当前 Orca 工作区或 Git 目录检测到的仓库。'
}

const labelsFilterProp = {
  oneOf: [
    { type: 'string', description: '逗号分隔的标签名称' },
    { type: 'array', items: { type: 'string' }, description: '标签名称数组' }
  ],
  description: '按标签筛选（支持逗号分隔字符串或标签名称数组）'
}

const READ_ONLY = Object.freeze({
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true
})

const WRITE_ADDITIVE = Object.freeze({
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true
})

const WRITE_IDEMPOTENT = Object.freeze({
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true
})

const DESTRUCTIVE = Object.freeze({
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true
})

const DESTRUCTIVE_IDEMPOTENT = Object.freeze({
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: true
})

const REVIEW_KINDS = new Set([
  'review', 'test', 'add_reviewers', 'remove_reviewers', 'add_testers', 'remove_testers'
])

const LABEL_MODES = new Set(['add', 'replace', 'remove'])

function obj(properties, required = []) {
  const schema = { type: 'object', properties, additionalProperties: false }
  if (required.length) schema.required = required
  return schema
}

function validateLabelMutationInput(args) {
  const mode = args?.mode
  if (typeof mode !== 'string' || !LABEL_MODES.has(mode)) {
    throw new Error('必须显式提供有效的 mode 参数：add、replace 或 remove。')
  }
  if (!Array.isArray(args?.labels)) {
    throw new Error('labels 参数必须为标签名称数组。')
  }
  const labels = args.labels.map(v => typeof v === 'string' ? v.trim() : '').filter(Boolean)
  if ((mode === 'add' || mode === 'remove') && !labels.length) {
    throw new Error(mode === 'remove' ? '请指定至少一个要移除的标签。' : '请指定至少一个要添加的标签。')
  }
  if (mode === 'replace' && !labels.length && args.clearAll !== true) {
    throw new Error('清空全部标签需要显式确认（clearAll: true），防止误清空。')
  }
  return { ...args, labels, mode }
}

function truncatePullDetailOutput(data, args) {
  if (!data || typeof data !== 'object') return data
  const maxPatchChars = args?.maxPatchChars === undefined ? 4000 : args.maxPatchChars
  if (typeof maxPatchChars !== 'number' || !Array.isArray(data.files)) return data
  const files = data.files.map(file => {
    if (!file || typeof file !== 'object' || typeof file.patch !== 'string') return file
    if (maxPatchChars === 0) {
      return file.patch ? { ...file, patch: '', truncated: true } : file
    }
    if (file.patch.length > maxPatchChars) {
      return {
        ...file,
        patch: `${file.patch.slice(0, maxPatchChars)}\n... [truncated ${file.patch.length - maxPatchChars} chars]`,
        truncated: true
      }
    }
    return file
  })
  return { ...data, files }
}

export const MCP_TOOLS = [
  {
    name: 'gitee_get_context',
    action: 'context',
    description: '获取当前 Orca 工作区/本地目录检测到的 Gitee 仓库、当前分支、默认分支、登录账号和当前分支关联的 PR 状态。',
    annotations: READ_ONLY,
    inputSchema: obj({ includeRemote: { type: 'boolean', description: '是否同时向 Gitee 查询当前用户、默认分支和当前分支 PR（默认 true）' } }),
    mapInput: args => ({ includeRemote: args?.includeRemote !== false })
  },
  {
    name: 'gitee_get_me',
    action: 'auth.status',
    description: '验证当前 Gitee 认证状态并获取已授权用户信息。',
    annotations: READ_ONLY,
    inputSchema: obj({})
  },
  {
    name: 'gitee_get_repository',
    action: 'repo.get',
    description: '获取 Gitee 仓库详细信息（默认分支、可见性、描述、星标/Fork 数、权限等）。',
    annotations: READ_ONLY,
    inputSchema: obj({ repository: repoProp })
  },
  {
    name: 'gitee_list_repositories',
    action: 'repo.list',
    description: '列出当前已认证用户的 Gitee 仓库（支持可见性和关键词筛选）。',
    annotations: READ_ONLY,
    inputSchema: obj({
      visibility: { type: 'string', enum: ['all', 'public', 'private'] },
      q: { type: 'string', description: '搜索关键词' },
      sort: { type: 'string', enum: ['created', 'updated', 'pushed', 'full_name'] },
      direction: { type: 'string', enum: ['asc', 'desc'] },
      page: { type: 'integer', minimum: 1 },
      perPage: { type: 'integer', minimum: 1, maximum: 100 }
    })
  },
  {
    name: 'gitee_list_branches',
    action: 'branches.list',
    description: '列出仓库的所有分支及保护状态。',
    annotations: READ_ONLY,
    inputSchema: obj({
      repository: repoProp,
      sort: { type: 'string', enum: ['name', 'updated'] },
      direction: { type: 'string', enum: ['asc', 'desc'] },
      page: { type: 'integer', minimum: 1 },
      perPage: { type: 'integer', minimum: 1, maximum: 100 }
    })
  },
  {
    name: 'gitee_create_branch',
    action: 'branches.create',
    description: '基于指定分支或提交 SHA 在 Gitee 仓库创建新分支。',
    annotations: WRITE_ADDITIVE,
    inputSchema: obj({
      repository: repoProp,
      branchName: { type: 'string', minLength: 1, description: '新分支名称' },
      refs: { type: 'string', description: '起点分支名或提交 SHA（默认仓库默认分支）' }
    }, ['branchName'])
  },
  {
    name: 'gitee_list_commits',
    action: 'commits.list',
    description: '列出仓库提交历史，可按分支/SHA、路径、作者过滤。',
    annotations: READ_ONLY,
    inputSchema: obj({
      repository: repoProp,
      sha: { type: 'string', description: '分支名或提交 SHA' },
      path: { type: 'string', description: '限定文件路径' },
      author: { type: 'string', description: '提交作者' },
      page: { type: 'integer', minimum: 1 },
      perPage: { type: 'integer', minimum: 1, maximum: 100 }
    })
  },
  {
    name: 'gitee_get_commit',
    action: 'commits.get',
    description: '获取单个提交的详细信息、变更统计与文件 diff。',
    annotations: READ_ONLY,
    inputSchema: obj({
      repository: repoProp,
      sha: { type: 'string', minLength: 1, description: '提交 SHA、分支名或 Tag' }
    }, ['sha'])
  },
  {
    name: 'gitee_compare_commits',
    action: 'commits.compare',
    description: '比较两个分支或提交（base...head）之间的提交列表和文件差异。',
    annotations: READ_ONLY,
    inputSchema: obj({
      repository: repoProp,
      base: { type: 'string', minLength: 1, description: '基准分支或提交' },
      head: { type: 'string', minLength: 1, description: '目标分支或提交' }
    }, ['base', 'head'])
  },
  {
    name: 'gitee_get_file_contents',
    action: 'contents.get',
    description: '读取 Gitee 仓库指定路径的文件内容或目录列表。',
    annotations: READ_ONLY,
    inputSchema: obj({
      repository: repoProp,
      path: { type: 'string', description: '仓库内文件或目录路径（空字符串表示根目录）' },
      ref: { type: 'string', description: '分支名、Tag 或提交 SHA' }
    })
  },
  {
    name: 'gitee_list_check_runs',
    action: 'checks.list',
    description: '查询指定提交或分支的 CI/检查项（check-runs）状态。',
    annotations: READ_ONLY,
    inputSchema: obj({
      repository: repoProp,
      ref: { type: 'string', minLength: 1, description: '提交 SHA 或分支名' },
      pullRequestId: { type: 'integer', minimum: 1, description: '可选 PR 编号' },
      checkName: { type: 'string', description: '按检查项名称筛选' },
      status: { type: 'string', enum: ['expected', 'queued', 'in_progress', 'completed'] },
      filter: { type: 'string', enum: ['latest', 'all'], description: '筛选模式（默认 latest）' },
      page: { type: 'integer', minimum: 1 },
      perPage: { type: 'integer', minimum: 1, maximum: 100 }
    }, ['ref'])
  },
  {
    name: 'gitee_list_labels',
    action: 'labels.list',
    description: '列出仓库全部标签。',
    annotations: READ_ONLY,
    inputSchema: obj({ repository: repoProp })
  },
  {
    name: 'gitee_list_milestones',
    action: 'milestones.list',
    description: '列出仓库里程碑。',
    annotations: READ_ONLY,
    inputSchema: obj({
      repository: repoProp,
      state: { type: 'string', enum: ['open', 'closed', 'all'] },
      page: { type: 'integer', minimum: 1 },
      perPage: { type: 'integer', minimum: 1, maximum: 100 }
    })
  },
  {
    name: 'gitee_list_collaborators',
    action: 'collaborators.list',
    description: '列出仓库协作成员及权限。',
    annotations: READ_ONLY,
    inputSchema: obj({
      repository: repoProp,
      page: { type: 'integer', minimum: 1 },
      perPage: { type: 'integer', minimum: 1, maximum: 100 }
    })
  },
  {
    name: 'gitee_list_releases',
    action: 'releases.list',
    description: '列出仓库 Release 发布记录。',
    annotations: READ_ONLY,
    inputSchema: obj({
      repository: repoProp,
      direction: { type: 'string', enum: ['asc', 'desc'] },
      page: { type: 'integer', minimum: 1 },
      perPage: { type: 'integer', minimum: 1, maximum: 100 }
    })
  },
  {
    name: 'gitee_create_release',
    action: 'releases.create',
    description: '在 Gitee 仓库创建新的 Release 发布。',
    annotations: WRITE_ADDITIVE,
    inputSchema: obj({
      repository: repoProp,
      tagName: { type: 'string', minLength: 1, description: 'Tag 名称，如 v1.0.0' },
      name: { type: 'string', description: 'Release 标题' },
      body: { type: 'string', description: '发布说明（Markdown）' },
      targetCommitish: { type: 'string', description: '目标分支或提交 SHA（默认仓库默认分支）' },
      prerelease: { type: 'boolean', description: '是否为预发布版本' }
    }, ['tagName'])
  },
  {
    name: 'gitee_list_issues',
    action: 'issues.list',
    description: '列出或筛选 Gitee 仓库的 Issue（支持状态、标签、负责人、里程碑、关键词与分页）。',
    annotations: READ_ONLY,
    inputSchema: obj({
      repository: repoProp,
      state: { type: 'string', enum: ['open', 'progressing', 'closed', 'rejected', 'all'] },
      labels: labelsFilterProp,
      assignee: { type: 'string', description: '负责人用户名' },
      creator: { type: 'string', description: '创建者用户名' },
      milestone: { type: 'string', description: '里程碑标题或编号' },
      q: { type: 'string', description: '标题/正文搜索词' },
      sort: { type: 'string', enum: ['created', 'updated'] },
      direction: { type: 'string', enum: ['asc', 'desc'] },
      page: { type: 'integer', minimum: 1 },
      perPage: { type: 'integer', minimum: 1, maximum: 100 }
    })
  },
  {
    name: 'gitee_get_issue',
    action: 'issues.detail',
    description: '获取单个 Gitee Issue 的完整详情、评论列表以及关联的 Pull Requests。',
    annotations: READ_ONLY,
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'string', minLength: 1, description: 'Gitee Issue 编号（如 I6AB12）' }
    }, ['number'])
  },
  {
    name: 'gitee_create_issue',
    action: 'issues.create',
    description: '在 Gitee 仓库创建新的 Issue（需要已保存的 PAT 或 GITEE_TOKEN）。',
    annotations: WRITE_ADDITIVE,
    inputSchema: obj({
      repository: repoProp,
      title: { type: 'string', minLength: 1, description: 'Issue 标题' },
      body: { type: 'string', description: 'Issue 正文（Markdown）' },
      issueType: { type: 'string', description: '任务类型（如 缺陷、需求、任务）' },
      assignee: { type: 'string', description: '负责人用户名' },
      labels: { type: 'array', items: { type: 'string' }, description: '标签名称数组' },
      milestone: { type: 'integer', minimum: 1, description: '里程碑编号' },
      branch: { type: 'string', description: '关联分支名称' }
    }, ['title'])
  },
  {
    name: 'gitee_update_issue',
    action: 'issues.update',
    description: '更新 Gitee Issue 的标题、正文、状态（open/progressing/closed）、负责人、标签或里程碑。',
    annotations: WRITE_IDEMPOTENT,
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'string', minLength: 1, description: 'Issue 编号' },
      title: { type: 'string' },
      body: { type: 'string' },
      state: { type: 'string', enum: ['open', 'progressing', 'closed'] },
      assignee: { type: 'string' },
      labels: { type: 'array', items: { type: 'string' } },
      clearLabels: { type: 'boolean', description: '仅当 labels 为空数组时，需显式传 true 确认清空全部标签' },
      milestone: { type: 'integer', minimum: 1 },
      branch: { type: 'string' }
    }, ['number'])
  },
  {
    name: 'gitee_list_issue_comments',
    action: 'issues.comments.list',
    description: '获取 Gitee Issue 的评论列表。',
    annotations: READ_ONLY,
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'string', minLength: 1, description: 'Issue 编号' },
      order: { type: 'string', enum: ['asc', 'desc'], description: '排序方向（默认 asc）' },
      page: { type: 'integer', minimum: 1 },
      perPage: { type: 'integer', minimum: 1, maximum: 100 }
    }, ['number'])
  },
  {
    name: 'gitee_create_issue_comment',
    action: 'issues.comments.create',
    description: '向指定 Gitee Issue 发表新评论。',
    annotations: WRITE_ADDITIVE,
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'string', minLength: 1, description: 'Issue 编号' },
      body: { type: 'string', minLength: 1, description: '评论正文（Markdown）' }
    }, ['number', 'body'])
  },
  {
    name: 'gitee_update_issue_comment',
    action: 'issues.comments.update',
    description: '编辑已有的 Gitee Issue 评论。',
    annotations: WRITE_IDEMPOTENT,
    inputSchema: obj({
      repository: repoProp,
      commentId: { type: 'integer', minimum: 1, description: '评论 ID' },
      body: { type: 'string', minLength: 1, description: '新的评论正文' }
    }, ['commentId', 'body'])
  },
  {
    name: 'gitee_delete_issue_comment',
    action: 'issues.comments.delete',
    description: '删除指定的 Gitee Issue 评论。',
    annotations: DESTRUCTIVE_IDEMPOTENT,
    inputSchema: obj({
      repository: repoProp,
      commentId: { type: 'integer', minimum: 1, description: '评论 ID' }
    }, ['commentId'])
  },
  {
    name: 'gitee_set_issue_labels',
    action: 'issues.labels.set',
    description: '为 Gitee Issue 添加、替换或移除标签（必须显式指定 mode；清空全部标签需传 clearAll: true）。',
    annotations: DESTRUCTIVE,
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'string', minLength: 1, description: 'Issue 编号' },
      labels: { type: 'array', items: { type: 'string' }, description: '标签名列表' },
      mode: { type: 'string', enum: ['add', 'replace', 'remove'], description: '标签操作模式（必填）：add / replace / remove' },
      clearAll: { type: 'boolean', description: '仅当 mode=replace 且 labels=[] 时，需显式传 true 确认清空全部标签' }
    }, ['number', 'labels', 'mode']),
    mapInput: validateLabelMutationInput
  },
  {
    name: 'gitee_list_pull_requests',
    action: 'pulls.list',
    description: '列出或筛选 Gitee 仓库的 Pull Requests（支持状态、head/base 分支、作者、审查者、测试者、里程碑、标签与分页）。',
    annotations: READ_ONLY,
    inputSchema: obj({
      repository: repoProp,
      state: { type: 'string', enum: ['open', 'merged', 'closed', 'all'] },
      head: { type: 'string', description: '按源分支筛选' },
      base: { type: 'string', description: '按目标分支筛选' },
      author: { type: 'string' },
      assignee: { type: 'string' },
      tester: { type: 'string' },
      milestoneNumber: { type: 'integer', minimum: 1, description: '里程碑编号' },
      labels: labelsFilterProp,
      sort: { type: 'string', enum: ['created', 'updated', 'popularity', 'long-running'] },
      direction: { type: 'string', enum: ['asc', 'desc'] },
      page: { type: 'integer', minimum: 1 },
      perPage: { type: 'integer', minimum: 1, maximum: 100 }
    })
  },
  {
    name: 'gitee_get_pull_request',
    action: 'pulls.detail',
    description: '获取单个 Pull Request 的详情，可按需开关变更文件、提交记录、评论和 CI check-runs，并支持 maxPatchChars 截断超大 diff。',
    annotations: READ_ONLY,
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'integer', minimum: 1, description: 'Pull Request 编号' },
      includeFiles: { type: 'boolean', description: '是否包含变更文件与 diff（默认 true）' },
      includeCommits: { type: 'boolean', description: '是否包含提交列表（默认 true）' },
      includeComments: { type: 'boolean', description: '是否包含评论列表（默认 true）' },
      includeChecks: { type: 'boolean', description: '是否包含 CI check-runs（默认 true）' },
      maxPatchChars: { type: 'integer', minimum: 0, maximum: 200000, description: '单文件 patch 最大字符数（默认 4000，0 表示省略 patch）' }
    }, ['number']),
    mapInput: args => ({
      ...args,
      maxPatchChars: args?.maxPatchChars === undefined ? 4000 : args.maxPatchChars
    }),
    mapOutput: truncatePullDetailOutput
  },
  {
    name: 'gitee_create_pull_request',
    action: 'pulls.create',
    description: '在 Gitee 仓库创建新的 Pull Request；省略 head 时自动使用当前工作区分支，省略 base 时使用仓库默认分支。',
    annotations: WRITE_ADDITIVE,
    inputSchema: obj({
      repository: repoProp,
      title: { type: 'string', description: 'PR 标题（省略时尝试使用最近一次 commit 标题）' },
      head: { type: 'string', description: '源分支名（省略时自动使用当前分支）' },
      base: { type: 'string', description: '目标分支名（省略时自动使用仓库默认分支）' },
      body: { type: 'string', description: 'PR 说明（Markdown）' },
      issue: { type: 'string', description: '关联的 Gitee Issue 编号' },
      labels: { type: 'array', items: { type: 'string' } },
      assignees: { type: 'array', items: { type: 'string' }, description: '审查人用户名列表' },
      testers: { type: 'array', items: { type: 'string' }, description: '测试人用户名列表' },
      milestoneNumber: { type: 'integer', minimum: 1 },
      draft: { type: 'boolean', description: '是否创建为草稿 PR' },
      pruneSourceBranch: { type: 'boolean', description: '合并后是否删除源分支' },
      closeRelatedIssue: { type: 'boolean', description: '合并后是否自动关闭关联 Issue' },
      squash: { type: 'boolean', description: '是否启用扁平化合并' }
    })
  },
  {
    name: 'gitee_update_pull_request',
    action: 'pulls.update',
    description: '更新 Pull Request 的标题、描述、状态（open/closed）、草稿状态、里程碑、扁平化选项或标签。',
    annotations: WRITE_IDEMPOTENT,
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'integer', minimum: 1 },
      title: { type: 'string' },
      body: { type: 'string' },
      state: { type: 'string', enum: ['open', 'closed'] },
      draft: { type: 'boolean' },
      labels: { type: 'array', items: { type: 'string' } },
      clearLabels: { type: 'boolean', description: '仅当 labels 为空数组时，需显式传 true 确认清空全部标签' },
      milestoneNumber: { type: 'integer', minimum: 1 },
      closeRelatedIssue: { type: 'boolean' },
      squash: { type: 'boolean' }
    }, ['number'])
  },
  {
    name: 'gitee_list_pull_request_files',
    action: 'pulls.files.list',
    description: '获取 Pull Request 变更的文件列表与 diff patch 内容。',
    annotations: READ_ONLY,
    inputSchema: obj({ repository: repoProp, number: { type: 'integer', minimum: 1 } }, ['number'])
  },
  {
    name: 'gitee_list_pull_request_commits',
    action: 'pulls.commits.list',
    description: '获取 Pull Request 包含的所有提交列表。',
    annotations: READ_ONLY,
    inputSchema: obj({ repository: repoProp, number: { type: 'integer', minimum: 1 } }, ['number'])
  },
  {
    name: 'gitee_list_pull_request_comments',
    action: 'pulls.comments.list',
    description: '获取 Pull Request 的普通讨论评论和代码行评审评论。',
    annotations: READ_ONLY,
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'integer', minimum: 1 },
      commentType: { type: 'string', enum: ['diff_comment', 'pr_comment'] },
      resolved: { type: 'boolean' },
      direction: { type: 'string', enum: ['asc', 'desc'], description: '排序方向（默认 asc）' },
      page: { type: 'integer', minimum: 1 },
      perPage: { type: 'integer', minimum: 1, maximum: 100 }
    }, ['number'])
  },
  {
    name: 'gitee_create_pull_request_comment',
    action: 'pulls.comments.create',
    description: '在 Pull Request 中发表普通评论，或同时指定 commitId、path、position 发表代码行评审评论。',
    annotations: WRITE_ADDITIVE,
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'integer', minimum: 1 },
      body: { type: 'string', minLength: 1, description: '评论内容（Markdown）' },
      commitId: { type: 'string', description: '可选：行级评论对应的 commit SHA' },
      path: { type: 'string', description: '可选：行级评论对应的文件路径' },
      position: { type: 'integer', minimum: 1, description: '可选：diff 中的行位置' }
    }, ['number', 'body'])
  },
  {
    name: 'gitee_update_pull_request_comment',
    action: 'pulls.comments.update',
    description: '编辑已有的 Gitee Pull Request 评论。',
    annotations: WRITE_IDEMPOTENT,
    inputSchema: obj({
      repository: repoProp,
      commentId: { type: 'integer', minimum: 1, description: '评论 ID' },
      body: { type: 'string', minLength: 1, description: '新的评论正文（Markdown）' }
    }, ['commentId', 'body'])
  },
  {
    name: 'gitee_delete_pull_request_comment',
    action: 'pulls.comments.delete',
    description: '删除指定的 Gitee Pull Request 评论。',
    annotations: DESTRUCTIVE_IDEMPOTENT,
    inputSchema: obj({
      repository: repoProp,
      commentId: { type: 'integer', minimum: 1, description: '评论 ID' }
    }, ['commentId'])
  },
  {
    name: 'gitee_resolve_pull_request_comment',
    action: 'pulls.comments.resolve',
    description: '将 Pull Request 代码行评论标记为已解决或未解决。',
    annotations: WRITE_IDEMPOTENT,
    inputSchema: obj({
      repository: repoProp,
      commentId: { type: 'integer', minimum: 1 },
      resolved: { type: 'boolean', description: 'true 标记已解决，false 标记未解决' }
    }, ['commentId'])
  },
  {
    name: 'gitee_review_pull_request',
    action: 'pulls.review',
    description: '对 Pull Request 执行审查通过（review）或测试通过（test），或指派/移除审查者或测试者（必须显式提供 kind）。',
    annotations: WRITE_ADDITIVE,
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'integer', minimum: 1 },
      kind: { type: 'string', enum: ['review', 'test', 'add_reviewers', 'remove_reviewers', 'add_testers', 'remove_testers'], description: '评审操作类型（必填）' },
      force: { type: 'boolean', description: '审查/测试通过时是否强制通过' },
      users: { type: 'array', minItems: 1, items: { type: 'string' }, description: '指派或移除的用户名列表（add_*/remove_* 必填）' }
    }, ['number', 'kind']),
    resolveAction: args => {
      const kind = args?.kind
      if (typeof kind !== 'string' || !REVIEW_KINDS.has(kind)) {
        throw new Error(`必须显式指定有效的 kind：${[...REVIEW_KINDS].join(' | ')}。`)
      }
      if (args.force !== undefined && typeof args.force !== 'boolean') {
        throw new Error('force 参数必须为布尔值（true 或 false）。')
      }
      if (kind === 'review') {
        return { action: 'pulls.review', input: { repository: args.repository, number: args.number, force: args.force } }
      }
      if (kind === 'test') {
        return { action: 'pulls.test', input: { repository: args.repository, number: args.number, force: args.force } }
      }
      const users = Array.isArray(args.users)
        ? args.users.map(u => typeof u === 'string' ? u.trim() : '').filter(Boolean)
        : []
      if (!users.length) {
        throw new Error(`kind=${kind} 时必须提供非空的 users 用户名列表。`)
      }
      if (kind === 'add_reviewers' || kind === 'remove_reviewers') {
        return { action: 'pulls.reviewers', input: { repository: args.repository, number: args.number, role: 'assignees', action: kind === 'add_reviewers' ? 'add' : 'remove', users } }
      }
      return { action: 'pulls.reviewers', input: { repository: args.repository, number: args.number, role: 'testers', action: kind === 'add_testers' ? 'add' : 'remove', users } }
    }
  },
  {
    name: 'gitee_merge_pull_request',
    action: 'pulls.merge',
    description: '合并指定的 Gitee Pull Request（支持 merge / squash / rebase、删源分支与自动关闭关联 Issue）。',
    annotations: DESTRUCTIVE,
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'integer', minimum: 1 },
      mergeMethod: { type: 'string', enum: ['merge', 'squash', 'rebase'] },
      pruneSourceBranch: { type: 'boolean' },
      closeRelatedIssue: { type: 'boolean' },
      title: { type: 'string', description: '自定义合并提交标题' },
      description: { type: 'string', description: '自定义合并提交说明' }
    }, ['number'])
  },
  {
    name: 'gitee_set_pull_request_labels',
    action: 'pulls.labels.set',
    description: '为 Pull Request 添加、替换或移除标签（必须显式指定 mode；清空全部标签需传 clearAll: true）。',
    annotations: DESTRUCTIVE,
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'integer', minimum: 1 },
      labels: { type: 'array', items: { type: 'string' } },
      mode: { type: 'string', enum: ['add', 'replace', 'remove'], description: '标签操作模式（必填）：add / replace / remove' },
      clearAll: { type: 'boolean', description: '仅当 mode=replace 且 labels=[] 时，需显式传 true 确认清空全部标签' }
    }, ['number', 'labels', 'mode']),
    mapInput: validateLabelMutationInput
  },
  {
    name: 'gitee_search_issues',
    action: 'search.issues',
    description: '按关键词搜索 Gitee Issues（可限定仓库、状态、标签、作者、负责人与排序）。',
    annotations: READ_ONLY,
    inputSchema: obj({
      q: { type: 'string', minLength: 1, description: '搜索关键词' },
      repository: repoProp,
      state: { type: 'string', enum: ['open', 'progressing', 'closed', 'rejected'] },
      label: { type: 'string' },
      author: { type: 'string' },
      assignee: { type: 'string' },
      sort: { type: 'string', description: '排序字段（如 created_at、last_push_at、notes_count）' },
      order: { type: 'string', enum: ['asc', 'desc'], description: '排序方向（默认 desc）' },
      page: { type: 'integer', minimum: 1 },
      perPage: { type: 'integer', minimum: 1, maximum: 100 }
    }, ['q'])
  },
  {
    name: 'gitee_search_repositories',
    action: 'search.repositories',
    description: '按关键词搜索 Gitee 仓库。',
    annotations: READ_ONLY,
    inputSchema: obj({
      q: { type: 'string', minLength: 1, description: '搜索关键词' },
      owner: { type: 'string' },
      sort: { type: 'string', enum: ['last_push_at', 'stars_count', 'forks_count', 'watches_count'] },
      order: { type: 'string', enum: ['asc', 'desc'], description: '排序方向（默认 desc）' },
      page: { type: 'integer', minimum: 1 },
      perPage: { type: 'integer', minimum: 1, maximum: 100 }
    }, ['q'])
  },
  {
    name: 'gitee_create_worktree_from_issue',
    action: 'workspace.createFromIssue',
    description: '在 Orca 中基于 Gitee Issue 自动创建新分支工作区，并可选启动编程 Agent。',
    annotations: WRITE_ADDITIVE,
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'string', minLength: 1, description: 'Gitee Issue 编号' },
      launchAgent: { type: 'boolean', description: '是否同时启动 Agent' },
      agent: { type: 'string', description: 'Agent ID（如 claude / codex / antigravity）' }
    }, ['number'])
  },
  {
    name: 'gitee_create_worktree_from_pull_request',
    action: 'workspace.reviewPull',
    description: '在 Orca 中基于 Gitee Pull Request 自动创建评审工作区，并可选启动编程 Agent。',
    annotations: WRITE_ADDITIVE,
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'integer', minimum: 1, description: 'Pull Request 编号' },
      launchAgent: { type: 'boolean', description: '是否同时启动 Agent' },
      agent: { type: 'string', description: 'Agent ID（如 claude / codex / antigravity）' }
    }, ['number'])
  },
  {
    name: 'gitee_api_request',
    action: 'api.request',
    description: '调用任意 Gitee OpenAPI v5 端点（支持 GET/POST/PATCH/PUT/DELETE、query 参数与 JSON 请求体）。',
    annotations: DESTRUCTIVE,
    inputSchema: obj({
      method: { type: 'string', enum: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'], description: 'HTTP 方法（默认 GET）' },
      path: { type: 'string', minLength: 1, description: 'Gitee v5 API 路径（例如 /repos/owner/repo 或 /user）' },
      query: { type: 'object', additionalProperties: true, description: '可选：URL 查询参数键值对' },
      body: { description: '可选：JSON 请求体（适用于 POST/PATCH/PUT）' }
    }, ['path']),
    mapInput: args => ({
      method: args?.method || 'GET',
      path: args.path,
      query: args?.query,
      body: args?.body
    })
  }
]

export const MCP_PROMPTS = [
  {
    name: 'gitee_review_pr',
    description: '生成系统化的 Gitee Pull Request 代码评审指引。',
    arguments: [
      { name: 'number', description: 'Pull Request 编号', required: true },
      { name: 'repository', description: '仓库 owner/repo（可选）', required: false }
    ]
  },
  {
    name: 'gitee_implement_issue',
    description: '基于 Gitee Issue 上下文制定实现方案并准备提交 PR。',
    arguments: [
      { name: 'number', description: 'Gitee Issue 编号', required: true },
      { name: 'repository', description: '仓库 owner/repo（可选）', required: false }
    ]
  },
  {
    name: 'gitee_create_pr',
    description: '整理当前分支改动并向 Gitee 仓库创建规范的 Pull Request。',
    arguments: [
      { name: 'base', description: '目标分支（可选，默认仓库默认分支）', required: false }
    ]
  }
]
