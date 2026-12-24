import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { MailConfig } from '../config.js';
import type { InboxReader } from '../mail/types.js';
import type { MailSender } from '../smtp/sender.js';

export interface ToolDeps {
  getConfig(): MailConfig;
  connectReader(config: MailConfig): Promise<InboxReader>;
  createSender(config: MailConfig): MailSender;
  secrets(): string[];
  log(message: string): void;
}

export function jsonResult(data: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

export function errorResult(message: string): CallToolResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}

export async function withInbox<T>(deps: ToolDeps, operation: (reader: InboxReader) => Promise<T>): Promise<T> {
  const config = deps.getConfig();
  const reader = await deps.connectReader(config);
  try {
    return await operation(reader);
  } finally {
    await reader.close();
  }
}

export function isSeen(flags: readonly string[]): boolean {
  return flags.some((flag) => flag.toLowerCase() === '\\seen');
}
