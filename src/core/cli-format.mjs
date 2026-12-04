import { readFileSync } from 'node:fs'

export const CLI_VERSION = '0.2.0'

export const HELP_TEXT = `orca-gitee v${CLI_VERSION} — Orca Gitee 全功能连接器 CLI

用法:
  orca-gitee <command> [subcommand] [options]
  orca-gitee <command> --help

核心命令:
  context                         查看当前工作区/Git 目录的 Gitee 仓库、分支与 PR 状态
  auth status                     检查认证状态与当前 Gitee 用户
  repo [view [owner/repo] | list] 查看仓库详情或列出我的仓库
  branch [list | create <name>]   列出或创建分支（--from <ref>）
  commit [list | view <sha>]      列出提交历史或查看单个提交详情
  compare <base> <head>           比较两个分支/提交的差异
  checks <ref>                    查询提交或分支的 CI 检查项（check-runs）
  label [list]                    列出仓库标签
  milestone [list]                列出仓库里程碑
  collaborator [list]             列出仓库协作成员
  issue list|view|create|edit|close|reopen|comment|label
  pr list|status|view|create|edit|ready|checkout|close|reopen|diff|checks|comment|review|merge|label
  release [list | create <tag>]   列出或创建 Release
  search [issues|repos] <query>   搜索 Gitee Issues 或仓库（支持 --q "..."）
  api <path>                      调用任意 Gitee OpenAPI v5 接口（--method/--body/--field）
  worktree issue <num> | pr <num> 在 Orca 中从 Issue/PR 创建工作区（可选 --agent <id>）
  mcp                             以 stdio 模式启动 Gitee MCP Server
  install-cli [--dir <path>]      安装/更新可执行命令到 ~/.orca/bin/orca-gitee

常用选项:
  -R, --repo <owner/repo>         指定 Gitee 仓库（默认自动检测当前工作区）
  -s, --state <state>             按状态筛选
  -t, --title <text>              标题
  -b, --body <text>               正文内容
  -F, --body-file <path|->        从文件或标准输入(-)读取正文
  -l, --labels <a,b>              标签（可重复指定并自动合并）
  -a, --assignee <user>           负责人用户名
  -d, --prune / --no-prune        合并后是否删除源分支
  -L, --per-page <n>              每页条数
  --json                          以机器可读 JSON 格式输出
  --cwd <path>                    指定本地 Git 工作目录
  -h, --help                      显示帮助信息
  -v, --version                   显示版本号
`

