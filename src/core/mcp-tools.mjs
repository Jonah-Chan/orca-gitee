const repoProp = {
  type: 'string',
  description: 'Gitee 仓库（owner/repo 或克隆地址）；省略时自动使用当前 Orca 工作区或 Git 目录检测到的仓库。'
}

function obj(properties, required = []) {
  const schema = { type: 'object', properties, additionalProperties: false }
  if (required.length) schema.required = required
  return schema
}

export const MCP_TOOLS = [
  {
    name: 'gitee_get_context',
    action: 'context',
    description: '获取当前 Orca 工作区/本地目录检测到的 Gitee 仓库、当前分支、默认分支、登录账号和当前分支关联的 PR 状态。',
    inputSchema: obj({ includeRemote: { type: 'boolean', description: '是否同时向 Gitee 查询当前用户、默认分支和当前分支 PR（默认 true）' } }),
    mapInput: args => ({ includeRemote: args?.includeRemote !== false })
  },
  {
    name: 'gitee_get_me',
    action: 'auth.status',
    description: '验证当前 Gitee 认证状态并获取已授权用户信息。',
    inputSchema: obj({})
  },
  {
    name: 'gitee_get_repository',
    action: 'repo.get',
    description: '获取 Gitee 仓库详细信息（默认分支、可见性、描述、星标/Fork 数、权限等）。',
    inputSchema: obj({ repository: repoProp })
  },
  {
    name: 'gitee_list_repositories',
    action: 'repo.list',
    description: '列出当前已认证用户的 Gitee 仓库（支持可见性和关键词筛选）。',
    inputSchema: obj({
      visibility: { type: 'string', enum: ['all', 'public', 'private'] },
      q: { type: 'string', description: '搜索关键词' },
      sort: { type: 'string', enum: ['created', 'updated', 'pushed', 'full_name'] },
      page: { type: 'integer', minimum: 1 },
      perPage: { type: 'integer', minimum: 1, maximum: 100 }
    })
  },
  {
    name: 'gitee_list_branches',
    action: 'branches.list',
    description: '列出仓库的所有分支及保护状态。',
    inputSchema: obj({
      repository: repoProp,
      sort: { type: 'string', enum: ['name', 'updated'] },
      page: { type: 'integer', minimum: 1 },
      perPage: { type: 'integer', minimum: 1, maximum: 100 }
    })
  },
  {
    name: 'gitee_create_branch',
    action: 'branches.create',
    description: '基于指定分支或提交 SHA 在 Gitee 仓库创建新分支。',
    inputSchema: obj({
      repository: repoProp,
      branchName: { type: 'string', description: '新分支名称' },
      refs: { type: 'string', description: '起点分支名或提交 SHA（默认 master）' }
    }, ['branchName'])
  },
  {
    name: 'gitee_list_commits',
    action: 'commits.list',
    description: '列出仓库提交历史，可按分支/SHA、路径、作者过滤。',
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
    name: 'gitee_compare_commits',
    action: 'commits.compare',
    description: '比较两个分支或提交（base...head）之间的提交列表和文件差异。',
    inputSchema: obj({
      repository: repoProp,
      base: { type: 'string', description: '基准分支或提交' },
      head: { type: 'string', description: '目标分支或提交' }
    }, ['base', 'head'])
  },
  {
    name: 'gitee_get_file_contents',
    action: 'contents.get',
    description: '读取 Gitee 仓库指定路径的文件内容或目录列表。',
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
    inputSchema: obj({
      repository: repoProp,
      ref: { type: 'string', description: '提交 SHA 或分支名' },
      pullRequestId: { type: 'integer', description: '可选 PR 编号' },
      status: { type: 'string', enum: ['expected', 'queued', 'in_progress', 'completed'] }
    }, ['ref'])
  },
  {
    name: 'gitee_list_labels',
    action: 'labels.list',
    description: '列出仓库全部标签。',
    inputSchema: obj({ repository: repoProp })
  },
  {
    name: 'gitee_list_milestones',
    action: 'milestones.list',
    description: '列出仓库里程碑。',
    inputSchema: obj({
      repository: repoProp,
      state: { type: 'string', enum: ['open', 'closed', 'all'] },
      page: { type: 'integer', minimum: 1 }
    })
  },
  {
    name: 'gitee_list_collaborators',
    action: 'collaborators.list',
    description: '列出仓库协作成员及权限。',
    inputSchema: obj({ repository: repoProp, page: { type: 'integer', minimum: 1 } })
  },
  {
    name: 'gitee_list_releases',
    action: 'releases.list',
    description: '列出仓库 Release 发布记录。',
    inputSchema: obj({
      repository: repoProp,
      page: { type: 'integer', minimum: 1 },
      perPage: { type: 'integer', minimum: 1, maximum: 100 }
    })
  },
  {
    name: 'gitee_create_release',
    action: 'releases.create',
    description: '在 Gitee 仓库创建新的 Release 发布。',
    inputSchema: obj({
      repository: repoProp,
      tagName: { type: 'string', description: 'Tag 名称，如 v1.0.0' },
      name: { type: 'string', description: 'Release 标题' },
      body: { type: 'string', description: '发布说明（Markdown）' },
      targetCommitish: { type: 'string', description: '目标分支或提交 SHA（默认 master）' },
      prerelease: { type: 'boolean', description: '是否为预发布版本' }
    }, ['tagName'])
  }
  ,{
    name: 'gitee_list_issues',
    action: 'issues.list',
    description: '列出或筛选 Gitee 仓库的 Issue（支持状态、标签、负责人、关键词与分页）。',
    inputSchema: obj({
      repository: repoProp,
      state: { type: 'string', enum: ['open', 'progressing', 'closed', 'rejected', 'all'] },
      labels: { type: 'string', description: '逗号分隔的标签名称' },
      assignee: { type: 'string', description: '负责人用户名' },
      creator: { type: 'string', description: '创建者用户名' },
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
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'string', description: 'Gitee Issue 编号（如 I6AB12）' }
    }, ['number'])
  },
  {
    name: 'gitee_create_issue',
    action: 'issues.create',
    description: '在 Gitee 仓库创建新的 Issue（需要已保存的 PAT 或 GITEE_TOKEN）。',
    inputSchema: obj({
      repository: repoProp,
      title: { type: 'string', description: 'Issue 标题' },
      body: { type: 'string', description: 'Issue 正文（Markdown）' },
      issueType: { type: 'string', description: '任务类型（如 缺陷、需求、任务）' },
      assignee: { type: 'string', description: '负责人用户名' },
      labels: { type: 'array', items: { type: 'string' }, description: '标签名称数组' },
      milestone: { type: 'integer', description: '里程碑编号' },
      branch: { type: 'string', description: '关联分支名称' }
    }, ['title'])
  },
  {
    name: 'gitee_update_issue',
    action: 'issues.update',
    description: '更新 Gitee Issue 的标题、正文、状态（open/progressing/closed）、负责人、标签或里程碑。',
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'string', description: 'Issue 编号' },
      title: { type: 'string' },
      body: { type: 'string' },
      state: { type: 'string', enum: ['open', 'progressing', 'closed'] },
      assignee: { type: 'string' },
      labels: { type: 'array', items: { type: 'string' } },
      milestone: { type: 'integer' },
      branch: { type: 'string' }
    }, ['number'])
  },
  {
    name: 'gitee_list_issue_comments',
    action: 'issues.comments.list',
    description: '获取 Gitee Issue 的评论列表。',
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'string', description: 'Issue 编号' },
      page: { type: 'integer', minimum: 1 },
      perPage: { type: 'integer', minimum: 1, maximum: 100 }
    }, ['number'])
  },
  {
    name: 'gitee_create_issue_comment',
    action: 'issues.comments.create',
    description: '向指定 Gitee Issue 发表新评论。',
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'string', description: 'Issue 编号' },
      body: { type: 'string', description: '评论正文（Markdown）' }
    }, ['number', 'body'])
  },
  {
    name: 'gitee_update_issue_comment',
    action: 'issues.comments.update',
    description: '编辑已有的 Gitee Issue 评论。',
    inputSchema: obj({
      repository: repoProp,
      commentId: { type: 'integer', description: '评论 ID' },
      body: { type: 'string', description: '新的评论正文' }
    }, ['commentId', 'body'])
  },
  {
    name: 'gitee_delete_issue_comment',
    action: 'issues.comments.delete',
    description: '删除指定的 Gitee Issue 评论。',
    inputSchema: obj({
      repository: repoProp,
      commentId: { type: 'integer', description: '评论 ID' }
    }, ['commentId'])
  },
  {
    name: 'gitee_set_issue_labels',
    action: 'issues.labels.set',
    description: '为 Gitee Issue 添加、替换或移除标签。',
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'string', description: 'Issue 编号' },
      labels: { type: 'array', items: { type: 'string' }, description: '标签名列表' },
      mode: { type: 'string', enum: ['add', 'replace', 'remove'], description: '默认 replace' }
    }, ['number', 'labels'])
  }
  ,{
    name: 'gitee_list_pull_requests',
    action: 'pulls.list',
    description: '列出或筛选 Gitee 仓库的 Pull Requests（支持状态、head/base 分支、作者、审查者、测试者、标签与分页）。',
    inputSchema: obj({
      repository: repoProp,
      state: { type: 'string', enum: ['open', 'merged', 'closed', 'all'] },
      head: { type: 'string', description: '按源分支筛选' },
      base: { type: 'string', description: '按目标分支筛选' },
      author: { type: 'string' },
      assignee: { type: 'string' },
      tester: { type: 'string' },
      labels: { type: 'string' },
      sort: { type: 'string', enum: ['created', 'updated', 'popularity', 'long-running'] },
      direction: { type: 'string', enum: ['asc', 'desc'] },
      page: { type: 'integer', minimum: 1 },
      perPage: { type: 'integer', minimum: 1, maximum: 100 }
    })
  },
  {
    name: 'gitee_get_pull_request',
    action: 'pulls.detail',
    description: '获取单个 Pull Request 的完整详情，包含变更文件 diff、提交记录、评论、关联 Issue 和 CI check-runs。',
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'integer', minimum: 1, description: 'Pull Request 编号' }
    }, ['number'])
  },
  {
    name: 'gitee_create_pull_request',
    action: 'pulls.create',
    description: '在 Gitee 仓库创建新的 Pull Request；省略 head 时自动使用当前工作区分支，省略 base 时使用仓库默认分支。',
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
      milestoneNumber: { type: 'integer' },
      draft: { type: 'boolean', description: '是否创建为草稿 PR' },
      pruneSourceBranch: { type: 'boolean', description: '合并后是否删除源分支' },
      closeRelatedIssue: { type: 'boolean', description: '合并后是否自动关闭关联 Issue' },
      squash: { type: 'boolean', description: '是否启用扁平化合并' }
    })
  },
  {
    name: 'gitee_update_pull_request',
    action: 'pulls.update',
    description: '更新 Pull Request 的标题、描述、状态（open/closed）、草稿状态或标签。',
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'integer', minimum: 1 },
      title: { type: 'string' },
      body: { type: 'string' },
      state: { type: 'string', enum: ['open', 'closed'] },
      draft: { type: 'boolean' },
      labels: { type: 'array', items: { type: 'string' } },
      closeRelatedIssue: { type: 'boolean' }
    }, ['number'])
  },
  {
    name: 'gitee_list_pull_request_files',
    action: 'pulls.files.list',
    description: '获取 Pull Request 变更的文件列表与 diff patch 内容。',
    inputSchema: obj({ repository: repoProp, number: { type: 'integer', minimum: 1 } }, ['number'])
  },
  {
    name: 'gitee_list_pull_request_commits',
    action: 'pulls.commits.list',
    description: '获取 Pull Request 包含的所有提交列表。',
    inputSchema: obj({ repository: repoProp, number: { type: 'integer', minimum: 1 } }, ['number'])
  },
  {
    name: 'gitee_list_pull_request_comments',
    action: 'pulls.comments.list',
    description: '获取 Pull Request 的普通讨论评论和代码行评审评论。',
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'integer', minimum: 1 },
      commentType: { type: 'string', enum: ['diff_comment', 'pr_comment'] },
      resolved: { type: 'boolean' },
      page: { type: 'integer', minimum: 1 },
      perPage: { type: 'integer', minimum: 1, maximum: 100 }
    }, ['number'])
  },
  {
    name: 'gitee_create_pull_request_comment',
    action: 'pulls.comments.create',
    description: '在 Pull Request 中发表普通评论，或指定 commitId、path、position 发表代码行评审评论。',
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'integer', minimum: 1 },
      body: { type: 'string', description: '评论内容（Markdown）' },
      commitId: { type: 'string', description: '可选：行级评论对应的 commit SHA' },
      path: { type: 'string', description: '可选：行级评论对应的文件路径' },
      position: { type: 'integer', minimum: 1, description: '可选：diff 中的行位置' }
    }, ['number', 'body'])
  },
  {
    name: 'gitee_resolve_pull_request_comment',
    action: 'pulls.comments.resolve',
    description: '将 Pull Request 代码行评论标记为已解决或未解决。',
    inputSchema: obj({
      repository: repoProp,
      commentId: { type: 'integer', minimum: 1 },
      resolved: { type: 'boolean', description: 'true 标记已解决，false 标记未解决' }
    }, ['commentId'])
  }
  ,{
    name: 'gitee_review_pull_request',
    action: 'pulls.review',
    description: '对 Pull Request 执行审查通过（review）或测试通过（test），也可指派/移除审查者或测试者。',
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'integer', minimum: 1 },
      kind: { type: 'string', enum: ['review', 'test', 'add_reviewers', 'remove_reviewers', 'add_testers', 'remove_testers'], description: '默认 review' },
      force: { type: 'boolean', description: '审查/测试通过时是否强制通过' },
      users: { type: 'array', items: { type: 'string' }, description: '指派或移除的用户名列表' }
    }, ['number']),
    resolveAction: args => {
      const kind = args?.kind || 'review'
      if (kind === 'test') return { action: 'pulls.test', input: { repository: args.repository, number: args.number, force: args.force } }
      if (kind === 'add_reviewers' || kind === 'remove_reviewers') {
        return { action: 'pulls.reviewers', input: { repository: args.repository, number: args.number, role: 'assignees', action: kind === 'add_reviewers' ? 'add' : 'remove', users: args.users } }
      }
      if (kind === 'add_testers' || kind === 'remove_testers') {
        return { action: 'pulls.reviewers', input: { repository: args.repository, number: args.number, role: 'testers', action: kind === 'add_testers' ? 'add' : 'remove', users: args.users } }
      }
      return { action: 'pulls.review', input: { repository: args.repository, number: args.number, force: args.force } }
    }
  },
  {
    name: 'gitee_merge_pull_request',
    action: 'pulls.merge',
    description: '合并指定的 Gitee Pull Request（支持 merge / squash / rebase、删源分支与自动关闭关联 Issue）。',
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
    description: '为 Pull Request 添加、替换或移除标签。',
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'integer', minimum: 1 },
      labels: { type: 'array', items: { type: 'string' } },
      mode: { type: 'string', enum: ['add', 'replace', 'remove'] }
    }, ['number', 'labels'])
  },
  {
    name: 'gitee_search_issues',
    action: 'search.issues',
    description: '按关键词搜索 Gitee Issues（可限定仓库、状态、标签、作者或负责人）。',
    inputSchema: obj({
      q: { type: 'string', description: '搜索关键词' },
      repository: repoProp,
      state: { type: 'string', enum: ['open', 'progressing', 'closed', 'rejected'] },
      label: { type: 'string' },
      author: { type: 'string' },
      assignee: { type: 'string' },
      page: { type: 'integer', minimum: 1 },
      perPage: { type: 'integer', minimum: 1, maximum: 100 }
    }, ['q'])
  },
  {
    name: 'gitee_search_repositories',
    action: 'search.repositories',
    description: '按关键词搜索 Gitee 仓库。',
    inputSchema: obj({
      q: { type: 'string', description: '搜索关键词' },
      owner: { type: 'string' },
      sort: { type: 'string', enum: ['last_push_at', 'stars_count', 'forks_count', 'watches_count'] },
      page: { type: 'integer', minimum: 1 },
      perPage: { type: 'integer', minimum: 1, maximum: 100 }
    }, ['q'])
  },
  {
    name: 'gitee_create_worktree_from_issue',
    action: 'workspace.createFromIssue',
    description: '在 Orca 中基于 Gitee Issue 自动创建新分支工作区，并可选启动编程 Agent。',
    inputSchema: obj({
      repository: repoProp,
      number: { type: 'string', description: 'Gitee Issue 编号' },
      launchAgent: { type: 'boolean', description: '是否同时启动 Agent' },
      agent: { type: 'string', description: 'Agent ID（如 claude / codex / antigravity）' }
    }, ['number'])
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
