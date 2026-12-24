import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { MailMcpError } from '../errors.js';
import { formatAddress, parseHeaderBlock } from '../mail/headers.js';
import { planReply } from '../mail/reply.js';
import { withInbox, type ToolDeps } from './common.js';
import { assertSendAllowed, deliverDraft, recipientsShape, sendFlagShape, type SendFlags } from './deliver.js';
import { guard } from './guard.js';

export const REPLY_EMAIL_TOOL_NAME = 'reply_email';

export const replyEmailInputSchema = {
  uid: z.number().int().positive().describe('UID of the INBOX message to reply to.'),
  text: z.string().describe('Plain-text body of the reply.'),
  html: z.string().optional().describe('Optional HTML body, sent together with the plain text as multipart/alternative.'),
  to: recipientsShape.optional().describe('Override the recipient. Defaults to the sender of the original message.'),
  cc: recipientsShape.optional().describe('Optional carbon-copy recipients, added to the original recipients when reply_all is true.'),
  bcc: recipientsShape.optional().describe('Optional blind carbon-copy recipients; they are not listed in the message headers.'),
  reply_all: z
    .boolean()
    .default(false)
    .describe('Also reply to the original To and Cc recipients, excluding the account itself and duplicates.'),
  attachments: z
    .array(z.string().min(1))
    .max(20)
    .optional()
    .describe('Paths of local files to attach (at most 20 files, 25 MB each and 50 MB in total). Credential and key files are refused.'),
  ...sendFlagShape,
};

export type ReplyEmailArgs = z.infer<z.ZodObject<typeof replyEmailInputSchema>>;

export async function replyEmail(args: ReplyEmailArgs, deps: ToolDeps) {
  const flags: SendFlags = {
    dry_run: args.dry_run,
    confirm: args.confirm,
    include_raw_mime: args.include_raw_mime,
  };
  assertSendAllowed(flags);

  const config = deps.getConfig();
  const raw = await withInbox(deps, (reader) => reader.fetchHeaders(args.uid));
  if (!raw || !raw.headers) {
    throw new MailMcpError('MESSAGE_NOT_FOUND', `No message with uid ${args.uid} was found in INBOX.`);
  }

  const original = await parseHeaderBlock(raw.headers);
  const plan = planReply({
    original,
    selfAddress: config.email,
    to: args.to,
    cc: args.cc,
    bcc: args.bcc,
    replyAll: args.reply_all,
  });

  return deliverDraft(
    {
      to: plan.to.map(formatAddress),
      cc: plan.cc.map(formatAddress),
      bcc: plan.bcc.map(formatAddress),
      subject: plan.subject,
      text: args.text,
      html: args.html,
      attachments: args.attachments,
      inReplyTo: plan.inReplyTo ?? undefined,
      references: plan.references,
    },
    flags,
    deps,
    {
      original: {
        uid: raw.uid,
        subject: original.subject,
        from: original.from ? formatAddress(original.from) : null,
        message_id: original.message_id,
      },
      warnings: plan.warnings,
    },
  );
}

export function registerReplyEmailTool(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    REPLY_EMAIL_TOOL_NAME,
    {
      title: 'Reply to message',
      description:
        'Reply to an INBOX message by uid. Sets In-Reply-To and References from the original Message-ID and prefixes the subject ' +
        'with "Re:". With reply_all the original To and Cc recipients are included as well. ' +
        'IMPORTANT: before calling with confirm=true you MUST first call with dry_run=true, show the full draft (every recipient ' +
        'including cc and bcc, the subject, the body and all attachments) to the user, and obtain the user\'s explicit confirmation ' +
        'to send. Never call with confirm=true without that confirmation, and never send automatically. With dry_run=true the ' +
        'composed message is returned and nothing is sent. Sending cannot be undone.',
      inputSchema: replyEmailInputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    guard(deps, REPLY_EMAIL_TOOL_NAME, (args: ReplyEmailArgs) => replyEmail(args, deps)),
  );
}
