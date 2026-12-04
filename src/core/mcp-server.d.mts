export type JsonRpcResponse = {
  jsonrpc: '2.0'
  id: string | number | null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  result?: any
  error?: { code: number; message: string }
}

export declare function createMcpDispatcher(
  callAction: (action: string, input?: Record<string, unknown>) => Promise<unknown>
): (msg: Record<string, unknown>) => Promise<JsonRpcResponse | null>

export declare function startMcpStdioServer(options?: {
  stdin?: NodeJS.ReadableStream
  stdout?: NodeJS.WritableStream
  client?: { call(action: string, input?: Record<string, unknown>): Promise<unknown> }
  cwd?: string
  stateDir?: string
}): { waitIdle(): Promise<void> }
