import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { parseSummary } from '../mail/summary.js';
import { parseSearchDate } from '../mail/search.js';
import { jsonResult, withInbox, type ToolDeps } from './common.js';
import { guard } from './guard.js';

export const LIST_INBOX_TOOL_NAME = 'list_inbox_messages';

export const listInboxInputSchema = {
  limit: z.number().int().min(1).max(100).default(20).describe('Maximum number of messages to return (1-100, default 20).'),
  offset: z
    .number()
    .int()
    .min(0)
    .max(1_000_000)
    .default(0)
    .describe('Number of messages to skip, counted from the newest message (0 = start at the newest).'),
  since: z
    .string()
    .optional()
    .describe('Only list messages received on or after this date (YYYY-MM-DD or ISO 8601 date-time), in China Standard Time (UTC+8).'),
};

export type ListInboxArgs = z.infer<z.ZodObject<typeof listInboxInputSchema>>;

export async function listInboxMessages(args: ListInboxArgs, deps: ToolDeps) {
  const since = args.since === undefined ? undefined : parseSearchDate(args.since, 'since');

  return withInbox(deps, async (reader) => {
    const page = await reader.list({ limit: args.limit, offset: args.offset, since: since?.date });
    const messages = await Promise.all(page.messages.map(parseSummary));
    return jsonResult({
      mailbox: 'INBOX',
      total: page.total,
      offset: args.offset,
      count: messages.length,
      since: since?.imapDate ?? null,
      messages,
    });
  });
}

export function registerListInboxTool(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    LIST_INBOX_TOOL_NAME,
    {
      title: 'List inbox messages',
      description:
        'List recent messages in the 163 mailbox INBOX, newest first. Each message summary contains uid, from, to, cc, ' +
        'subject, date, flags, seen, has_attachments and size. Use limit/offset to page and `since` to restrict by received ' +
        'date. Listing never marks messages as read. Pass a uid to read_message to read the full message.',
      inputSchema: listInboxInputSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    guard(deps, LIST_INBOX_TOOL_NAME, (args: ListInboxArgs) => listInboxMessages(args, deps)),
  );
}
