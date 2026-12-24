import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { deliverDraft, recipientsShape, sendFlagShape, type SendFlags } from './deliver.js';
import type { ToolDeps } from './common.js';
import { guard } from './guard.js';

export const SEND_EMAIL_TOOL_NAME = 'send_email';

export const sendEmailInputSchema = {
  to: recipientsShape.describe('Recipients of the email (To). One or more addresses, comma-separated string or array.'),
  cc: recipientsShape.optional().describe('Optional carbon-copy recipients.'),
  bcc: recipientsShape.optional().describe('Optional blind carbon-copy recipients; they are not listed in the message headers.'),
  subject: z.string().min(1).max(500).describe('Subject line.'),
  text: z.string().describe('Plain-text body.'),
  html: z.string().optional().describe('Optional HTML body, sent together with the plain text as multipart/alternative.'),
  attachments: z
    .array(z.string().min(1))
    .max(20)
    .optional()
    .describe('Paths of local files to attach (at most 20 files, 25 MB each and 50 MB in total). Credential and key files are refused.'),
  ...sendFlagShape,
};

export type SendEmailArgs = z.infer<z.ZodObject<typeof sendEmailInputSchema>>;

export async function sendEmail(args: SendEmailArgs, deps: ToolDeps) {
  const flags: SendFlags = {
    dry_run: args.dry_run,
    confirm: args.confirm,
    include_raw_mime: args.include_raw_mime,
  };

  return deliverDraft(
    {
      to: args.to,
      cc: args.cc,
      bcc: args.bcc,
      subject: args.subject,
      text: args.text,
      html: args.html,
      attachments: args.attachments,
    },
    flags,
    deps,
  );
}

export function registerSendEmailTool(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    SEND_EMAIL_TOOL_NAME,
    {
      title: 'Send email',
      description:
        'Send a new email through the configured SMTP server. The From address is always the configured account. ' +
        'IMPORTANT: before calling with confirm=true you MUST first call with dry_run=true, show the full draft (every recipient ' +
        'including cc and bcc, the subject, the body and all attachments) to the user, and obtain the user\'s explicit confirmation ' +
        'to send. Never call with confirm=true without that confirmation, and never send automatically. With dry_run=true the ' +
        'composed message is returned and nothing is sent. Sending cannot be undone.',
      inputSchema: sendEmailInputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    guard(deps, SEND_EMAIL_TOOL_NAME, (args: SendEmailArgs) => sendEmail(args, deps)),
  );
}
