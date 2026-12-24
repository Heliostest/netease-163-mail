import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { MailMcpError } from '../errors.js';
import { buildSearchCriteria, toImapSearchString } from '../mail/search.js';
import { parseSummary } from '../mail/summary.js';
import { jsonResult, withInbox, type ToolDeps } from './common.js';
import { guard } from './guard.js';

export const SEARCH_INBOX_TOOL_NAME = 'search_inbox';

export const searchInboxInputSchema = {
  from: z.string().min(1).optional().describe('Match the sender: an address or display name, e.g. "alice@example.com".'),
  subject: z.string().min(1).optional().describe('Match text in the subject.'),
  keyword: z.string().min(1).optional().describe('Match free text anywhere in the message (headers and body).'),
  since: z
    .string()
    .optional()
    .describe('Only messages received on or after this date (YYYY-MM-DD or ISO 8601 date-time), in China Standard Time (UTC+8). Inclusive.'),
  before: z
    .string()
    .optional()
    .describe('Only messages received before this date (YYYY-MM-DD or ISO 8601 date-time), in China Standard Time (UTC+8). Exclusive.'),
  limit: z.number().int().min(1).max(100).default(20).describe('Maximum number of matching messages to return (1-100, default 20).'),
  offset: z
    .number()
    .int()
    .min(0)
    .max(1_000_000)
    .default(0)
    .describe('Number of matching messages to skip, counted from the newest match (0 = start at the newest).'),
};

export type SearchInboxArgs = z.infer<z.ZodObject<typeof searchInboxInputSchema>>;

export async function searchInbox(args: SearchInboxArgs, deps: ToolDeps) {
  const criteria = buildSearchCriteria({
    from: args.from,
    subject: args.subject,
    keyword: args.keyword,
    since: args.since,
    before: args.before,
  });
  if (criteria.length === 0) {
    throw new MailMcpError('VALIDATION', 'Provide at least one search criterion: from, subject, keyword, since or before.');
  }

  return withInbox(deps, async (reader) => {
    const page = await reader.search(criteria, { limit: args.limit, offset: args.offset });
    const messages = await Promise.all(page.messages.map(parseSummary));
    return jsonResult({
      mailbox: 'INBOX',
      query: {
        from: args.from ?? null,
        subject: args.subject ?? null,
        keyword: args.keyword ?? null,
        since: args.since ?? null,
        before: args.before ?? null,
        imap_search: toImapSearchString(criteria),
      },
      matched: page.total,
      offset: args.offset,
      count: messages.length,
      messages,
    });
  });
}

export function registerSearchInboxTool(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    SEARCH_INBOX_TOOL_NAME,
    {
      title: 'Search inbox',
      description:
        'Search the 163 mailbox INBOX by sender, subject, free-text keyword and/or received date range. All supplied criteria ' +
        'must match (AND). Returns the same summary fields as list_inbox_messages, newest first, plus the number of matches. ' +
        'Dates are calendar days in China Standard Time (UTC+8); `since` is inclusive and `before` is exclusive. Searching ' +
        'never marks messages as read.',
      inputSchema: searchInboxInputSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    guard(deps, SEARCH_INBOX_TOOL_NAME, (args: SearchInboxArgs) => searchInbox(args, deps)),
  );
}
