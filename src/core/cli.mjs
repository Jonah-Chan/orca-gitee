import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { createConnectorClient } from './bridge-client.mjs'
import {
  assertAllowedFlags, boolFlag, CLI_VERSION, csvFlag, formatHuman,
  getCommandHelp, HELP_TEXT, intFlag, parseArgs, readBodyFlag
} from './cli-format.mjs'
import { detectLocalGitContext } from './git-local.mjs'
import { parseRepository, requireRef } from './http.mjs'
import { startMcpStdioServer } from './mcp-server.mjs'
import { writeCliShim } from './shim.mjs'

const execFileAsync = promisify(execFile)
const BASE_FLAGS = ['repo', 'cwd', 'json', 'help', 'version']
const LABEL_MODES = new Set(['add', 'replace', 'remove'])
const API_METHODS = new Set(['GET', 'POST', 'PATCH', 'PUT', 'DELETE'])

function installCliShim(targetDir) {
  const binDir = targetDir ? resolve(targetDir) : join(homedir(), '.orca', 'bin')
  const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
  const cliTarget = join(pluginRoot, 'bin', 'orca-gitee.mjs')
  const shimPath = writeCliShim(binDir, cliTarget)
  return { installed: true, binDir, shimPath, target: cliTarget }
}

async function defaultRunGit(cwd, args) {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, LC_ALL: 'C' }
  })
  return stdout
}

function parsePrNumberArg(raw) {
  if (typeof raw !== 'string') throw new Error('PR 编号无效，应为正整数（如 18、#18 或 !18）。')
  const cleaned = raw.trim().replace(/^[#!]/, '')
  if (!/^\d+$/.test(cleaned)) throw new Error(`PR 编号无效：${raw}，应为正整数（如 18、#18 或 !18）。`)
  const num = Number(cleaned)
  if (!Number.isSafeInteger(num) || num <= 0 || num > 2147483647) {
    throw new Error(`PR 编号无效：${raw}，应为正整数。`)
  }
  return num
}

function parsePositiveIntArg(raw, label) {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw.trim())) {
    throw new Error(`${label}无效，应为正整数。`)
  }
  const num = Number(raw.trim())
  if (!Number.isSafeInteger(num) || num <= 0 || num > 2147483647) {
    throw new Error(`${label}无效，应为正整数。`)
  }
  return num
}

function resolveLabelMutation(flags) {
  const mode = flags.mode ?? 'replace'
  if (typeof mode !== 'string' || !LABEL_MODES.has(mode)) {
    throw new Error('参数 --mode 无效，仅支持 add、replace 或 remove。')
  }
  const labels = csvFlag(flags, 'labels')
  const clear = boolFlag(flags, 'clear') === true
  if (clear) {
    if (mode !== 'replace') throw new Error('--clear 仅能与 --mode replace 一起使用。')
    if (labels && labels.length > 0) throw new Error('--clear 不能与非空 --labels 同时使用。')
    return { labels: [], mode: 'replace', clearAll: true }
  }
  if (!labels || labels.length === 0) {
    throw new Error('请通过 --labels 指定至少一个标签（如需清空全部标签，请显式传入 --clear）。')
  }
  return { labels, mode }
}

function parseKeyValueList(entries, flagName) {
  const out = {}
  for (const item of entries || []) {
    const idx = String(item).indexOf('=')
    if (idx <= 0) throw new Error(`参数 --${flagName} 格式无效（应为 key=value）：${item}`)
    const key = String(item).slice(0, idx).trim()
    const val = String(item).slice(idx + 1)
    if (!key) throw new Error(`参数 --${flagName} 键名不能为空：${item}`)
    out[key] = val
  }
  return out
}

