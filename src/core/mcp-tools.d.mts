export type McpToolDef = {
  name: string
  action: string
  description: string
  inputSchema: Record<string, unknown>
}
export type McpPromptDef = {
  name: string
  description: string
  arguments: { name: string; description: string; required: boolean }[]
}
export declare const MCP_TOOLS: readonly McpToolDef[]
export declare const MCP_PROMPTS: readonly McpPromptDef[]
