import { readFileSync } from 'node:fs'

export const CLI_VERSION = '0.2.0'

export const HELP_TEXT = `orca-gitee v${CLI_VERSION} — Orca Gitee 全功能连接器 CLI

用法:
  orca-gitee <command> [subcommand] [options]

核心命令:
  context                         查看当前工作区/Git 目录的 Gitee 仓库、分支与 PR 状态
  auth status                     检查认证状态与当前 Gitee 用户
  repo view | list                查看仓库详情或列出我的仓库
  branch list | create <name>     列出或创建分支（--from <ref>）
  checks <ref>                    查询提交或分支的 CI 检查项（check-runs）
  issue list|view|create|edit|close|reopen|comment|label
  pr list|status|view|create|edit|close|reopen|diff|checks|comment|review|merge
  release list | create <tag>     列出或创建 Release
  search issues|repos <query>     搜索 Gitee Issues 或仓库
  worktree issue <num> | pr <num> 在 Orca 中从 Issue/PR 创建工作区（可选 --agent <id>）
  mcp                             以 stdio 模式启动 Gitee MCP Server
  install-cli [--dir <path>]      安装/更新可执行命令到 ~/.orca/bin/orca-gitee

通用选项:
  --repo <owner/repo>             指定 Gitee 仓库（默认自动检测当前工作区）
  --json                          以机器可读 JSON 格式输出
  --cwd <path>                    指定本地 Git 工作目录
  -h, --help                      显示帮助信息
  -v, --version                   显示版本号
`

const VALUE_FLAGS = new Set([
  'repo', 'cwd', 'state', 'page', 'per-page', 'labels', 'label', 'assignee', 'assignees',
  'creator', 'author', 'tester', 'testers', 'milestone', 'q', 'sort', 'direction', 'order',
  'title', 'body', 'body-file', 'head', 'base', 'issue', 'type', 'branch', 'from', 'method',
  'description', 'commit', 'path', 'position', 'tag', 'name', 'target', 'visibility', 'owner',
  'mode', 'add-reviewer', 'rm-reviewer', 'add-tester', 'rm-tester', 'agent', 'dir', 'ref'
])

export function parseArgs(argv) {
  const positionals = []
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--') { positionals.push(...argv.slice(i + 1)); break }
    if (arg === '-h' || arg === '--help') { flags.help = true; continue }
    if (arg === '-v' || arg === '--version') { flags.version = true; continue }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=')
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1)
      } else {
        const key = arg.slice(2)
        if (VALUE_FLAGS.has(key) && i + 1 < argv.length) {
          flags[key] = argv[++i]
        } else {
          flags[key] = true
        }
      }
    } else {
      positionals.push(arg)
    }
  }
  return { positionals, flags }
}

export function intFlag(flags, key, fallback) {
  if (flags[key] === undefined) return fallback
  const n = Number(flags[key])
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`参数 --${key} 必须为正整数。`)
  return n
}

export function csvFlag(flags, key) {
  const v = flags[key]
  if (typeof v !== 'string' || !v.trim()) return undefined
  return v.split(',').map(s => s.trim()).filter(Boolean)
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

export function formatHuman(kind, data) {
  if (!data || typeof data !== 'object') return String(data ?? '')
  if (kind === 'issues' && Array.isArray(data.items)) {
    if (!data.items.length) return '没有符合条件的 Issue。'
    return data.items.map(i => `#${i.number} [${i.state}] ${i.title} (@${i.author}) ${i.url}`).join('\n')
  }
  if (kind === 'pulls' && Array.isArray(data.items)) {
    if (!data.items.length) return '没有符合条件的 Pull Request。'
    return data.items.map(p => `!${p.number} [${p.state}${p.draft ? '/draft' : ''}] ${p.title} (${p.headRef} -> ${p.baseRef}) ${p.url}`).join('\n')
  }
  if (kind === 'diff' && Array.isArray(data.items)) {
    return data.items.map(f => `--- ${f.filename} (${f.status} +${f.additions}/-${f.deletions}) ---\n${f.patch || ''}`).join('\n\n')
  }
  return JSON.stringify(data, null, 2)
}