async function handleIssueCommand({ sub, rest, flags, repo, client, stdin, emit }) {
  const target = rest[0]
  if (!sub || sub === 'list') {
    assertAllowedFlags(flags, [...BASE_FLAGS, 'state', 'labels', 'assignee', 'creator', 'milestone', 'q', 'sort', 'direction', 'page', 'per-page'], 'issue list')
    const labelList = csvFlag(flags, 'labels')
    return emit(await client.call('issues.list', {
      repository: repo,
      state: flags.state || 'open',
      labels: labelList && labelList.length ? labelList.join(',') : undefined,
      assignee: flags.assignee,
      creator: flags.creator,
      milestone: flags.milestone,
      q: flags.q,
      sort: flags.sort,
      direction: flags.direction,
      page: intFlag(flags, 'page', 1),
      perPage: intFlag(flags, 'per-page', 20)
    }), 'issues')
  }
  if (sub === 'view') {
    assertAllowedFlags(flags, [...BASE_FLAGS, 'full', 'comments', 'pulls'], 'issue view')
    if (!target) throw new Error('请提供 Issue 编号：orca-gitee issue view <number>')
    if (flags.full || flags.comments || flags.pulls) {
      return emit(await client.call('issues.detail', { repository: repo, number: target }), 'issue')
    }
    return emit(await client.call('issues.get', { repository: repo, number: target }), 'issue')
  }
  if (sub === 'create') {
    assertAllowedFlags(flags, [...BASE_FLAGS, 'title', 'body', 'body-file', 'type', 'assignee', 'labels', 'milestone', 'branch'], 'issue create')
    const body = await readBodyFlag(flags, stdin)
    return emit(await client.call('issues.create', {
      repository: repo,
      title: flags.title,
      body,
      issueType: flags.type,
      assignee: flags.assignee,
      labels: csvFlag(flags, 'labels'),
      milestone: intFlag(flags, 'milestone', undefined),
      branch: flags.branch
    }), 'issue')
  }
  if (sub === 'edit' || sub === 'close' || sub === 'reopen') {
    assertAllowedFlags(flags, [...BASE_FLAGS, 'title', 'body', 'body-file', 'state', 'assignee', 'labels', 'milestone', 'branch'], `issue ${sub}`)
    if (!target) throw new Error(`请提供 Issue 编号：orca-gitee issue ${sub} <number>`)
    const body = await readBodyFlag(flags, stdin)
    const state = sub === 'close' ? 'closed' : sub === 'reopen' ? 'open' : flags.state
    return emit(await client.call('issues.update', {
      repository: repo,
      number: target,
      title: flags.title,
      body,
      state,
      assignee: flags.assignee,
      labels: csvFlag(flags, 'labels'),
      milestone: intFlag(flags, 'milestone', undefined),
      branch: flags.branch
    }), 'issue')
  }
  if (sub === 'comment') {
    if (target === 'list') {
      assertAllowedFlags(flags, [...BASE_FLAGS, 'order', 'page', 'per-page'], 'issue comment list')
      if (!rest[1]) throw new Error('请提供 Issue 编号：orca-gitee issue comment list <number>')
      return emit(await client.call('issues.comments.list', {
        repository: repo,
        number: rest[1],
        order: flags.order,
        page: intFlag(flags, 'page', 1),
        perPage: intFlag(flags, 'per-page', 30)
      }), 'issue-comments')
    }
    if (target === 'edit') {
      assertAllowedFlags(flags, [...BASE_FLAGS, 'comment-id', 'body', 'body-file'], 'issue comment edit')
      const commentId = parsePositiveIntArg(rest[1] ?? flags['comment-id'], '评论 ID')
      const body = await readBodyFlag(flags, stdin)
      return emit(await client.call('issues.comments.update', { repository: repo, commentId, body }))
    }
    if (target === 'delete') {
      assertAllowedFlags(flags, [...BASE_FLAGS, 'comment-id'], 'issue comment delete')
      const commentId = parsePositiveIntArg(rest[1] ?? flags['comment-id'], '评论 ID')
      return emit(await client.call('issues.comments.delete', { repository: repo, commentId }))
    }
    assertAllowedFlags(flags, [...BASE_FLAGS, 'body', 'body-file'], 'issue comment')
    const issueNum = target === 'create' ? rest[1] : target
    if (!issueNum) throw new Error('请提供 Issue 编号：orca-gitee issue comment [create] <number> --body "..."')
    const body = await readBodyFlag(flags, stdin)
    return emit(await client.call('issues.comments.create', { repository: repo, number: issueNum, body }))
  }
  if (sub === 'label') {
    assertAllowedFlags(flags, [...BASE_FLAGS, 'labels', 'mode', 'clear'], 'issue label')
    if (!target) throw new Error('请提供 Issue 编号：orca-gitee issue label <number> --labels a,b [--mode add|replace|remove] [--clear]')
    const mutation = resolveLabelMutation(flags)
    return emit(await client.call('issues.labels.set', { repository: repo, number: target, ...mutation }))
  }
  throw new Error(`未知 issue 子命令：${sub}`)
}

async function handleApiCommand({ sub, flags, client, stdin, emit }) {
  assertAllowedFlags(flags, [...BASE_FLAGS, 'method', 'body', 'body-file', 'field', 'query'], 'api')
  if (!sub) throw new Error('请提供 Gitee API 路径：orca-gitee api <path> [--method GET|POST|PATCH|PUT|DELETE] [--body <json>] [--field k=v]')
  const rawBody = await readBodyFlag(flags, stdin)
  const method = String(flags.method || (rawBody !== undefined ? 'POST' : 'GET')).toUpperCase()
  if (!API_METHODS.has(method)) {
    throw new Error(`参数 --method 无效：${flags.method}，仅支持 GET、POST、PATCH、PUT、DELETE。`)
  }
  let path = sub
  const queryObj = {}
  const qIndex = path.indexOf('?')
  if (qIndex !== -1) {
    const qs = new URLSearchParams(path.slice(qIndex + 1))
    for (const [k, v] of qs.entries()) queryObj[k] = v
    path = path.slice(0, qIndex)
  }
  Object.assign(queryObj, parseKeyValueList(flags.query, 'query'))
  const fieldObj = parseKeyValueList(flags.field, 'field')

  let body
  if (rawBody !== undefined) {
    try {
      body = JSON.parse(rawBody)
    } catch {
      throw new Error('参数 --body / --body-file 必须为合法 JSON。')
    }
  }
  if (Object.keys(fieldObj).length > 0) {
    if (method === 'GET') {
      Object.assign(queryObj, fieldObj)
    } else {
      if (body !== undefined && (!body || typeof body !== 'object' || Array.isArray(body))) {
        throw new Error('当 --body 不是 JSON 对象时，无法同时合并 --field 参数。')
      }
      body = { ...(body || {}), ...fieldObj }
    }
  }
  const query = Object.keys(queryObj).length > 0 ? queryObj : undefined
  return emit(await client.call('api.request', { method, path, query, body }))
}

