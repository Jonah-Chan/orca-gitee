export type BridgeMeta = {
  version: number
  pid: number
  socketPath: string
  token: string
  pluginRoot: string
  cliPath: string
  mcpLauncherPath: string
  startedAt: number
}
export declare function getStateDir(overrideDir?: string): string
export declare function readBridgeMeta(stateDir?: string): BridgeMeta | null
export declare function callBridgeRpc(meta: BridgeMeta, action: string, input?: Record<string, unknown>, timeoutMs?: number): Promise<unknown>
export declare function createConnectorClient(options?: { cwd?: string; stateDir?: string; direct?: boolean; token?: string | null }): {
  call(action: string, input?: Record<string, unknown>): Promise<unknown>
  bridgeMeta(): BridgeMeta | null
}