const COMMAND_HELP = new Map([
  ['context', `用法: orca-gitee context [--no-remote] [--cwd <path>] [--json]\n查看当前工作区/Git 目录的 Gitee 仓库、分支、认证状态与当前 PR。`],
  ['auth', `用法: orca-gitee auth [status] [--json]\n检查当前 Gitee 认证状态与登录用户信息。`],
  ['repo', `用法:\n  orca-gitee repo [view [owner/repo]] [-R <owner/repo>] [--json]\n  orca-gitee repo list [--visibility all|public|private] [--q <kw>] [--sort <f>] [--direction asc|desc] [--page <n>] [-L <n>]`],
  ['branch', `用法:\n  orca-gitee branch [list] [-R <repo>] [--sort name|updated] [--direction asc|desc] [--page <n>] [-L <n>]\n  orca-gitee branch create <name> [--from <ref>] [-R <repo>]`],
  ['commit', `用法:\n  orca-gitee commit [list] [--sha <ref>] [--path <p>] [--author <u>] [--page <n>] [-L <n>]\n  orca-gitee commit view <sha> [-R <repo>]`],
  ['compare', `用法: orca-gitee compare <base> <head> [-R <repo>] [--json]\n也支持 orca-gitee compare <base>...<head>。`],
  ['checks', `用法: orca-gitee checks <ref> [--check-name <name>] [--state <status>] [--filter latest|all] [--page <n>] [-L <n>]`],
  ['label', `用法: orca-gitee label [list] [-R <repo>] [--json]`],
  ['milestone', `用法: orca-gitee milestone [list] [-s open|closed|all] [--page <n>] [-L <n>] [-R <repo>]`],
  ['collaborator', `用法: orca-gitee collaborator [list] [--page <n>] [-L <n>] [-R <repo>]`],
  ['issue', `用法:\n  orca-gitee issue [list] [-s open|progressing|closed|rejected|all] [-l <labels>] [-a <user>] [--creator <u>] [--milestone <m>] [--q <kw>] [--sort created|updated] [--direction asc|desc] [--page <n>] [-L <n>]\n  orca-gitee issue view <num> [--full|--comments|--pulls]\n  orca-gitee issue create -t <title> [-b <body>|-F <file>] [-l <labels>] [-a <user>] [--type <t>] [--milestone <n>] [--branch <b>]\n  orca-gitee issue edit|close|reopen <num> [-t <title>] [-b <body>|-F <file>] [-s <state>] [-a <user>] [-l <labels>] [--milestone <n>] [--branch <b>]\n  orca-gitee issue comment [list|create|edit|delete] ...\n    兼容旧用法: orca-gitee issue comment <num> -b "..."\n  orca-gitee issue label <num> --labels a,b [--mode add|replace|remove] | --clear`],
  ['pr', `用法:\n  orca-gitee pr [list] [-s open|merged|closed|all] [--head <h>] [--base <b>] [--author <u>] [-a <reviewer>] [--tester <u>] [--milestone <n>] [-l <labels>] [--sort <f>] [--direction asc|desc] [--page <n>] [-L <n>]\n  orca-gitee pr status\n  orca-gitee pr view [<num>] [--full|--files|--commits|--comments|--checks] [--max-patch-chars <n>]\n  orca-gitee pr create [-t <title>] [-b <body>|-F <file>] [--fill] [--head <h>] [--base <b>] [--issue <id>] [-l <labels>] [--assignees <u1,u2>] [--testers <u1,u2>] [--milestone <n>] [--draft|--no-draft] [-d|--prune|--no-prune] [--close-issue|--no-close-issue] [--squash|--no-squash]\n  orca-gitee pr edit|close|reopen [<num>] [-t <title>] [-b <body>|-F <file>] [-s open|closed] [--draft|--no-draft|--ready] [-l <labels>] [--milestone <n>] [--close-issue|--no-close-issue] [--squash|--no-squash]\n  orca-gitee pr ready [<num>] [--undo]\n  orca-gitee pr checkout [<num>] [--branch <local-branch>]\n  orca-gitee pr diff [<num>]\n  orca-gitee pr checks [<num>]\n  orca-gitee pr comment [list|create|edit|delete|resolve|unresolve] ...\n    兼容旧用法: orca-gitee pr comment [<num>] -b "..." [--commit <sha> --path <file> --position <n>]\n  orca-gitee pr review [<num>] (--approve|--test|-b <body>|-F <file>|--add-reviewer <u>|--rm-reviewer <u>|--add-tester <u>|--rm-tester <u>) [--force]\n  orca-gitee pr merge [<num>] [--merge|--squash|--rebase|--method <m>] [-d|--prune|--no-prune] [--close-issue|--no-close-issue] [-t <title>] [--description <desc>]\n  orca-gitee pr label [<num>] --labels a,b [--mode add|replace|remove] | --clear`],
  ['release', `用法:\n  orca-gitee release [list] [--direction asc|desc] [--page <n>] [-L <n>]\n  orca-gitee release create <tag> [--name <n>] [-b <body>|-F <file>] [--target <ref>] [--prerelease|--no-prerelease]`],
  ['search', `用法:\n  orca-gitee search [issues] [<query>] [--q <query>] [-R <repo>] [-s <state>] [--label <l>] [--author <u>] [-a <user>] [--sort <f>] [--order asc|desc] [--page <n>] [-L <n>]\n  orca-gitee search repos [<query>] [--q <query>] [--owner <o>] [--sort <f>] [--order asc|desc] [--page <n>] [-L <n>]`],
  ['api', `用法: orca-gitee api <path> [--method GET|POST|PATCH|PUT|DELETE] [-b <json>|-F <file>] [--field k=v ...] [--query k=v ...]`],
  ['worktree', `用法:\n  orca-gitee worktree issue <num> [--agent <id>] [-R <repo>]\n  orca-gitee worktree pr <num> [--agent <id>] [-R <repo>]`],
  ['mcp', `用法: orca-gitee mcp [--cwd <path>]\n以 stdio 模式启动 Gitee MCP Server。`],
  ['install-cli', `用法: orca-gitee install-cli [--dir <path>] [--json]\n安装或更新可执行包装脚本到 ~/.orca/bin/orca-gitee。`]
])

export function getCommandHelp(positionals = []) {
  const [cmd] = positionals
  if (cmd && COMMAND_HELP.has(cmd)) return COMMAND_HELP.get(cmd)
  return HELP_TEXT
}

