import type { OrcaWorkerApi } from 'orca/worker'
import { detectLocalGitContext } from './core/index.mjs'

export type WorkspaceGitInfo = {
  workspaceId: string | null
  projectId: string | null
  path: string | null
  branch: string | null
  repository: string | null
  currentBranch: string | null
  defaultBranch: string | null
  headSubject: string | null
  headBody: string | null
}

const EMPTY_INFO: WorkspaceGitInfo = {
  workspaceId: null,
  projectId: null,
  path: null,
  branch: null,
  repository: null,
  currentBranch: null,
  defaultBranch: null,
  headSubject: null,
  headBody: null
}

export async function workspaceGitContext(host: OrcaWorkerApi['host']): Promise<WorkspaceGitInfo> {
  const context = await host.call('workspace.readContext')
  if (!context?.workspaceId) return { ...EMPTY_INFO }
  const { workspaces } = await host.call('workspace.list')
  // Context and list share the same opaque id; never derive a path from it.
  const workspace = workspaces.find(({ id }) => id === context.workspaceId)
  if (!workspace || (workspace.hostId !== null && workspace.hostId !== 'local') ||
      /^(?:\\\\|\/\/)wsl(?:\.localhost|\$)[\\/]/i.test(workspace.path)) {
    return {
      ...EMPTY_INFO,
      workspaceId: context.workspaceId,
      projectId: workspace?.projectId ?? null,
      branch: context.branch || null
    }
  }
  const git = await detectLocalGitContext(workspace.path)
  return {
    workspaceId: workspace.id,
    projectId: workspace.projectId ?? null,
    path: workspace.path,
    branch: workspace.branch ?? (context.branch || null),
    repository: git.repository,
    currentBranch: git.currentBranch ?? workspace.branch ?? (context.branch || null),
    defaultBranch: git.defaultBranch,
    headSubject: git.headSubject,
    headBody: git.headBody
  }
}

export async function workspaceRepository(host: OrcaWorkerApi['host']): Promise<string | null> {
  return (await workspaceGitContext(host)).repository
}
