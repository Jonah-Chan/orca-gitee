export declare function runCli(
  argv: string[],
  io?: {
    stdout?: { write(chunk: string): unknown }
    stderr?: { write(chunk: string): unknown }
    stdin?: AsyncIterable<Buffer | string>
    client?: { call(action: string, input?: Record<string, unknown>): Promise<unknown> }
    stateDir?: string
  }
): Promise<number>