const SHORT_FLAGS = new Map([
  ['R', 'repo'],
  ['s', 'state'],
  ['t', 'title'],
  ['b', 'body'],
  ['F', 'body-file'],
  ['l', 'labels'],
  ['a', 'assignee'],
  ['d', 'prune'],
  ['L', 'per-page'],
  ['h', 'help'],
  ['v', 'version']
])

const VALUE_FLAGS = new Set([
  'repo', 'cwd', 'dir', 'state', 'page', 'per-page', 'labels', 'label', 'assignee', 'assignees',
  'creator', 'author', 'tester', 'testers', 'milestone', 'q', 'sort', 'direction', 'order',
  'title', 'body', 'body-file', 'head', 'base', 'issue', 'type', 'branch', 'from', 'method',
  'description', 'commit', 'path', 'position', 'tag', 'name', 'target', 'visibility', 'owner',
  'mode', 'add-reviewer', 'rm-reviewer', 'add-tester', 'rm-tester', 'agent', 'ref',
  'filter', 'check-name', 'comment-type', 'comment-id', 'sha', 'max-patch-chars', 'field', 'query'
])

const BOOL_FLAGS = new Set([
  'help', 'version', 'json',
  'full', 'comments', 'pulls', 'files', 'commits', 'checks',
  'draft', 'ready', 'undo', 'fill',
  'prune', 'close-issue', 'squash', 'merge', 'rebase',
  'approve', 'test', 'force', 'clear', 'prerelease', 'remote', 'resolved'
])

const REPEATABLE_CSV_FLAGS = new Set([
  'labels', 'assignees', 'testers', 'add-reviewer', 'rm-reviewer', 'add-tester', 'rm-tester'
])

const REPEATABLE_LIST_FLAGS = new Set(['field', 'query'])

function isLikelyFlagToken(token) {
  if (token === '--') return true
  if (token === '-') return false
  if (/^-\d+(\.\d+)?$/.test(token)) return false
  return token.startsWith('--') || /^-[A-Za-z]/.test(token)
}

function storeValueFlag(flags, key, value) {
  if (REPEATABLE_CSV_FLAGS.has(key) || REPEATABLE_LIST_FLAGS.has(key)) {
    if (!Array.isArray(flags[key])) flags[key] = []
    flags[key].push(value)
  } else {
    flags[key] = value
  }
}

function parseBoolLiteral(key, raw) {
  if (raw === 'true') return true
  if (raw === 'false') return false
  throw new Error(`选项 --${key} 仅接受布尔值 true 或 false，收到：${raw}`)
}

export function parseArgs(argv) {
  const positionals = []
  const flags = Object.create(null)
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1))
      break
    }
    if (arg.startsWith('--')) {
      const body = arg.slice(2)
      const eq = body.indexOf('=')
      const rawKey = eq === -1 ? body : body.slice(0, eq)
      const hasInlineVal = eq !== -1
      const inlineVal = hasInlineVal ? body.slice(eq + 1) : undefined

      if (rawKey.startsWith('no-') && BOOL_FLAGS.has(rawKey.slice(3))) {
        if (hasInlineVal) throw new Error(`否定选项 --${rawKey} 不接受参数值。`)
        flags[rawKey.slice(3)] = false
        continue
      }
      if (BOOL_FLAGS.has(rawKey)) {
        flags[rawKey] = hasInlineVal ? parseBoolLiteral(rawKey, inlineVal) : true
        continue
      }
      if (VALUE_FLAGS.has(rawKey)) {
        if (hasInlineVal) {
          storeValueFlag(flags, rawKey, inlineVal)
        } else {
          if (i + 1 >= argv.length) throw new Error(`选项 --${rawKey} 缺少参数值。`)
          const next = argv[i + 1]
          if (isLikelyFlagToken(next)) {
            throw new Error(`选项 --${rawKey} 缺少参数值（紧随选项 ${next}；若值以 - 开头，请使用 --${rawKey}=${next}）。`)
          }
          storeValueFlag(flags, rawKey, argv[++i])
        }
        continue
      }
      throw new Error(`未知选项：--${rawKey}`)
    }
    if (arg.length >= 2 && arg[0] === '-' && !/^-\d+(\.\d+)?$/.test(arg)) {
      const eq = arg.indexOf('=')
      const shortKey = eq === -1 ? arg.slice(1) : arg.slice(1, eq)
      const mapped = SHORT_FLAGS.get(shortKey)
      if (!mapped) throw new Error(`未知选项：${arg}`)
      const hasInlineVal = eq !== -1
      const inlineVal = hasInlineVal ? arg.slice(eq + 1) : undefined
      if (BOOL_FLAGS.has(mapped)) {
        flags[mapped] = hasInlineVal ? parseBoolLiteral(mapped, inlineVal) : true
      } else if (hasInlineVal) {
        storeValueFlag(flags, mapped, inlineVal)
      } else {
        if (i + 1 >= argv.length) throw new Error(`选项 -${shortKey}（--${mapped}）缺少参数值。`)
        const next = argv[i + 1]
        if (isLikelyFlagToken(next)) {
          throw new Error(`选项 -${shortKey}（--${mapped}）缺少参数值（紧随选项 ${next}；若值以 - 开头，请使用 --${mapped}=${next}）。`)
        }
        storeValueFlag(flags, mapped, argv[++i])
      }
      continue
    }
    positionals.push(arg)
  }
  return { positionals, flags: { ...flags } }
}

