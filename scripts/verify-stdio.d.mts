import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';

export function environmentWithoutCredentials(extra?: Record<string, string>): Record<string, string | undefined>;

export function probeStdioServer(options?: {
  entry?: string;
  env?: Record<string, string>;
  command?: string;
  args?: string[];
}): Promise<{
  serverInfo: { name: string; version: string } | undefined;
  capabilities: Record<string, unknown> | undefined;
  tools: Tool[];
  withoutCredentials: CallToolResult;
  dryRun: CallToolResult;
  stderr: string;
}>;
