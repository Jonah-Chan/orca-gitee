import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { parseRepository } from './http.mjs'

const run = promisify(execFile)

async function git(cwd, args) {
  const { stdout } = await run('git', args, {
    cwd,
    encoding: 'utf8',
    timeout: 5000,
    env: { ...process.env, LC_ALL: 'C' }
  })
  return stdout
}

export async function detectLocalGitContext(cwd) {
  let remoteOut
  try {
    remoteOut = await git(cwd, ['remote', '-v'])
  } catch (error) {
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

  const repository = remotes.find(r => r.name === 'origin')?.repository ?? remotes[0]?.repository ?? null

  let currentBranch = null
  try {
    const branch = (await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()
    if (branch && branch !== 'HEAD') currentBranch = branch
  } catch {}

  let defaultBranch = null
  try {
    const sym = (await git(cwd, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])).trim()
    if (sym.startsWith('origin/')) defaultBranch = sym.slice('origin/'.length)
  } catch {}

  let headSubject = null
  let headBody = null
  try {
    const raw = await git(cwd, ['log', '-1', '--pretty=%s%n---ORCA-GITEE-BODY---%n%b'])
    const [subj, body] = raw.split('\n---ORCA-GITEE-BODY---\n')
    headSubject = (subj || '').trim() || null
    headBody = (body || '').trim() || null
  } catch {}

  return { repository, currentBranch, defaultBranch, headSubject, headBody, remotes }
}