export function assertAllowedFlags(flags, allowed, commandLabel) {
  const allowSet = new Set(allowed)
  for (const key of Object.keys(flags)) {
    if (!allowSet.has(key)) {
      throw new Error(`命令 "${commandLabel}" 不支持选项 --${key}。`)
    }
  }
}

export function intFlag(flags, key, fallback, options = {}) {
  const raw = flags[key]
  if (raw === undefined) return fallback
  const allowZero = options.allowZero === true
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    throw new Error(`参数 --${key} 必须为${allowZero ? '非负' : '正'}整数。`)
  }
  const n = Number(raw)
  const min = allowZero ? 0 : 1
  if (!Number.isSafeInteger(n) || n < min || n > 2147483647) {
    throw new Error(`参数 --${key} 必须为${allowZero ? '非负' : '正'}整数。`)
  }
  return n
}

export function boolFlag(flags, key) {
  const raw = flags[key]
  if (raw === undefined) return undefined
  if (typeof raw === 'boolean') return raw
  throw new Error(`参数 --${key} 必须为布尔值（true 或 false）。`)
}

export function csvFlag(flags, key) {
  const raw = flags[key]
  if (raw === undefined) return undefined
  const parts = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : null
  if (!parts) throw new Error(`参数 --${key} 必须为字符串或逗号分隔列表。`)
  return parts.flatMap(entry => String(entry).split(',')).map(s => s.trim()).filter(Boolean)
}

export async function readBodyFlag(flags, stdin = process.stdin) {
  if (typeof flags['body-file'] === 'string') {
    if (flags['body-file'] === '-') {
      const chunks = []
      for await (const chunk of stdin) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      return Buffer.concat(chunks).toString('utf8')
    }
    return readFileSync(flags['body-file'], 'utf8')
  }
  return typeof flags.body === 'string' ? flags.body : undefined
}

function formatIssueDetail(data) {
  const issue = data.issue
  if (!issue) return JSON.stringify(data, null, 2)
  const labels = Array.isArray(issue.labels) && issue.labels.length ? issue.labels.map(l => l.name).join(', ') : '无'
  const lines = [
    `#${issue.number} [${issue.state}] ${issue.title}`,
    `作者: @${issue.author}${issue.assignee ? `  负责人: @${issue.assignee}` : ''}  标签: ${labels}`,
    `链接: ${issue.url}`
  ]
  if (issue.body) lines.push('', issue.body)
  if (Array.isArray(data.comments) && data.comments.length) {
    lines.push('', `--- 评论 (${data.comments.length}) ---`)
    for (const c of data.comments) lines.push(`#${c.id} @${c.author} (${c.createdAt}): ${c.body}`)
  }
  if (Array.isArray(data.linkedPulls) && data.linkedPulls.length) {
    lines.push('', `--- 关联 PR (${data.linkedPulls.length}) ---`)
    for (const p of data.linkedPulls) lines.push(`#${p.number} [${p.state}] ${p.title} ${p.url}`)
  }
  return lines.join('\n')
}

