export type McpToolAnnotations = {
  readOnlyHint: boolean
  destructiveHint: boolean
  idempotentHint: boolean
  openWorldHint: boolean
}

export type McpToolDef = {
  name: string
  action: string
  description: string
  inputSchema: Record<string, unknown>
  annotations: McpToolAnnotations
  mapInput?: (args: Record<string, unknown>) => Record<string, unknown>
  mapOutput?: (data: unknown, args: Record<string, unknown>) => unknown
  resolveAction?: (args: Record<string, unknown>) => { action: string; input: Record<string, unknown> }
}

export type McpPromptDef = {
  name: string
  description: string
  arguments: { name: string; description: string; required: boolean }[]
}

export declare const MCP_TOOLS: readonly McpToolDef[]
export declare const MCP_PROMPTS: readonly McpPromptDef[]
