import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolDeps } from './tools/common.js';
import { registerDownloadAttachmentTool } from './tools/download-attachment.js';
import { registerListInboxTool } from './tools/list-inbox.js';
import { registerReadMessageTool } from './tools/read-message.js';
import { registerReplyEmailTool } from './tools/reply-email.js';
import { registerSearchInboxTool } from './tools/search-inbox.js';
import { registerSendEmailTool } from './tools/send-email.js';
import { SERVER_NAME, SERVER_VERSION } from './version.js';

export const TOOL_NAMES = [
  'list_inbox_messages',
  'search_inbox',
  'read_message',
  'download_attachment',
  'send_email',
  'reply_email',
] as const;

export function createServer(deps: ToolDeps): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
  registerListInboxTool(server, deps);
  registerSearchInboxTool(server, deps);
  registerReadMessageTool(server, deps);
  registerDownloadAttachmentTool(server, deps);
  registerSendEmailTool(server, deps);
  registerReplyEmailTool(server, deps);
  return server;
}