function formatPullDetail(data) {
  const p = data.pull
  if (!p) return JSON.stringify(data, null, 2)
  const labels = Array.isArray(p.labels) && p.labels.length ? p.labels.map(l => l.name).join(', ') : '无'
  const lines = [
    `#${p.number} [${p.state}${p.draft ? '/draft' : ''}] ${p.title}`,
    `分支: ${p.headRef} -> ${p.baseRef}  作者: @${p.author}  标签: ${labels}`,
    `链接: ${p.url}`
  ]
  if (p.body) lines.push('', p.body)
  if (Array.isArray(data.files) && data.files.length) {
    lines.push('', `--- 变更文件 (${data.files.length}) ---`)
    for (const f of data.files) lines.push(`${f.filename} (${f.status} +${f.additions}/-${f.deletions})`)
  }
  if (Array.isArray(data.commits) && data.commits.length) {
    lines.push('', `--- 提交 (${data.commits.length}) ---`)
    for (const c of data.commits) lines.push(`${c.sha.slice(0, 8)} ${c.message.split('\n')[0]} (@${c.author})`)
  }
  if (Array.isArray(data.comments) && data.comments.length) {
    lines.push('', `--- 评论 (${data.comments.length}) ---`)
    for (const c of data.comments) {
      const loc = c.path ? ` [${c.path}${c.position ? `:${c.position}` : ''}]` : ''
      const res = c.resolved === true ? ' [resolved]' : c.resolved === false ? ' [unresolved]' : ''
      lines.push(`#${c.id} @${c.author}${loc}${res}: ${c.body}`)
    }
  }
  if (Array.isArray(data.checks) && data.checks.length) {
    lines.push('', `--- CI 检查项 (${data.checks.length}) ---`)
    for (const ch of data.checks) lines.push(`[${ch.conclusion || ch.status}] ${ch.name}`)
  }
  return lines.join('\n')
}

