import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createConnectorClient } from './bridge-client.mjs'
import { CLI_VERSION, csvFlag, formatHuman, HELP_TEXT, intFlag, parseArgs, readBodyFlag } from './cli-format.mjs'
import { startMcpStdioServer } from './mcp-server.mjs'

function installCliShim(targetDir) {
  const binDir = targetDir ? resolve(targetDir) : join(homedir(), '.orca', 'bin')
  const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
  const cliTarget = join(pluginRoot, 'bin', 'orca-gitee.mjs')
  mkdirSync(binDir, { recursive: true, mode: 0o700 })
  const isWin = process.platform === 'win32'
  const shimPath = join(binDir, isWin ? 'orca-gitee.cmd' : 'orca-gitee')
  if (isWin) {
    writeFileSync(shimPath, `@echo off\r\nnode "${cliTarget}" %*\r\n`)
  } else {
    writeFileSync(shimPath, `#!/bin/sh\nexec node ${JSON.stringify(cliTarget)} "$@"\n`, { mode: 0o755 })
    chmodSync(shimPath, 0o755)
  }
  return { installed: true, binDir, shimPath, target: cliTarget }
}

export async function runCli(argv, io = {}) {
  const out = io.stdout ?? process.stdout
  const errOut = io.stderr ?? process.stderr
  const stdin = io.stdin ?? process.stdin
  const write = (text) => out.write(`${text}\n`)
  const writeErr = (text) => errOut.write(`${text}\n`)

  const { positionals, flags } = parseArgs(argv)
  if (flags.version) { write(CLI_VERSION); return 0 }
  if (flags.help || positionals.length === 0) { write(HELP_TEXT); return 0 }

  const [cmd, sub, ...rest] = positionals
  if (cmd === 'mcp') {
    startMcpStdioServer({ cwd: typeof flags.cwd === 'string' ? flags.cwd : process.cwd(), stateDir: io.stateDir })
    return 0
  }
  if (cmd === 'install-cli') {
    const res = installCliShim(typeof flags.dir === 'string' ? flags.dir : undefined)
    write(flags.json ? JSON.stringify(res, null, 2) : `已安装 CLI 到 ${res.shimPath}\n请确保 ${res.binDir} 在 PATH 中（Orca 启动的 Agent 会自动注入）。`)
    return 0
  }

  const client = io.client ?? createConnectorClient({
    cwd: typeof flags.cwd === 'string' ? flags.cwd : process.cwd(),
    stateDir: io.stateDir
  })
  const repo = typeof flags.repo === 'string' ? flags.repo : undefined
  const emit = (data, kind) => {
    write(flags.json ? JSON.stringify(data, null, 2) : formatHuman(kind, data))
    return 0
  }

  try {
    if (cmd === 'context') {
      return emit(await client.call('context', { includeRemote: true }))
    }
    if (cmd === 'auth' && (sub === 'status' || !sub)) {
      return emit(await client.call('auth.status', {}))
    }
    if (cmd === 'repo') {
      if (sub === 'list') {
        return emit(await client.call('repo.list', {
          visibility: flags.visibility, q: flags.q, sort: flags.sort,
          page: intFlag(flags, 'page', 1), perPage: intFlag(flags, 'per-page', 20)
        }))
      }
      return emit(await client.call('repo.get', { repository: repo || sub }))
    }
    if (cmd === 'branch') {
      if (sub === 'create') {
        const branchName = rest[0]
        if (!branchName) throw new Error('请提供分支名称：orca-gitee branch create <name> [--from <ref>]')
        return emit(await client.call('branches.create', { repository: repo, branchName, refs: flags.from }))
      }
      return emit(await client.call('branches.list', {
        repository: repo, page: intFlag(flags, 'page', 1), perPage: intFlag(flags, 'per-page', 30)
      }))
    }
    if (cmd === 'checks') {
      const ref = sub || flags.ref
      if (!ref) throw new Error('请提供分支名或提交 SHA：orca-gitee checks <ref>')
      return emit(await client.call('checks.list', { repository: repo, ref }))
    }
    if (cmd === 'issue') {
      const target = rest[0]
      if (!sub || sub === 'list') {
        return emit(await client.call('issues.list', {
          repository: repo, state: flags.state || 'open',
          labels: flags.labels, assignee: flags.assignee, creator: flags.creator,
          q: flags.q, sort: flags.sort, direction: flags.direction,
          page: intFlag(flags, 'page', 1), perPage: intFlag(flags, 'per-page', 20)
        }), 'issues')
      }
      if (sub === 'view') {
        if (!target) throw new Error('请提供 Issue 编号：orca-gitee issue view <number>')
        if (flags.full || flags.comments || flags.pulls) {
          return emit(await client.call('issues.detail', { repository: repo, number: target }))
        }
        return emit(await client.call('issues.get', { repository: repo, number: target }))
      }
      if (sub === 'create') {
        const body = await readBodyFlag(flags, stdin)
        return emit(await client.call('issues.create', {
          repository: repo, title: flags.title, body,
          issueType: flags.type, assignee: flags.assignee,
          labels: csvFlag(flags, 'labels'),
          milestone: intFlag(flags, 'milestone', undefined),
          branch: flags.branch
        }))
      }
      if (sub === 'edit' || sub === 'close' || sub === 'reopen') {
        if (!target) throw new Error(`请提供 Issue 编号：orca-gitee issue ${sub} <number>`)
        const body = await readBodyFlag(flags, stdin)
        const state = sub === 'close' ? 'closed' : sub === 'reopen' ? 'open' : flags.state
        return emit(await client.call('issues.update', {
          repository: repo, number: target, title: flags.title, body, state,
          assignee: flags.assignee, labels: csvFlag(flags, 'labels'),
          milestone: intFlag(flags, 'milestone', undefined), branch: flags.branch
        }))
      }
      if (sub === 'comment') {
        if (!target) throw new Error('请提供 Issue 编号：orca-gitee issue comment <number> --body "..."')
        const body = await readBodyFlag(flags, stdin)
        return emit(await client.call('issues.comments.create', { repository: repo, number: target, body }))
      }
      if (sub === 'label') {
        if (!target) throw new Error('请提供 Issue 编号：orca-gitee issue label <number> --labels a,b [--mode add|replace|remove]')
        return emit(await client.call('issues.labels.set', {
          repository: repo, number: target, labels: csvFlag(flags, 'labels') || [], mode: flags.mode || 'replace'
        }))
      }
      throw new Error(`未知 issue 子命令：${sub}`)
    }
    if (cmd === 'pr') {
      const target = rest[0]
      const resolvePrNum = async () => {
        if (target) return Number(target)
        const ctx = await client.call('context', { includeRemote: true })
        if (ctx?.currentBranchPr?.prNumber) return ctx.currentBranchPr.prNumber
        throw new Error('请指定 PR 编号，或切换到已关联打开 PR 的分支。')
      }
      if (!sub || sub === 'list') {
        return emit(await client.call('pulls.list', {
          repository: repo, state: flags.state || 'open',
          head: flags.head, base: flags.base, author: flags.author,
          assignee: flags.assignee, tester: flags.tester, labels: flags.labels,
          page: intFlag(flags, 'page', 1), perPage: intFlag(flags, 'per-page', 20)
        }), 'pulls')
      }
      if (sub === 'status') {
        const ctx = await client.call('context', { includeRemote: true })
        return emit({ repository: ctx.repository, currentBranch: ctx.currentBranch, defaultBranch: ctx.defaultBranch, currentBranchPr: ctx.currentBranchPr ?? null })
      }
      if (sub === 'view') {
        const num = await resolvePrNum()
        if (flags.full || flags.comments || flags.files || flags.commits || flags.checks) {
          return emit(await client.call('pulls.detail', { repository: repo, number: num }))
        }
        return emit(await client.call('pulls.get', { repository: repo, number: num }))
      }
      if (sub === 'create') {
        const body = await readBodyFlag(flags, stdin)
        return emit(await client.call('pulls.create', {
          repository: repo, title: flags.title, head: flags.head, base: flags.base, body,
          issue: flags.issue, labels: csvFlag(flags, 'labels'),
          assignees: csvFlag(flags, 'assignees'), testers: csvFlag(flags, 'testers'),
          milestoneNumber: intFlag(flags, 'milestone', undefined),
          draft: flags.draft === true ? true : undefined,
          pruneSourceBranch: flags.prune === true ? true : undefined,
          closeRelatedIssue: flags['close-issue'] === true ? true : undefined,
          squash: flags.squash === true ? true : undefined
        }))
      }
      if (sub === 'edit' || sub === 'close' || sub === 'reopen') {
        const num = await resolvePrNum()
        const body = await readBodyFlag(flags, stdin)
        const state = sub === 'close' ? 'closed' : sub === 'reopen' ? 'open' : flags.state
        const draft = flags.draft === true ? true : flags.ready === true ? false : undefined
        return emit(await client.call('pulls.update', {
          repository: repo, number: num, title: flags.title, body, state, draft, labels: csvFlag(flags, 'labels')
        }))
      }
      if (sub === 'diff') {
        return emit(await client.call('pulls.files.list', { repository: repo, number: await resolvePrNum() }), 'diff')
      }
      if (sub === 'checks') {
        const detail = await client.call('pulls.detail', { repository: repo, number: await resolvePrNum() })
        return emit({ repository: detail.repository, number: detail.pull.prNumber, headSha: detail.pull.headSha, checks: detail.checks })
      }
      if (sub === 'comment') {
        const num = await resolvePrNum()
        const body = await readBodyFlag(flags, stdin)
        return emit(await client.call('pulls.comments.create', {
          repository: repo, number: num, body,
          commitId: flags.commit, path: flags.path, position: intFlag(flags, 'position', undefined)
        }))
      }
      if (sub === 'review') {
        const num = await resolvePrNum()
        const results = {}
        if (flags['add-reviewer']) results.addReviewers = await client.call('pulls.reviewers', { repository: repo, number: num, role: 'assignees', action: 'add', users: csvFlag(flags, 'add-reviewer') })
        if (flags['rm-reviewer']) results.removeReviewers = await client.call('pulls.reviewers', { repository: repo, number: num, role: 'assignees', action: 'remove', users: csvFlag(flags, 'rm-reviewer') })
        if (flags['add-tester']) results.addTesters = await client.call('pulls.reviewers', { repository: repo, number: num, role: 'testers', action: 'add', users: csvFlag(flags, 'add-tester') })
        if (flags['rm-tester']) results.removeTesters = await client.call('pulls.reviewers', { repository: repo, number: num, role: 'testers', action: 'remove', users: csvFlag(flags, 'rm-tester') })
        if (flags.body || flags['body-file']) results.comment = await client.call('pulls.comments.create', { repository: repo, number: num, body: await readBodyFlag(flags, stdin) })
        if (flags.test) results.test = await client.call('pulls.test', { repository: repo, number: num, force: flags.force === true })
        if (flags.approve || Object.keys(results).length === 0) results.review = await client.call('pulls.review', { repository: repo, number: num, force: flags.force === true })
        return emit(results)
      }
      if (sub === 'merge') {
        const num = await resolvePrNum()
        return emit(await client.call('pulls.merge', {
          repository: repo, number: num, mergeMethod: flags.method,
          pruneSourceBranch: flags.prune === true ? true : undefined,
          closeRelatedIssue: flags['close-issue'] === true ? true : undefined,
          title: flags.title, description: flags.description
        }))
      }
      throw new Error(`未知 pr 子命令：${sub}`)
    }
    if (cmd === 'release') {
      if (sub === 'create') {
        const tagName = rest[0] || flags.tag
        if (!tagName) throw new Error('请提供 Tag 名称：orca-gitee release create <tag> [--name <n>] [--target <ref>]')
        const body = await readBodyFlag(flags, stdin)
        return emit(await client.call('releases.create', {
          repository: repo, tagName, name: flags.name, body,
          targetCommitish: flags.target, prerelease: flags.prerelease === true
        }))
      }
      return emit(await client.call('releases.list', { repository: repo, page: intFlag(flags, 'page', 1), perPage: intFlag(flags, 'per-page', 20) }))
    }
    if (cmd === 'search') {
      const q = rest.join(' ') || flags.q
      if (sub === 'repos' || sub === 'repositories') {
        return emit(await client.call('search.repositories', { q, owner: flags.owner, sort: flags.sort, page: intFlag(flags, 'page', 1) }))
      }
      return emit(await client.call('search.issues', { q: sub === 'issues' ? q : [sub, ...rest].join(' '), repository: repo, state: flags.state, label: flags.label, page: intFlag(flags, 'page', 1) }), 'issues')
    }
    if (cmd === 'worktree') {
      const target = rest[0]
      if (sub === 'issue' && target) {
        return emit(await client.call('workspace.createFromIssue', { repository: repo, number: target, launchAgent: Boolean(flags.agent), agent: typeof flags.agent === 'string' ? flags.agent : undefined }))
      }
      if (sub === 'pr' && target) {
        return emit(await client.call('workspace.reviewPull', { repository: repo, number: Number(target), launchAgent: Boolean(flags.agent), agent: typeof flags.agent === 'string' ? flags.agent : undefined }))
      }
      throw new Error('用法：orca-gitee worktree issue <number> [--agent <id>] 或 worktree pr <number> [--agent <id>]')
    }
    throw new Error(`未知命令：${cmd}。运行 orca-gitee --help 查看帮助。`)
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    if (flags.json) writeErr(JSON.stringify({ ok: false, error: msg }))
    else writeErr(`错误：${msg}`)
    return 1
  }
}
