import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { MailMcpError } from '../errors.js';
import { parseMessage } from '../mail/message.js';
import { saveFileInDir } from '../mail/storage.js';
import { jsonResult, withInbox, type ToolDeps } from './common.js';
import { guard } from './guard.js';

export const DOWNLOAD_ATTACHMENT_TOOL_NAME = 'download_attachment';

export const downloadAttachmentInputSchema = {
  uid: z.number().int().positive().describe('UID of the INBOX message that carries the attachment.'),
  attachment_index: z
    .number()
    .int()
    .min(0)
    .max(1_000_000)
    .optional()
    .describe('Zero-based attachment index as listed by read_message. Takes precedence over filename.'),
  filename: z
    .string()
    .min(1)
    .optional()
    .describe('Attachment filename to download (exact match first, then case-insensitive). Required when attachment_index is omitted.'),
  overwrite: z
    .boolean()
    .default(false)
    .describe('Overwrite an existing file of the same name instead of saving under a name with a numeric suffix.'),
};

export type DownloadAttachmentArgs = z.infer<z.ZodObject<typeof downloadAttachmentInputSchema>>;

export async function downloadAttachment(args: DownloadAttachmentArgs, deps: ToolDeps) {
  if (args.attachment_index === undefined && args.filename === undefined) {
    throw new MailMcpError('VALIDATION', 'Provide attachment_index or filename.');
  }
  const config = deps.getConfig();
  const raw = await withInbox(deps, (reader) => reader.fetchMessage(args.uid));
  if (!raw || !raw.source) {
    throw new MailMcpError('MESSAGE_NOT_FOUND', `No message with uid ${args.uid} was found in INBOX.`);
  }

  const parsed = await parseMessage(raw.source);
  const available = parsed.attachments.map((attachment) => attachment.filename);
  let selected = undefined as (typeof parsed.attachments)[number] | undefined;

  if (args.attachment_index !== undefined) {
    selected = parsed.attachments[args.attachment_index];
    if (!selected) {
      throw new MailMcpError(
        'ATTACHMENT_NOT_FOUND',
        `Message uid ${args.uid} has no attachment with index ${args.attachment_index}; it has ${parsed.attachments.length} attachment(s).`,
      );
    }
  } else {
    const wanted = (args.filename ?? '').trim();
    selected =
      parsed.attachments.find((attachment) => attachment.filename === wanted) ??
      parsed.attachments.find((attachment) => attachment.filename.toLowerCase() === wanted.toLowerCase());
    if (!selected) {
      throw new MailMcpError(
        'ATTACHMENT_NOT_FOUND',
        `Message uid ${args.uid} has no attachment named "${wanted}". Available: ${available.length > 0 ? available.join(', ') : '(none)'}.`,
      );
    }
  }

  const content = parsed.contents[selected.index];
  if (!content) {
    throw new MailMcpError('ATTACHMENT_NOT_FOUND', `The content of attachment ${selected.index} could not be decoded.`);
  }

  const saved = await saveFileInDir(config.attachmentDir, selected.filename, content, { overwrite: args.overwrite });

  return jsonResult({
    uid: raw.uid,
    attachment_index: selected.index,
    filename: saved.filename,
    original_filename: selected.filename,
    content_type: selected.content_type,
    size: content.length,
    saved_path: saved.path,
    overwritten: saved.overwritten,
  });
}

export function registerDownloadAttachmentTool(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    DOWNLOAD_ATTACHMENT_TOOL_NAME,
    {
      title: 'Download attachment',
      description:
        'Download one attachment of an INBOX message to a local file. Identify the attachment by attachment_index (as listed by ' +
        'read_message) or by filename. The file is written under the attachment directory (NETEASE_163_ATTACHMENT_DIR, default ' +
        '<project>/downloads) with a sanitized filename that cannot escape that directory; an existing file is kept and a numeric ' +
        'suffix is added unless overwrite is true. Returns the saved path and size. Downloading does not mark the message as read.',
      inputSchema: downloadAttachmentInputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    guard(deps, DOWNLOAD_ATTACHMENT_TOOL_NAME, (args: DownloadAttachmentArgs) => downloadAttachment(args, deps)),
  );
}
