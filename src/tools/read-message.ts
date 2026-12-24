import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { MailMcpError } from '../errors.js';
import { formatAddress } from '../mail/headers.js';
import { parseMessage } from '../mail/message.js';
import { isSeen, jsonResult, withInbox, type ToolDeps } from './common.js';
import { guard } from './guard.js';

export const READ_MESSAGE_TOOL_NAME = 'read_message';

export const readMessageInputSchema = {
  uid: z.number().int().positive().describe('UID of the INBOX message, as returned by list_inbox_messages or search_inbox.'),
  include_html: z.boolean().default(false).describe('Also return the raw HTML body when the message has one.'),
  max_body_chars: z
    .number()
    .int()
    .min(100)
    .max(500_000)
    .default(50_000)
    .describe('Truncate the text and HTML bodies to this many characters (default 50000).'),
};

export type ReadMessageArgs = z.infer<z.ZodObject<typeof readMessageInputSchema>>;

export async function readMessage(args: ReadMessageArgs, deps: ToolDeps) {
  const raw = await withInbox(deps, (reader) => reader.fetchMessage(args.uid));
  if (!raw || !raw.source) {
    throw new MailMcpError('MESSAGE_NOT_FOUND', `No message with uid ${args.uid} was found in INBOX.`);
  }

  const parsed = await parseMessage(raw.source, { maxBodyChars: args.max_body_chars });
  const headers = parsed.headers;

  return jsonResult({
    uid: raw.uid,
    mailbox: 'INBOX',
    headers: {
      from: headers.from ? formatAddress(headers.from) : null,
      from_address: headers.from?.address || null,
      to: headers.to.map(formatAddress),
      cc: headers.cc.map(formatAddress),
      reply_to: headers.reply_to.map(formatAddress),
      subject: headers.subject,
      date: headers.date,
      message_id: headers.message_id,
      in_reply_to: headers.in_reply_to,
      references: headers.references,
    },
    flags: raw.flags,
    seen: isSeen(raw.flags),
    size: raw.size ?? null,
    text: parsed.text,
    text_truncated: parsed.text_truncated,
    html_available: parsed.html !== null,
    html: args.include_html ? parsed.html : null,
    html_truncated: args.include_html ? parsed.html_truncated : false,
    attachments: parsed.attachments,
    note: 'The mailbox was opened read-only and the message was fetched with BODY.PEEK, so it is not marked as read.',
  });
}

export function registerReadMessageTool(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    READ_MESSAGE_TOOL_NAME,
    {
      title: 'Read message',
      description:
        'Read one INBOX message by uid: headers, plain-text body (converted from HTML when the message has no text part), ' +
        'the raw HTML body when include_html is true, and the list of attachments (index, filename, content type, size). ' +
        'The mailbox is opened read-only and the message is fetched with BODY.PEEK, so reading does NOT mark it as read. ' +
        'Use download_attachment with the uid and an attachment index or filename to save an attachment.',
      inputSchema: readMessageInputSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    guard(deps, READ_MESSAGE_TOOL_NAME, (args: ReadMessageArgs) => readMessage(args, deps)),
  );
}