export function formatHuman(kind, data) {
  if (!data || typeof data !== 'object') return String(data ?? '')
  if (kind === 'issues' && Array.isArray(data.items)) {
    if (!data.items.length) return '没有符合条件的 Issue。'
    return data.items.map(i => `#${i.number} [${i.state}] ${i.title} (@${i.author}) ${i.url}`).join('\n')
  }
  if (kind === 'issue') return formatIssueDetail(data)
  if (kind === 'pulls' && Array.isArray(data.items)) {
    if (!data.items.length) return '没有符合条件的 Pull Request。'
    return data.items.map(p => `#${p.number} [${p.state}${p.draft ? '/draft' : ''}] ${p.title} (${p.headRef} -> ${p.baseRef}) ${p.url}`).join('\n')
  }
  if (kind === 'pull') return formatPullDetail(data)
  if (kind === 'diff' && Array.isArray(data.items)) {
    if (!data.items.length) return '没有变更文件。'
    return data.items.map(f => `--- ${f.filename} (${f.status} +${f.additions}/-${f.deletions}) ---\n${f.patch || ''}`).join('\n\n')
  }
  if (kind === 'issue-comments' && Array.isArray(data.items)) {
    if (!data.items.length) return '暂无评论。'
    return data.items.map(c => `#${c.id} @${c.author} (${c.createdAt}): ${c.body}`).join('\n')
  }
  if (kind === 'pr-comments' && Array.isArray(data.items)) {
    if (!data.items.length) return '暂无评论。'
    return data.items.map(c => {
      const loc = c.path ? ` [${c.path}${c.position ? `:${c.position}` : ''}]` : ''
      const res = c.resolved === true ? ' [resolved]' : c.resolved === false ? ' [unresolved]' : ''
      return `#${c.id} @${c.author}${loc}${res}: ${c.body}`
    }).join('\n')
  }
  if (kind === 'context') {
    const lines = [
      `仓库: ${data.repository || '（未检测到）'}`,
      `当前分支: ${data.currentBranch || '（未知）'}  默认分支: ${data.defaultBranch || '（未知）'}`,
      `认证状态: ${data.hasToken ? (data.user?.login ? `已登录 (@${data.user.login})` : '已配置令牌') : '未配置令牌'}`
    ]
    if (data.currentBranchPr) {
      lines.push(`当前分支 PR: #${data.currentBranchPr.number} [${data.currentBranchPr.state}] ${data.currentBranchPr.title} ${data.currentBranchPr.url || ''}`.trim())
    }
    return lines.join('\n')
  }
  if (kind === 'auth') {
    if (!data.hasToken) return '未配置 Gitee 令牌（请在 Orca 面板保存 PAT 或设置 GITEE_TOKEN）。'
    return data.user?.login ? `已认证：@${data.user.login}${data.user.name ? ` (${data.user.name})` : ''} ${data.user.url || ''}`.trim() : '已配置令牌。'
  }
  if (kind === 'repo') {
    const vis = data.private ? 'private' : 'public'
    return [
      `${data.fullName || data.repository} [${vis}] 默认分支: ${data.defaultBranch}`,
      data.description ? `简介: ${data.description}` : null,
      `Stars: ${data.stars ?? 0}  Forks: ${data.forks ?? 0}  Open Issues: ${data.openIssues ?? 0}`,
      `链接: ${data.url}`
    ].filter(Boolean).join('\n')
  }
  if (kind === 'repos' && Array.isArray(data.items)) {
    if (!data.items.length) return '没有符合条件的仓库。'
    return data.items.map(r => `${r.repository} [${r.private ? 'private' : 'public'}] ★${r.stars ?? 0} ${r.url}`).join('\n')
  }
  if (kind === 'branches' && Array.isArray(data.items)) {
    if (!data.items.length) return '没有分支。'
    return data.items.map(b => `${b.name}${b.protected ? ' [protected]' : ''} ${b.sha ? b.sha.slice(0, 8) : ''}`.trim()).join('\n')
  }
  if (kind === 'checks') {
    const items = Array.isArray(data.items) ? data.items : Array.isArray(data.checks) ? data.checks : []
    if (!items.length) return '没有 CI 检查项。'
    return items.map(c => `[${c.conclusion || c.status}] ${c.name}${c.summary ? ` — ${c.summary}` : ''}`).join('\n')
  }
  if (kind === 'releases' && Array.isArray(data.items)) {
    if (!data.items.length) return '暂无 Release。'
    return data.items.map(r => `${r.tagName}${r.prerelease ? ' [pre]' : ''} ${r.name || ''} ${r.url}`.trim()).join('\n')
  }
  if (kind === 'labels' && Array.isArray(data.items)) {
    if (!data.items.length) return '暂无标签。'
    return data.items.map(l => `${l.name}${l.color ? ` (#${l.color})` : ''}`).join('\n')
  }
  if (kind === 'milestones' && Array.isArray(data.items)) {
    if (!data.items.length) return '暂无里程碑。'
    return data.items.map(m => `#${m.number} [${m.state}] ${m.title} (open:${m.openIssues}/closed:${m.closedIssues})`).join('\n')
  }
  if (kind === 'collaborators' && Array.isArray(data.items)) {
    if (!data.items.length) return '暂无协作成员。'
    return data.items.map(u => `@${u.login}${u.name && u.name !== u.login ? ` (${u.name})` : ''} [${u.admin ? 'admin' : u.push ? 'push' : 'pull'}]`).join('\n')
  }
  if (kind === 'commits' && Array.isArray(data.items)) {
    if (!data.items.length) return '没有提交记录。'
    return data.items.map(c => `${c.sha.slice(0, 8)} ${c.message.split('\n')[0]} (@${c.author}, ${c.date})`).join('\n')
  }
  if (kind === 'commit' && data.commit) {
    const c = data.commit
    const lines = [
      `commit ${c.sha}`,
      `Author: ${c.author}  Date: ${c.date}`,
      `URL: ${c.url}`,
      '',
      c.message
    ]
    if (c.stats) lines.push('', `统计: +${c.stats.additions}/-${c.stats.deletions} (共 ${c.stats.total} 处变更)`)
    if (Array.isArray(c.files) && c.files.length) {
      lines.push('', ...c.files.map(f => `${f.filename} (${f.status} +${f.additions}/-${f.deletions})`))
    }
    return lines.join('\n')
  }
  if (kind === 'compare') {
    const lines = [`比较 ${data.base}...${data.head}（${data.commits?.length ?? 0} 个提交，${data.files?.length ?? 0} 个变更文件）`]
    for (const c of data.commits || []) lines.push(`  ${c.sha.slice(0, 8)} ${c.message.split('\n')[0]} (@${c.author})`)
    for (const f of data.files || []) lines.push(`  ${f.filename} (${f.status} +${f.additions}/-${f.deletions})`)
    return lines.join('\n')
  }
  if (kind === 'checkout') {
    return `已检出 PR #${data.number} 到本地分支 ${data.branch}（remote: ${data.remote}）。`
  }
  if (kind === 'merge') {
    return `PR #${data.number} ${data.merged ? '已合并' : '未合并'}${data.sha ? ` (${data.sha.slice(0, 8)})` : ''}${data.message ? `：${data.message}` : ''}`
  }
  return JSON.stringify(data, null, 2)
}