async function handlePrCommand({ sub, rest, flags, repo, cwd, client, stdin, runGit, emit }) {
  const target = rest[0]
  const resolvePrTarget = async (rawTarget = target) => {
    if (rawTarget !== undefined) return { number: parsePrNumberArg(rawTarget), repository: repo }
    const ctx = await client.call('context', { includeRemote: true })
    const ctxRepo = typeof ctx?.repository === 'string'
      ? (parseRepository(ctx.repository, true) || ctx.repository.trim())
      : ''
    if (repo) {
      const targetRepo = parseRepository(repo, true) || repo.trim()
      if (!ctxRepo || ctxRepo.toLowerCase() !== targetRepo.toLowerCase()) {
        throw new Error(`已显式指定仓库 ${repo}，但当前工作区对应仓库为 ${ctxRepo || '（无）'}，为防止跨仓误操作，请显式提供 PR 编号。`)
      }
    }
    if (ctx?.currentBranchPr?.prNumber) {
      const targetRepo = repo || ctxRepo
      if (!targetRepo) {
        throw new Error('无法确定当前分支 PR 所属的仓库，请显式指定 --repo 与 PR 编号。')
      }
      return { number: ctx.currentBranchPr.prNumber, repository: targetRepo }
    }
    throw new Error('请指定 PR 编号，或切换到已关联打开 PR 的分支。')
  }

  if (!sub || sub === 'list') {
    assertAllowedFlags(flags, [...BASE_FLAGS, 'state', 'head', 'base', 'author', 'assignee', 'tester', 'milestone', 'labels', 'sort', 'direction', 'page', 'per-page'], 'pr list')
    const labelList = csvFlag(flags, 'labels')
    return emit(await client.call('pulls.list', {
      repository: repo,
      state: flags.state || 'open',
      head: flags.head,
      base: flags.base,
      author: flags.author,
      assignee: flags.assignee,
      tester: flags.tester,
      milestoneNumber: intFlag(flags, 'milestone', undefined),
      labels: labelList && labelList.length ? labelList.join(',') : undefined,
      sort: flags.sort,
      direction: flags.direction,
      page: intFlag(flags, 'page', 1),
      perPage: intFlag(flags, 'per-page', 20)
    }), 'pulls')
  }
  if (sub === 'status') {
    assertAllowedFlags(flags, BASE_FLAGS, 'pr status')
    const ctx = await client.call('context', { includeRemote: true })
    return emit({
      repository: ctx.repository,
      currentBranch: ctx.currentBranch,
      defaultBranch: ctx.defaultBranch,
      currentBranchPr: ctx.currentBranchPr ?? null
    }, 'context')
  }
  if (sub === 'view') {
    assertAllowedFlags(flags, [...BASE_FLAGS, 'full', 'files', 'commits', 'comments', 'checks', 'max-patch-chars'], 'pr view')
    const pr = await resolvePrTarget()
    const wantDetail = flags.full === true || flags.files === true || flags.commits === true ||
      flags.comments === true || flags.checks === true || flags['max-patch-chars'] !== undefined
    if (!wantDetail) {
      return emit(await client.call('pulls.get', { repository: pr.repository, number: pr.number }), 'pull')
    }
    const isFull = flags.full === true
    return emit(await client.call('pulls.detail', {
      repository: pr.repository,
      number: pr.number,
      includeFiles: flags.files !== undefined ? flags.files === true : isFull,
      includeCommits: flags.commits !== undefined ? flags.commits === true : isFull,
      includeComments: flags.comments !== undefined ? flags.comments === true : isFull,
      includeChecks: flags.checks !== undefined ? flags.checks === true : isFull,
      maxPatchChars: intFlag(flags, 'max-patch-chars', undefined, { allowZero: true })
    }), 'pull')
  }
  if (sub === 'create') {
    assertAllowedFlags(flags, [...BASE_FLAGS, 'title', 'body', 'body-file', 'fill', 'head', 'base', 'issue', 'labels', 'assignees', 'testers', 'milestone', 'draft', 'prune', 'close-issue', 'squash'], 'pr create')
    let createRepo = repo
    let title = flags.title
    let body = await readBodyFlag(flags, stdin)
    if (boolFlag(flags, 'fill') === true && (!title || body === undefined)) {
      const local = await detectLocalGitContext(cwd).catch(() => null)
      let headSubject = local?.headSubject || null
      let headBody = local?.headBody ?? null
      if (!headSubject) {
        const ctx = await client.call('context', { includeRemote: false }).catch(() => null)
        headSubject = ctx?.headSubject || null
        if (headBody === null && typeof ctx?.headBody === 'string') headBody = ctx.headBody
        if (!createRepo && typeof ctx?.repository === 'string' && ctx.repository) createRepo = ctx.repository
      }
      if (!title && headSubject) title = headSubject
      if (body === undefined && headBody !== null) body = headBody
    }
    return emit(await client.call('pulls.create', {
      repository: createRepo,
      title,
      head: flags.head,
      base: flags.base,
      body,
      issue: flags.issue,
      labels: csvFlag(flags, 'labels'),
      assignees: csvFlag(flags, 'assignees'),
      testers: csvFlag(flags, 'testers'),
      milestoneNumber: intFlag(flags, 'milestone', undefined),
      draft: boolFlag(flags, 'draft'),
      pruneSourceBranch: boolFlag(flags, 'prune'),
      closeRelatedIssue: boolFlag(flags, 'close-issue'),
      squash: boolFlag(flags, 'squash')
    }), 'pull')
  }
  if (sub === 'edit' || sub === 'close' || sub === 'reopen') {
    assertAllowedFlags(flags, [...BASE_FLAGS, 'title', 'body', 'body-file', 'state', 'draft', 'ready', 'labels', 'milestone', 'close-issue', 'squash'], `pr ${sub}`)
    const pr = await resolvePrTarget()
    const body = await readBodyFlag(flags, stdin)
    const state = sub === 'close' ? 'closed' : sub === 'reopen' ? 'open' : flags.state
    if (flags.draft === true && flags.ready === true) {
      throw new Error('不能同时指定 --draft 与 --ready。')
    }
    const draft = flags.ready === true ? false : boolFlag(flags, 'draft')
    return emit(await client.call('pulls.update', {
      repository: pr.repository,
      number: pr.number,
      title: flags.title,
      body,
      state,
      draft,
      labels: csvFlag(flags, 'labels'),
      milestoneNumber: intFlag(flags, 'milestone', undefined),
      closeRelatedIssue: boolFlag(flags, 'close-issue'),
      squash: boolFlag(flags, 'squash')
    }), 'pull')
  }
  if (sub === 'ready') {
    assertAllowedFlags(flags, [...BASE_FLAGS, 'undo'], 'pr ready')
    const pr = await resolvePrTarget()
    const draft = boolFlag(flags, 'undo') === true
    return emit(await client.call('pulls.update', { repository: pr.repository, number: pr.number, draft }), 'pull')
  }

  if (sub === 'checkout') {
    assertAllowedFlags(flags, [...BASE_FLAGS, 'branch', 'force'], 'pr checkout')
    const pr = await resolvePrTarget()
    const { repository, pull } = await client.call('pulls.get', { repository: pr.repository, number: pr.number })
    const gitCtx = await detectLocalGitContext(cwd).catch(() => ({ remotes: [] }))
    const targetRepo = (repository || pr.repository || '').toLowerCase()
    const matchedRemote = (gitCtx.remotes || []).find(r => r.repository.toLowerCase() === targetRepo)
    if (!matchedRemote) {
      throw new Error(`当前目录没有指向 ${repository || pr.repository} 的 Gitee remote，拒绝从无关 remote 签出。`)
    }
    const remote = matchedRemote.name
    if (remote.startsWith('-')) throw new Error(`Git remote 名称无效：${remote}`)

    const expectedSha = typeof pull?.headSha === 'string' && /^[0-9a-f]{40}$/i.test(pull.headSha) ? pull.headSha.toLowerCase() : ''
    if (!expectedSha) throw new Error('PR 缺少有效的 headSha，无法安全核验签出提交。')

    const sameRepo = Boolean(pull?.headRepo && targetRepo && pull.headRepo.toLowerCase() === targetRepo)
    let localBranch = flags.branch
    if (!localBranch) {
      if (sameRepo && typeof pull?.headRef === 'string' && pull.headRef && !pull.headRef.startsWith('-')) {
        try { localBranch = requireRef(pull.headRef, '本地分支名') } catch { localBranch = `pr-${pr.number}` }
      } else {
        localBranch = `pr-${pr.number}`
      }
    } else {
      localBranch = requireRef(localBranch, '本地分支名')
      if (localBranch.startsWith('-')) throw new Error(`本地分支名不能以 - 开头：${localBranch}`)
    }
    try {
      await runGit(cwd, ['fetch', '--no-tags', remote, `refs/pull/${pr.number}/head`])
    } catch (firstErr) {
      if (sameRepo && pull?.headRef) {
        await runGit(cwd, ['fetch', '--no-tags', remote, `refs/heads/${requireRef(pull.headRef, '源分支')}`])
      } else {
        throw firstErr
      }
    }
    const fetchedSha = (await runGit(cwd, ['rev-parse', 'FETCH_HEAD'])).trim().toLowerCase()
    if (fetchedSha !== expectedSha) {
      throw new Error(`抓取到的提交（${fetchedSha.slice(0, 12)}）与 PR headSha（${expectedSha.slice(0, 12)}）不一致，已中止签出。`)
    }
    let existingSha = ''
    try {
      existingSha = (await runGit(cwd, ['rev-parse', '--verify', '--quiet', `refs/heads/${localBranch}`])).trim().toLowerCase()
    } catch {
      existingSha = ''
    }
    if (existingSha) {
      if (existingSha === expectedSha) {
        await runGit(cwd, ['checkout', localBranch])
      } else if (boolFlag(flags, 'force') === true) {
        await runGit(cwd, ['checkout', '-B', localBranch, expectedSha])
      } else {
        throw new Error(`本地分支 ${localBranch} 已存在且指向不同提交（${existingSha.slice(0, 12)}），为防止覆盖本地提交已中止签出；请使用 --branch 指定新分支名，或确认后加 --force 覆盖。`)
      }
    } else {
      await runGit(cwd, ['checkout', '-b', localBranch, expectedSha])
    }
    return emit({
      repository,
      number: pr.number,
      remote,
      branch: localBranch,
      headRef: pull?.headRef || null,
      headSha: expectedSha,
      checkedOut: true
    }, 'checkout')
  }
  if (sub === 'diff') {
    assertAllowedFlags(flags, BASE_FLAGS, 'pr diff')
    const pr = await resolvePrTarget()
    return emit(await client.call('pulls.files.list', { repository: pr.repository, number: pr.number }), 'diff')
  }
  if (sub === 'checks') {
    assertAllowedFlags(flags, BASE_FLAGS, 'pr checks')
    const pr = await resolvePrTarget()
    const detail = await client.call('pulls.detail', {
      repository: pr.repository,
      number: pr.number,
      includeFiles: false,
      includeCommits: false,
      includeComments: false,
      includeChecks: true
    })
    return emit({
      repository: detail.repository,
      number: detail.pull.prNumber,
      headSha: detail.pull.headSha,
      checks: detail.checks
    }, 'checks')
  }
  if (sub === 'comment') {
    if (target === 'list') {
      assertAllowedFlags(flags, [...BASE_FLAGS, 'comment-type', 'resolved', 'direction', 'page', 'per-page'], 'pr comment list')
      const pr = await resolvePrTarget(rest[1])
      return emit(await client.call('pulls.comments.list', {
        repository: pr.repository,
        number: pr.number,
        commentType: flags['comment-type'],
        resolved: boolFlag(flags, 'resolved'),
        direction: flags.direction,
        page: intFlag(flags, 'page', 1),
        perPage: intFlag(flags, 'per-page', 30)
      }), 'pr-comments')
    }
    if (target === 'edit') {
      assertAllowedFlags(flags, [...BASE_FLAGS, 'comment-id', 'body', 'body-file'], 'pr comment edit')
      const commentId = parsePositiveIntArg(rest[1] ?? flags['comment-id'], '评论 ID')
      const body = await readBodyFlag(flags, stdin)
      return emit(await client.call('pulls.comments.update', { repository: repo, commentId, body }))
    }
    if (target === 'delete') {
      assertAllowedFlags(flags, [...BASE_FLAGS, 'comment-id'], 'pr comment delete')
      const commentId = parsePositiveIntArg(rest[1] ?? flags['comment-id'], '评论 ID')
      return emit(await client.call('pulls.comments.delete', { repository: repo, commentId }))
    }
    if (target === 'resolve' || target === 'unresolve') {
      assertAllowedFlags(flags, [...BASE_FLAGS, 'comment-id'], `pr comment ${target}`)
      const commentId = parsePositiveIntArg(rest[1] ?? flags['comment-id'], '评论 ID')
      return emit(await client.call('pulls.comments.resolve', { repository: repo, commentId, resolved: target === 'resolve' }))
    }
    assertAllowedFlags(flags, [...BASE_FLAGS, 'body', 'body-file', 'commit', 'path', 'position'], 'pr comment')
    const pr = await resolvePrTarget(target === 'create' ? rest[1] : target)
    const body = await readBodyFlag(flags, stdin)
    return emit(await client.call('pulls.comments.create', {
      repository: pr.repository,
      number: pr.number,
      body,
      commitId: flags.commit,
      path: flags.path,
      position: intFlag(flags, 'position', undefined)
    }))
  }
  if (sub === 'review') {
    assertAllowedFlags(flags, [...BASE_FLAGS, 'approve', 'test', 'force', 'body', 'body-file', 'add-reviewer', 'rm-reviewer', 'add-tester', 'rm-tester'], 'pr review')
    const hasAction = Boolean(
      flags.approve === true || flags.test === true ||
      flags.body !== undefined || flags['body-file'] !== undefined ||
      flags['add-reviewer'] !== undefined || flags['rm-reviewer'] !== undefined ||
      flags['add-tester'] !== undefined || flags['rm-tester'] !== undefined
    )
    if (!hasAction) {
      throw new Error('pr review 必须显式指定至少一项操作：--approve、--test、--body/--body-file、--add-reviewer、--rm-reviewer、--add-tester 或 --rm-tester。')
    }
    if (flags.force === true && flags.approve !== true && flags.test !== true) {
      throw new Error('--force 仅能与 --approve 或 --test 同时使用。')
    }
    const pr = await resolvePrTarget()
    let targetRepo = pr.repository
    if (!targetRepo) {
      const ctx = await client.call('context', { includeRemote: false })
      const ctxRepo = typeof ctx?.repository === 'string'
        ? (parseRepository(ctx.repository, true) || ctx.repository.trim())
        : ''
      if (!ctxRepo) {
        throw new Error('未检测到当前工作区的 Gitee 仓库，请通过 --repo 指定 owner/repo。')
      }
      targetRepo = ctxRepo
    }
    const results = {}
    const reviewerOps = [
      ['add-reviewer', 'assignees', 'add', 'addReviewers'],
      ['rm-reviewer', 'assignees', 'remove', 'removeReviewers'],
      ['add-tester', 'testers', 'add', 'addTesters'],
      ['rm-tester', 'testers', 'remove', 'removeTesters']
    ]
    for (const [flagKey, role, action, resKey] of reviewerOps) {
      if (flags[flagKey] !== undefined) {
        const users = csvFlag(flags, flagKey)
        if (!users || !users.length) throw new Error(`参数 --${flagKey} 至少需要提供一个用户名。`)
        results[resKey] = await client.call('pulls.reviewers', { repository: targetRepo, number: pr.number, role, action, users })
      }
    }
    if (flags.body !== undefined || flags['body-file'] !== undefined) {
      results.comment = await client.call('pulls.comments.create', { repository: targetRepo, number: pr.number, body: await readBodyFlag(flags, stdin) })
    }
    if (flags.test === true) {
      results.test = await client.call('pulls.test', { repository: targetRepo, number: pr.number, force: flags.force === true })
    }
    if (flags.approve === true) {
      results.review = await client.call('pulls.review', { repository: targetRepo, number: pr.number, force: flags.force === true })
    }
    return emit(results)
  }
  if (sub === 'merge') {
    assertAllowedFlags(flags, [...BASE_FLAGS, 'method', 'merge', 'squash', 'rebase', 'prune', 'close-issue', 'title', 'description'], 'pr merge')
    const chosen = []
    if (flags.merge === true) chosen.push('merge')
    if (flags.squash === true) chosen.push('squash')
    if (flags.rebase === true) chosen.push('rebase')
    if (typeof flags.method === 'string') {
      const m = flags.method.trim().toLowerCase()
      if (!['merge', 'squash', 'rebase'].includes(m)) {
        throw new Error(`参数 --method 无效：${flags.method}，仅支持 merge、squash 或 rebase。`)
      }
      if (!chosen.includes(m)) chosen.push(m)
    }
    if (chosen.length > 1) {
      throw new Error(`不能同时指定多种合并方式：${chosen.join('、')}。`)
    }
    const pr = await resolvePrTarget()
    return emit(await client.call('pulls.merge', {
      repository: pr.repository,
      number: pr.number,
      mergeMethod: chosen[0],
      pruneSourceBranch: boolFlag(flags, 'prune'),
      closeRelatedIssue: boolFlag(flags, 'close-issue'),
      title: flags.title,
      description: flags.description
    }), 'merge')
  }
  if (sub === 'label') {
    assertAllowedFlags(flags, [...BASE_FLAGS, 'labels', 'mode', 'clear'], 'pr label')
    const pr = await resolvePrTarget()
    const mutation = resolveLabelMutation(flags)
    return emit(await client.call('pulls.labels.set', { repository: pr.repository, number: pr.number, ...mutation }))
  }
  throw new Error(`未知 pr 子命令：${sub}`)
}

