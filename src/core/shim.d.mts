export declare function shellSingleQuote(value: string): string
export declare function escapeCmdValue(value: string): string
export declare function atomicWriteFile(filePath: string, content: string, mode?: number): void
export declare function writeCliShim(binDir: string, cliTarget: string): string
export declare function writeMcpLauncher(stateDir: string, mcpTarget: string): string
