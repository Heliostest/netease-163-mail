import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { SendMailOptions } from 'nodemailer';
import addressparser from 'nodemailer/lib/addressparser';
import MailComposer from 'nodemailer/lib/mail-composer';
import { detectMimeType } from 'nodemailer/lib/mime-funcs';
import { MailMcpError } from '../errors.js';
import { formatAddress } from './headers.js';
import { sanitizeFilename } from './filenames.js';

export const MAX_ATTACHMENT_COUNT = 20;
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const MAX_TOTAL_ATTACHMENT_BYTES = 50 * 1024 * 1024;

export interface ParsedAddress {
  name: string;
  address: string;
}

export interface ComposeInput {
  from: string;
  fromName?: string;
  to: string | string[];
  cc?: string | string[];
  bcc?: string | string[];
  subject: string;
  text: string;
  html?: string;
  attachments?: string[];
  inReplyTo?: string;
  references?: string[];
}

export interface DraftAttachment {
  filename: string;
  path: string;
  size: number;
  content_type: string;
}

export interface DraftSummary {
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  html: string | null;
  attachments: DraftAttachment[];
  in_reply_to: string | null;
  references: string[];
}

export interface ComposedMail {
  mail: SendMailOptions;
  draft: DraftSummary;
  messageId: string;
}

const ADDRESS_PATTERN = /^[^\s@<>,"'()[\]:;\\]+@[^\s@<>,"'()[\]:;\\]+\.[^\s@<>,"'()[\]:;\\]+$/;

const SECRET_FILE_NAMES = new Set([
  '.env',
  '.netrc',
  '.npmrc',
  '.pypirc',
  '.git-credentials',
  'id_rsa',
  'id_dsa',
  'id_ecdsa',
  'id_ed25519',
  'authorized_keys',
  'credentials',
  'credentials.json',
  'secrets.json',
]);

const SECRET_EXTENSIONS = new Set(['.pem', '.p12', '.pfx', '.kdbx']);

const SECRET_DIRECTORIES = new Set(['.ssh', '.gnupg', '.aws', '.kube']);

function dedupeAddresses(addresses: ParsedAddress[]): ParsedAddress[] {
  const seen = new Set<string>();
  const result: ParsedAddress[] = [];
  for (const address of addresses) {
    const key = address.address.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(address);
    }
  }
  return result;
}

export function parseAddressList(input: string | string[] | undefined, label: string): ParsedAddress[] {
  if (input === undefined) {
    return [];
  }
  const items = Array.isArray(input) ? input : [input];
  const result: ParsedAddress[] = [];

  for (const item of items) {
    if (typeof item !== 'string' || item.trim().length === 0) {
      throw new MailMcpError('VALIDATION', `${label} contains an empty recipient.`);
    }
    if (/[\r\n]/.test(item)) {
      throw new MailMcpError('VALIDATION', `${label} must not contain line breaks.`);
    }
    let parsed: ParsedAddress[];
    try {
      parsed = addressparser(item, { flatten: true });
    } catch {
      parsed = [];
    }
    if (parsed.length === 0) {
      throw new MailMcpError('VALIDATION', `${label} contains an invalid email address: "${item}".`);
    }
    for (const entry of parsed) {
      const address = (entry.address ?? '').trim();
      const name = (entry.name ?? '').trim();
      if (!ADDRESS_PATTERN.test(address)) {
        throw new MailMcpError('VALIDATION', `${label} contains an invalid email address: "${address || item}".`);
      }
      result.push({ name, address });
    }
  }

  return dedupeAddresses(result);
}

export function looksLikeSecretFile(filePath: string): boolean {
  const base = path.basename(filePath).toLowerCase();
  if (SECRET_FILE_NAMES.has(base) || base.startsWith('.env.')) {
    return true;
  }
  if (SECRET_EXTENSIONS.has(path.extname(base))) {
    return true;
  }
  const segments = filePath.split(/[\\/]/).map((segment) => segment.toLowerCase());
  if (segments.some((segment) => SECRET_DIRECTORIES.has(segment))) {
    return true;
  }
  return segments.join('/').includes('.config/gcloud');
}

function guessContentType(filename: string): string {
  const extension = path.extname(filename).replace(/^\./, '');
  if (!extension) {
    return 'application/octet-stream';
  }
  const detected = detectMimeType(extension);
  return typeof detected === 'string' && detected.length > 0 ? detected : 'application/octet-stream';
}