export async function runCli(argv, io = {}) {
  const out = io.stdout ?? process.stdout
  const errOut = io.stderr ?? process.stderr
  const stdin = io.stdin ?? process.stdin
  const runGit = io.runGit ?? defaultRunGit
  const write = (text) => out.write(`${text}\n`)
  const writeErr = (text) => errOut.write(`${text}\n`)

  let flags = {}
  try {
    const parsed = parseArgs(argv)
    const positionals = parsed.positionals
    flags = parsed.flags

    if (flags.version && positionals.length === 0) { write(CLI_VERSION); return 0 }
    if (flags.help) { write(getCommandHelp(positionals)); return 0 }
    if (positionals.length === 0) { write(HELP_TEXT); return 0 }

    const [cmd, sub, ...rest] = positionals
    const cwd = typeof flags.cwd === 'string' ? flags.cwd : process.cwd()

    if (cmd === 'mcp') {
      assertAllowedFlags(flags, ['cwd', 'help', 'version'], 'mcp')
      const server = startMcpStdioServer({ stdin, stdout: out, client: io.client, cwd, stateDir: io.stateDir })
      if (!stdin.readableEnded && typeof stdin.once === 'function') {
        if (typeof stdin.resume === 'function') stdin.resume()
        await new Promise(resolveEnd => {
          let done = false
          const finish = () => { if (!done) { done = true; resolveEnd() } }
          stdin.once('end', finish)
          stdin.once('close', finish)
        })
      }
      await server.waitIdle()
      return 0
    }
    if (cmd === 'install-cli') {
      assertAllowedFlags(flags, ['dir', 'json', 'help', 'version'], 'install-cli')
      const res = installCliShim(typeof flags.dir === 'string' ? flags.dir : undefined)
      write(flags.json
        ? JSON.stringify(res, null, 2)
        : `已安装 CLI 到 ${res.shimPath}\n请手动将 ${res.binDir} 加入 PATH（例如在 ~/.zshrc 中添加：export PATH="${res.binDir}:$PATH"）。`)
      return 0
    }

    const client = io.client ?? createConnectorClient({ cwd, stateDir: io.stateDir })
    const repo = typeof flags.repo === 'string' ? flags.repo : undefined
    const emit = (data, kind) => {
      write(flags.json ? JSON.stringify(data, null, 2) : formatHuman(kind, data))
      return 0
    }

    if (cmd === 'context') {
      assertAllowedFlags(flags, [...BASE_FLAGS, 'remote'], 'context')
      return emit(await client.call('context', { includeRemote: flags.remote !== false }), 'context')
    }
    if (cmd === 'auth') {
      if (!sub || sub === 'status') {
        assertAllowedFlags(flags, BASE_FLAGS, 'auth status')
        return emit(await client.call('auth.status', {}), 'auth')
      }
      throw new Error(`未知 auth 子命令：${sub}（支持 status）。`)
    }
    if (cmd === 'repo') {
      if (sub === 'list') {
        assertAllowedFlags(flags, [...BASE_FLAGS, 'visibility', 'q', 'sort', 'direction', 'page', 'per-page'], 'repo list')
        return emit(await client.call('repo.list', {
          visibility: flags.visibility,
          q: flags.q,
          sort: flags.sort,
          direction: flags.direction,
          page: intFlag(flags, 'page', 1),
          perPage: intFlag(flags, 'per-page', 20)
        }), 'repos')
      }
      if (!sub || sub === 'view') {
        assertAllowedFlags(flags, BASE_FLAGS, 'repo view')
        return emit(await client.call('repo.get', { repository: repo || (sub === 'view' ? rest[0] : undefined) }), 'repo')
      }
      throw new Error(`未知 repo 子命令：${sub}（支持 view、list）。`)
    }
    if (cmd === 'branch') {
      if (sub === 'create') {
        assertAllowedFlags(flags, [...BASE_FLAGS, 'from'], 'branch create')
        const branchName = rest[0]
        if (!branchName) throw new Error('请提供分支名称：orca-gitee branch create <name> [--from <ref>]')
        return emit(await client.call('branches.create', { repository: repo, branchName, refs: flags.from }))
      }
      if (!sub || sub === 'list') {
        assertAllowedFlags(flags, [...BASE_FLAGS, 'sort', 'direction', 'page', 'per-page'], 'branch list')
        return emit(await client.call('branches.list', {
          repository: repo,
          sort: flags.sort,
          direction: flags.direction,
          page: intFlag(flags, 'page', 1),
          perPage: intFlag(flags, 'per-page', 30)
        }), 'branches')
      }
      throw new Error(`未知 branch 子命令：${sub}（支持 list、create）。`)
    }
    if (cmd === 'commit') {
      if (sub === 'view') {
        assertAllowedFlags(flags, [...BASE_FLAGS, 'sha', 'ref'], 'commit view')
        const sha = rest[0] || flags.sha || flags.ref
        if (!sha) throw new Error('请提供提交 SHA：orca-gitee commit view <sha>')
        return emit(await client.call('commits.get', { repository: repo, sha }), 'commit')
      }
      if (!sub || sub === 'list') {
        assertAllowedFlags(flags, [...BASE_FLAGS, 'sha', 'ref', 'path', 'author', 'page', 'per-page'], 'commit list')
        return emit(await client.call('commits.list', {
          repository: repo,
          sha: flags.sha || flags.ref,
          path: flags.path,
          author: flags.author,
          page: intFlag(flags, 'page', 1),
          perPage: intFlag(flags, 'per-page', 20)
        }), 'commits')
      }
      throw new Error(`未知 commit 子命令：${sub}（支持 list、view）。`)
    }
    if (cmd === 'compare') {
      assertAllowedFlags(flags, [...BASE_FLAGS, 'base', 'head'], 'compare')
      let base = flags.base
      let head = flags.head
      if (sub && sub.includes('...') && !rest[0]) {
        const parts = sub.split('...')
        if (parts.length === 2 && parts[0] && parts[1]) {
          base = base || parts[0]
          head = head || parts[1]
        }
      } else {
        base = base || sub
        head = head || rest[0]
      }
      if (!base || !head) throw new Error('请提供比较基准与目标：orca-gitee compare <base> <head>')
      return emit(await client.call('commits.compare', { repository: repo, base, head }), 'compare')
    }

    if (cmd === 'checks') {
      assertAllowedFlags(flags, [...BASE_FLAGS, 'ref', 'check-name', 'state', 'filter', 'page', 'per-page'], 'checks')
      const ref = sub || flags.ref
      if (!ref) throw new Error('请提供分支名或提交 SHA：orca-gitee checks <ref>')
      return emit(await client.call('checks.list', {
        repository: repo,
        ref,
        checkName: flags['check-name'],
        status: flags.state,
        filter: flags.filter,
        page: intFlag(flags, 'page', 1),
        perPage: intFlag(flags, 'per-page', 30)
      }), 'checks')
    }
    if (cmd === 'label') {
      if (!sub || sub === 'list') {
        assertAllowedFlags(flags, BASE_FLAGS, 'label list')
        return emit(await client.call('labels.list', { repository: repo }), 'labels')
      }
      throw new Error(`未知 label 子命令：${sub}（支持 list）。`)
    }
    if (cmd === 'milestone') {
      if (!sub || sub === 'list') {
        assertAllowedFlags(flags, [...BASE_FLAGS, 'state', 'page', 'per-page'], 'milestone list')
        return emit(await client.call('milestones.list', {
          repository: repo,
          state: flags.state,
          page: intFlag(flags, 'page', 1),
          perPage: intFlag(flags, 'per-page', 30)
        }), 'milestones')
      }
      throw new Error(`未知 milestone 子命令：${sub}（支持 list）。`)
    }
    if (cmd === 'collaborator') {
      if (!sub || sub === 'list') {
        assertAllowedFlags(flags, [...BASE_FLAGS, 'page', 'per-page'], 'collaborator list')
        return emit(await client.call('collaborators.list', {
          repository: repo,
          page: intFlag(flags, 'page', 1),
          perPage: intFlag(flags, 'per-page', 30)
        }), 'collaborators')
      }
      throw new Error(`未知 collaborator 子命令：${sub}（支持 list）。`)
    }
    if (cmd === 'issue') {
      return await handleIssueCommand({ sub, rest, flags, repo, client, stdin, emit })
    }
    if (cmd === 'pr') {
      return await handlePrCommand({ sub, rest, flags, repo, cwd, client, stdin, runGit, emit })
    }
    if (cmd === 'release') {
      if (sub === 'create') {
        assertAllowedFlags(flags, [...BASE_FLAGS, 'tag', 'name', 'body', 'body-file', 'target', 'prerelease'], 'release create')
        const tagName = rest[0] || flags.tag
        if (!tagName) throw new Error('请提供 Tag 名称：orca-gitee release create <tag> [--name <n>] [--target <ref>]')
        const body = await readBodyFlag(flags, stdin)
        return emit(await client.call('releases.create', {
          repository: repo,
          tagName,
          name: flags.name,
          body,
          targetCommitish: flags.target,
          prerelease: boolFlag(flags, 'prerelease') ?? false
        }))
      }
      if (!sub || sub === 'list') {
        assertAllowedFlags(flags, [...BASE_FLAGS, 'direction', 'page', 'per-page'], 'release list')
        return emit(await client.call('releases.list', {
          repository: repo,
          direction: flags.direction,
          page: intFlag(flags, 'page', 1),
          perPage: intFlag(flags, 'per-page', 20)
        }), 'releases')
      }
      throw new Error(`未知 release 子命令：${sub}（支持 list、create）。`)
    }
    if (cmd === 'search') {
      if (sub === 'repos' || sub === 'repositories') {
        assertAllowedFlags(flags, [...BASE_FLAGS, 'q', 'owner', 'sort', 'order', 'page', 'per-page'], 'search repos')
        const q = (rest.join(' ') || (typeof flags.q === 'string' ? flags.q : '')).trim()
        if (!q) throw new Error('请提供搜索关键词：orca-gitee search repos <query>')
        return emit(await client.call('search.repositories', {
          q,
          owner: flags.owner,
          sort: flags.sort,
          order: flags.order,
          page: intFlag(flags, 'page', 1),
          perPage: intFlag(flags, 'per-page', 20)
        }), 'repos')
      }
      if (!sub || sub === 'issues') {
        assertAllowedFlags(flags, [...BASE_FLAGS, 'q', 'state', 'label', 'author', 'assignee', 'sort', 'order', 'page', 'per-page'], 'search issues')
        const q = (rest.join(' ') || (typeof flags.q === 'string' ? flags.q : '')).trim()
        if (!q) throw new Error('请提供搜索关键词：orca-gitee search issues <query> 或 orca-gitee search --q <query>')
        return emit(await client.call('search.issues', {
          q,
          repository: repo,
          state: flags.state,
          label: flags.label,
          author: flags.author,
          assignee: flags.assignee,
          sort: flags.sort,
          order: flags.order,
          page: intFlag(flags, 'page', 1),
          perPage: intFlag(flags, 'per-page', 20)
        }), 'issues')
      }
      throw new Error(`未知 search 子命令：${sub}（支持 issues、repos）。`)
    }
    if (cmd === 'api') {
      return await handleApiCommand({ sub, flags, client, stdin, emit })
    }
    if (cmd === 'worktree') {
      assertAllowedFlags(flags, [...BASE_FLAGS, 'agent'], 'worktree')
      const target = rest[0]
      if (sub === 'issue' && target) {
        return emit(await client.call('workspace.createFromIssue', {
          repository: repo,
          number: target,
          launchAgent: typeof flags.agent === 'string' && flags.agent.trim().length > 0,
          agent: typeof flags.agent === 'string' ? flags.agent : undefined
        }))
      }
      if (sub === 'pr' && target) {
        return emit(await client.call('workspace.reviewPull', {
          repository: repo,
          number: parsePrNumberArg(target),
          launchAgent: typeof flags.agent === 'string' && flags.agent.trim().length > 0,
          agent: typeof flags.agent === 'string' ? flags.agent : undefined
        }))
      }
      throw new Error('用法：orca-gitee worktree issue <number> [--agent <id>] 或 worktree pr <number> [--agent <id>]')
    }
    throw new Error(`未知命令：${cmd}。运行 orca-gitee --help 查看帮助。`)
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    const wantJson = flags.json === true || (Array.isArray(argv) && argv.includes('--json'))
    if (wantJson) writeErr(JSON.stringify({ ok: false, error: msg }))
    else writeErr(`错误：${msg}`)
    return 1
  }
}
