import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { OrcaWorkerApi } from 'orca/worker'
import { parseRepository } from './gitee'

const run = promisify(execFile)

export async function workspaceRepository(host: OrcaWorkerApi['host']): Promise<string | null> {
  const context = await host.call('workspace.readContext')
  if (!context?.workspaceId) return null
  const { workspaces } = await host.call('workspace.list')
  // Context and list share the same opaque id; never derive a path from it.
  const workspace = workspaces.find(({ id }) => id === context.workspaceId)
  if (!workspace || (workspace.hostId !== null && workspace.hostId !== 'local') ||
      /^(?:\\\\|\/\/)wsl(?:\.localhost|\$)[\\/]/i.test(workspace.path)) return null

  let stdout: string
  try {
    stdout = (await run('git', ['remote', '-v'], {
      cwd: workspace.path, encoding: 'utf8', timeout: 5000, env: { ...process.env, LC_ALL: 'C' }
    })).stdout
  } catch (error) {
    // A folder without a Git repository has no repository to suggest.
    if ((error as { code?: number }).code === 128) return null
    throw new Error('无法读取当前工作区的 Git 远程地址，请检查 Git 和本地目录。')
  }
  const remotes = stdout.split(/\r?\n/).flatMap((line) => {
    const match = /^(\S+)\s+(.+)\s+\(fetch\)$/.exec(line)
    return match ? [{ name: match[1], repository: parseRepository(match[2], false) }] : []
  })
  return remotes.find(({ name, repository }) => name === 'origin' && repository)?.repository ??
    remotes.find(({ repository }) => repository)?.repository ?? null
}
