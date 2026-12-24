import { EMPTY_HEADERS, formatAddress, parseHeaderBlock } from './headers.js';
import type { RawSummary } from './types.js';

export interface MessageSummary {
  uid: number;
  from: string | null;
  from_address: string | null;
  to: string[];
  cc: string[];
  subject: string;
  date: string | null;
  internal_date: string | null;
  flags: string[];
  seen: boolean;
  has_attachments: boolean;
  size: number | null;
  message_id: string | null;
}

interface BodyStructureNode {
  type?: string;
  disposition?: string;
  dispositionParameters?: Record<string, string>;
  parameters?: Record<string, string>;
  childNodes?: BodyStructureNode[];
}

function isAttachmentLeaf(node: BodyStructureNode): boolean {
  const type = (node.type ?? '').toLowerCase();
  const filename = node.dispositionParameters?.filename ?? node.parameters?.name;
  const disposition = (node.disposition ?? '').toLowerCase();

  if (disposition === 'attachment') {
    return true;
  }
  if (disposition === 'inline') {
    return Boolean(filename);
  }
  if (type.startsWith('multipart/') || type.startsWith('text/') || type === 'message/rfc822') {
    return false;
  }
  return Boolean(filename) || type.length > 0;
}

export function bodyStructureHasAttachment(node: unknown): boolean {
  if (!node || typeof node !== 'object') {
    return false;
  }
  const current = node as BodyStructureNode;
  if (Array.isArray(current.childNodes) && current.childNodes.length > 0) {
    return current.childNodes.some((child) => bodyStructureHasAttachment(child));
  }
  return isAttachmentLeaf(current);
}

function toIsoString(value: Date | string | undefined): string | null {
  if (value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
}

export async function parseSummary(raw: RawSummary): Promise<MessageSummary> {
  const headers = raw.headers ? await parseHeaderBlock(raw.headers) : EMPTY_HEADERS;
  const flags = raw.flags ?? [];
  return {
    uid: raw.uid,
    from: headers.from ? formatAddress(headers.from) : null,
    from_address: headers.from?.address || null,
    to: headers.to.map(formatAddress),
    cc: headers.cc.map(formatAddress),
    subject: headers.subject,
    date: headers.date,
    internal_date: toIsoString(raw.internalDate),
    flags,
    seen: flags.some((flag) => flag.toLowerCase() === '\\seen'),
    has_attachments: bodyStructureHasAttachment(raw.bodyStructure),
    size: typeof raw.size === 'number' ? raw.size : null,
    message_id: headers.message_id,
  };
}
