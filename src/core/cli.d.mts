export declare function runCli(
  argv: string[],
  io?: {
    stdout?: { write(chunk: string): unknown }
    stderr?: { write(chunk: string): unknown }
    stdin?: AsyncIterable<Buffer | string> & {
      on?: (event: string, listener: (...args: unknown[]) => void) => unknown
      once?: (event: string, listener: (...args: unknown[]) => void) => unknown
      resume?: () => unknown
      readableEnded?: boolean
    }
    client?: { call(action: string, input?: Record<string, unknown>): Promise<unknown> }
    stateDir?: string
    runGit?: (cwd: string, args: string[]) => Promise<string>
  }
): Promise<number>