export async function prepareAttachments(paths: string[] | undefined): Promise<DraftAttachment[]> {
  if (!paths || paths.length === 0) {
    return [];
  }
  if (paths.length > MAX_ATTACHMENT_COUNT) {
    throw new MailMcpError('VALIDATION', `At most ${MAX_ATTACHMENT_COUNT} attachments are allowed per email.`);
  }

  const prepared: DraftAttachment[] = [];
  let total = 0;

  for (const rawPath of paths) {
    if (typeof rawPath !== 'string' || rawPath.trim().length === 0) {
      throw new MailMcpError('VALIDATION', 'attachments contains an empty file path.');
    }
    const resolved = path.resolve(rawPath.trim());
    if (looksLikeSecretFile(resolved)) {
      throw new MailMcpError(
        'VALIDATION',
        `Refusing to attach "${path.basename(resolved)}": it looks like a credential or key file.`,
      );
    }

    let stats: import('node:fs').Stats;
    try {
      stats = await fs.stat(resolved);
    } catch {
      throw new MailMcpError('VALIDATION', `Attachment file not found: ${resolved}`);
    }
    if (!stats.isFile()) {
      throw new MailMcpError('VALIDATION', `Attachment path is not a regular file: ${resolved}`);
    }
    if (stats.size > MAX_ATTACHMENT_BYTES) {
      throw new MailMcpError(
        'VALIDATION',
        `Attachment ${path.basename(resolved)} is ${stats.size} bytes, over the ${MAX_ATTACHMENT_BYTES} byte limit per file.`,
      );
    }
    total += stats.size;
    if (total > MAX_TOTAL_ATTACHMENT_BYTES) {
      throw new MailMcpError('VALIDATION', `Attachments exceed the ${MAX_TOTAL_ATTACHMENT_BYTES} byte total limit.`);
    }

    const filename = sanitizeFilename(path.basename(resolved));
    prepared.push({ filename, path: resolved, size: stats.size, content_type: guessContentType(filename) });
  }

  return prepared;
}

function makeMessageId(from: string): string {
  const domain = from.split('@')[1]?.toLowerCase() || 'localhost';
  return `<${randomUUID()}@${domain}>`;
}

function quoteDisplayName(name: string): string {
  return /[",<>@()[\]:;\\]/.test(name) ? `"${name.replace(/["\\]/g, '\\$&')}"` : name;
}

export function formatFromHeader(from: string, fromName?: string): string {
  const name = (fromName ?? '').trim();
  return name ? `${quoteDisplayName(name)} <${from}>` : from;
}

export async function composeMail(input: ComposeInput): Promise<ComposedMail> {
  const to = parseAddressList(input.to, 'to');
  if (to.length === 0) {
    throw new MailMcpError('VALIDATION', 'At least one recipient is required in `to`.');
  }
  const cc = parseAddressList(input.cc, 'cc');
  const bcc = parseAddressList(input.bcc, 'bcc');

  const subject = input.subject ?? '';
  if (/[\r\n]/.test(subject)) {
    throw new MailMcpError('VALIDATION', 'subject must not contain line breaks.');
  }
  if (typeof input.text !== 'string') {
    throw new MailMcpError('VALIDATION', 'text must be a string.');
  }
  const html = input.html && input.html.length > 0 ? input.html : undefined;

  const inReplyTo = input.inReplyTo?.trim() || undefined;
  const references = (input.references ?? []).map((entry) => entry.trim()).filter((entry) => entry.length > 0);
  if (inReplyTo && /[\r\n]/.test(inReplyTo)) {
    throw new MailMcpError('VALIDATION', 'inReplyTo must not contain line breaks.');
  }
  if (references.some((entry) => /[\r\n]/.test(entry))) {
    throw new MailMcpError('VALIDATION', 'references must not contain line breaks.');
  }

  const attachments = await prepareAttachments(input.attachments);
  const messageId = makeMessageId(input.from);
  const fromName = (input.fromName ?? '').trim();
  if (/[\r\n]/.test(fromName)) {
    throw new MailMcpError('VALIDATION', 'fromName must not contain line breaks.');
  }

  const mail: SendMailOptions = {
    from: fromName ? { name: fromName, address: input.from } : input.from,
    to: to.map((address) => ({ name: address.name, address: address.address })),
    subject,
    text: input.text,
    messageId,
  };
  if (cc.length > 0) {
    mail.cc = cc.map((address) => ({ name: address.name, address: address.address }));
  }
  if (bcc.length > 0) {
    mail.bcc = bcc.map((address) => ({ name: address.name, address: address.address }));
  }
  if (html) {
    mail.html = html;
  }
  if (attachments.length > 0) {
    mail.attachments = attachments.map((attachment) => ({ filename: attachment.filename, path: attachment.path }));
  }
  if (inReplyTo) {
    mail.headers = { 'In-Reply-To': inReplyTo };
    if (references.length > 0) {
      mail.headers.References = references.join(' ');
    }
  }

  const draft: DraftSummary = {
    from: formatFromHeader(input.from, fromName),
    to: to.map(formatAddress),
    cc: cc.map(formatAddress),
    bcc: bcc.map(formatAddress),
    subject,
    text: input.text,
    html: html ?? null,
    attachments,
    in_reply_to: inReplyTo ?? null,
    references: inReplyTo ? references : [],
  };

  return { mail, draft, messageId };
}

export async function renderMime(mail: SendMailOptions): Promise<Buffer> {
  const message = new MailComposer(mail).compile();
  return message.build();
}

export function extractMimeHeaders(raw: Buffer): string {
  const text = raw.toString('latin1');
  const separator = text.search(/\r?\n\r?\n/);
  return separator === -1 ? text : text.slice(0, separator);
}
