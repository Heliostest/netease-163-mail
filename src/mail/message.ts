import { convert } from 'html-to-text';
import { simpleParser } from 'mailparser';
import { headerInfoFromParsed, type HeaderInfo } from './headers.js';

export interface AttachmentInfo {
  index: number;
  filename: string;
  content_type: string;
  size: number;
  disposition: string | null;
  content_id: string | null;
}

export interface ParsedMessage {
  headers: HeaderInfo;
  text: string;
  text_truncated: boolean;
  html: string | null;
  html_truncated: boolean;
  attachments: AttachmentInfo[];
  contents: Buffer[];
}

const TRUNCATION_NOTE = '\n\n[... truncated, {remaining} more characters ...]';

const HEADING_SELECTORS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((selector) => ({
  selector,
  format: 'heading' as const,
  options: { uppercase: false },
}));

export function htmlToPlainText(html: string): string {
  try {
    return convert(html, {
      wordwrap: false,
      selectors: [
        ...HEADING_SELECTORS,
        { selector: 'a', options: { hideLinkHrefIfSameAsText: true } },
      ],
    });
  } catch {
    return html
      .replace(/<[^>]*>/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .trim();
  }
}

export function truncateText(value: string, maxChars: number): { value: string; truncated: boolean } {
  if (value.length <= maxChars) {
    return { value, truncated: false };
  }
  const remaining = value.length - maxChars;
  return { value: value.slice(0, maxChars) + TRUNCATION_NOTE.replace('{remaining}', String(remaining)), truncated: true };
}

export async function parseMessage(source: Buffer, options: { maxBodyChars?: number } = {}): Promise<ParsedMessage> {
  const maxBodyChars = options.maxBodyChars ?? Number.POSITIVE_INFINITY;
  const mail = await simpleParser(source, {
    skipHtmlToText: true,
    skipTextToHtml: true,
    skipImageLinks: true,
  });

  const html = typeof mail.html === 'string' && mail.html.length > 0 ? mail.html : null;
  const plain = mail.text && mail.text.trim().length > 0 ? mail.text : html ? htmlToPlainText(html) : '';
  const text = truncateText(plain, maxBodyChars);
  const htmlOutput = html === null ? { value: null, truncated: false } : truncateText(html, maxBodyChars);

  const attachments: AttachmentInfo[] = mail.attachments.map((attachment, index) => ({
    index,
    filename: attachment.filename && attachment.filename.trim().length > 0 ? attachment.filename : `attachment-${index}`,
    content_type: attachment.contentType || 'application/octet-stream',
    size: Buffer.isBuffer(attachment.content) ? attachment.content.length : (attachment.size ?? 0),
    disposition: attachment.contentDisposition ?? null,
    content_id: attachment.contentId ?? null,
  }));

  return {
    headers: headerInfoFromParsed(mail),
    text: text.value,
    text_truncated: text.truncated,
    html: htmlOutput.value,
    html_truncated: htmlOutput.truncated,
    attachments,
    contents: mail.attachments.map((attachment) => attachment.content),
  };
}
