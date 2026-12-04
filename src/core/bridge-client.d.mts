import type { IssueDetailPayload, PullDetailPayload } from '../protocol'
import type { LocalGitContext, PrSummary } from './index.mjs'

export type BridgeMeta = {
  version: number
  instanceId: string
  pid: number
  socketPath: string
  token: string
  pluginRoot: string
  cliPath: string
  mcpLauncherPath: string
  startedAt: number
}
export type ClientGitContext = Omit<LocalGitContext, 'remotes'> & { cwd: string | null }
export declare function isWriteAction(action: string, input?: Record<string, unknown>): boolean
export declare function readClientGitContext(value: unknown): ClientGitContext | null
export declare function findCurrentBranchPull(repository: string, currentBranch: string, token: string | null): Promise<PrSummary | null>
export declare function resolvePullCreateInput(input: Record<string, unknown>, repository: string, git: Omit<LocalGitContext, 'remotes'> | null, token: string | null, signal?: AbortSignal): Promise<Record<string, unknown> & {
  repository: string; title: string; head: string; base: string
}>
export declare function loadIssueDetail(input: { repository: string; number: string }, token: string | null): Promise<IssueDetailPayload>
export declare function loadPullDetail(input: Record<string, unknown> & { repository: string; number: number | string }, token: string | null): Promise<PullDetailPayload>
export declare function getStateDir(overrideDir?: string): string
export declare function readBridgeMeta(stateDir?: string): BridgeMeta | null
export declare function callBridgeRpc(meta: BridgeMeta, action: string, input?: Record<string, unknown>, timeoutMs?: number, signal?: AbortSignal): Promise<unknown>
export declare function createConnectorClient(options?: { cwd?: string; stateDir?: string; direct?: boolean; token?: string | null }): {
  call(action: string, input?: Record<string, unknown>, callOpts?: { signal?: AbortSignal }): Promise<unknown>
  bridgeMeta(): BridgeMeta | null
}
