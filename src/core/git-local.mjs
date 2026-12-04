import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createCancelledError, parseRepository } from './http.mjs'

const run = promisify(execFile)

async function git(cwd, args, signal) {
  if (signal?.aborted) throw createCancelledError()
  const { stdout } = await run('git', args, {
    cwd,
    encoding: 'utf8',
    timeout: 5000,
    signal,
    env: { ...process.env, LC_ALL: 'C' }
  })
  return stdout
}

export async function detectLocalGitContext(cwd, opts) {
  const signal = opts?.signal
  if (signal?.aborted) throw createCancelledError()
  let remoteOut
  try {
    remoteOut = await git(cwd, ['remote', '-v'], signal)
  } catch (error) {
    if (signal?.aborted) throw createCancelledError()
    if (error && error.code === 128) {
      return { repository: null, currentBranch: null, defaultBranch: null, headSubject: null, headBody: null, remotes: [] }
    }
    throw new Error('无法读取当前工作区的 Git 远程地址，请检查 Git 和本地目录。')
  }

  const remotes = remoteOut.split(/\r?\n/).flatMap(line => {
    const match = /^(\S+)\s+(.+)\s+\(fetch\)$/.exec(line)
    if (!match) return []
    const repository = parseRepository(match[2], false)
    return repository ? [{ name: match[1], repository }] : []
  })

  const primaryRemote = remotes.find(r => r.name === 'origin') ?? remotes[0] ?? null
  const repository = primaryRemote?.repository ?? null

  let currentBranch = null
  try {
    const branch = (await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'], signal)).trim()
    if (branch && branch !== 'HEAD') currentBranch = branch
  } catch { if (signal?.aborted) throw createCancelledError() }

  let defaultBranch = null
  if (primaryRemote && !primaryRemote.name.startsWith('-')) {
    try {
      const sym = (await git(cwd, ['symbolic-ref', '--quiet', '--short', `refs/remotes/${primaryRemote.name}/HEAD`], signal)).trim()
      const prefix = `${primaryRemote.name}/`
      if (sym.startsWith(prefix)) defaultBranch = sym.slice(prefix.length)
    } catch { if (signal?.aborted) throw createCancelledError() }
  }

  let headSubject = null
  let headBody = null
  try {
    const raw = await git(cwd, ['log', '-1', '--pretty=%s%n---ORCA-GITEE-BODY---%n%b'], signal)
    const [subj, body] = raw.split('\n---ORCA-GITEE-BODY---\n')
    headSubject = (subj || '').trim() || null
    headBody = (body || '').trim() || null
  } catch { if (signal?.aborted) throw createCancelledError() }

  return { repository, currentBranch, defaultBranch, headSubject, headBody, remotes }
}
