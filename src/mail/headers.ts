import { simpleParser, type AddressObject, type EmailAddress, type ParsedMail } from 'mailparser';
import { TextDecoder } from 'node:util';

export interface EmailAddr {
  name: string;
  address: string;
}

export interface HeaderInfo {
  from: EmailAddr | null;
  to: EmailAddr[];
  cc: EmailAddr[];
  bcc: EmailAddr[];
  reply_to: EmailAddr[];
  subject: string;
  date: string | null;
  message_id: string | null;
  in_reply_to: string | null;
  references: string[];
}

export const EMPTY_HEADERS: HeaderInfo = {
  from: null,
  to: [],
  cc: [],
  bcc: [],
  reply_to: [],
  subject: '',
  date: null,
  message_id: null,
  in_reply_to: null,
  references: [],
};

const utf8Decoder = new TextDecoder('utf-8', { fatal: true });
let legacyDecoder: InstanceType<typeof TextDecoder> | null | undefined;

function getLegacyDecoder(): InstanceType<typeof TextDecoder> | null {
  if (legacyDecoder === undefined) {
    try {
      legacyDecoder = new TextDecoder('gb18030');
    } catch {
      legacyDecoder = null;
    }
  }
  return legacyDecoder;
}

export function decodeHeaderBytes(input: Buffer): string {
  try {
    return utf8Decoder.decode(input);
  } catch {
    return getLegacyDecoder()?.decode(input) ?? input.toString('latin1');
  }
}

export function formatAddress(address: EmailAddr): string {
  if (address.name && address.address) {
    return `${address.name} <${address.address}>`;
  }
  return address.address || address.name;
}

function toAddresses(value: AddressObject | AddressObject[] | undefined): EmailAddr[] {
  const objects = value === undefined ? [] : Array.isArray(value) ? value : [value];
  const result: EmailAddr[] = [];
  for (const object of objects) {
    for (const entry of object.value ?? []) {
      const members: EmailAddress[] = entry.group ?? [entry];
      for (const member of members) {
        const name = member.name ?? '';
        const address = member.address ?? '';
        if (name || address) {
          result.push({ name, address });
        }
      }
    }
  }
  return result;
}

function toReferences(value: string | string[] | undefined): string[] {
  if (!value) {
    return [];
  }
  return (Array.isArray(value) ? value : [value]).map((entry) => entry.trim()).filter((entry) => entry.length > 0);
}

export function headerInfoFromParsed(mail: ParsedMail): HeaderInfo {
  return {
    from: toAddresses(mail.from)[0] ?? null,
    to: toAddresses(mail.to),
    cc: toAddresses(mail.cc),
    bcc: toAddresses(mail.bcc),
    reply_to: toAddresses(mail.replyTo),
    subject: mail.subject ?? '',
    date: mail.date instanceof Date && !Number.isNaN(mail.date.getTime()) ? mail.date.toISOString() : null,
    message_id: mail.messageId ?? null,
    in_reply_to: mail.inReplyTo ?? null,
    references: toReferences(mail.references),
  };
}

export async function parseHeaderBlock(headers: Buffer): Promise<HeaderInfo> {
  const text = decodeHeaderBytes(headers).replace(/\r?\n+$/, '');
  if (!text.trim()) {
    return { ...EMPTY_HEADERS };
  }
  const mail = await simpleParser(Buffer.from(`${text}\r\n\r\n`, 'utf8'), {
    skipHtmlToText: true,
    skipTextToHtml: true,
    skipImageLinks: true,
  });
  return headerInfoFromParsed(mail);
}
