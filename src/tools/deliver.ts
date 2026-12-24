import { z } from 'zod';
import { ENV_VARS } from '../config.js';
import { MailMcpError } from '../errors.js';
import { composeMail, extractMimeHeaders, renderMime, type ComposeInput } from '../mail/compose.js';
import { jsonResult, type ToolDeps } from './common.js';

export interface SendFlags {
  dry_run: boolean;
  confirm: boolean;
  include_raw_mime: boolean;
}

export const sendFlagShape = {
  dry_run: z
    .boolean()
    .default(false)
    .describe(
      'When true, compose the message and return the full draft without connecting to SMTP; nothing is sent. ' +
        'Use this first, show the draft to the user and get explicit confirmation.',
    ),
  confirm: z
    .boolean()
    .default(false)
    .describe(
      'Must be true to actually send. Set it only after the user has explicitly confirmed the full draft ' +
        '(all recipients, subject, body and attachments).',
    ),
  include_raw_mime: z.boolean().default(false).describe('With dry_run, also return the complete raw MIME message.'),
};

export const recipientsShape = z
  .union([z.string().min(1), z.array(z.string().min(1)).min(1).max(50)])
  .describe('One or more addresses, either a comma-separated string or an array; "Name <user@example.com>" is allowed.');

export function assertSendAllowed(flags: SendFlags): void {
  if (!flags.dry_run && flags.confirm !== true) {
    throw new MailMcpError(
      'CONFIRMATION_REQUIRED',
      'Refusing to send: confirm=true is required. Call this tool with dry_run=true to compose the draft, show the full draft ' +
        '(all recipients, subject, body and attachments) to the user, and only after the user has explicitly approved it call again ' +
        'with confirm=true.',
    );
  }
}

export type DraftInput = Omit<ComposeInput, 'from' | 'fromName'>;

export async function deliverDraft(
  draft: DraftInput,
  flags: SendFlags,
  deps: ToolDeps,
  extra: Record<string, unknown> = {},
) {
  assertSendAllowed(flags);

  const config = deps.getConfig();
  if (!config.fromAddress) {
    throw new MailMcpError(
      'CONFIG',
      `${ENV_VARS.email} must be a full email address to send mail; it is currently a plain login username.`,
    );
  }
  const composed = await composeMail({
    ...draft,
    from: config.fromAddress,
    ...(config.fromName ? { fromName: config.fromName } : {}),
  });

  if (flags.dry_run) {
    const raw = await renderMime(composed.mail);
    const result: Record<string, unknown> = {
      dry_run: true,
      sent: false,
      message_id: composed.messageId,
      draft: composed.draft,
      mime_headers: extractMimeHeaders(raw),
      raw_mime_size: raw.length,
      ...extra,
      note:
        'Nothing was sent. Show the full draft to the user, get explicit confirmation, then call this tool again with confirm=true ' +
        'and the same content.',
    };
    if (flags.include_raw_mime) {
      result.raw_mime = raw.toString('utf8');
    }
    return jsonResult(result);
  }

  const sender = deps.createSender(config);
  const sent = await sender.send(composed.mail);

  return jsonResult({
    dry_run: false,
    sent: true,
    message_id: sent.messageId || composed.messageId,
    accepted: sent.accepted,
    rejected: sent.rejected,
    response: sent.response,
    draft: composed.draft,
    ...extra,
  });
}
