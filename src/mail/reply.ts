import { MailMcpError } from '../errors.js';
import { parseAddressList, type ParsedAddress } from './compose.js';
import type { HeaderInfo } from './headers.js';

export interface ReplyPlanInput {
  original: HeaderInfo;
  selfAddress: string;
  to?: string | string[];
  cc?: string | string[];
  bcc?: string | string[];
  replyAll: boolean;
}

export interface ReplyPlan {
  to: ParsedAddress[];
  cc: ParsedAddress[];
  bcc: ParsedAddress[];
  subject: string;
  inReplyTo: string | null;
  references: string[];
  warnings: string[];
}

const MAX_REFERENCES = 10;
const REPLY_PREFIX = /^re\s*[:：]/i;

export function replySubject(subject: string): string {
  const trimmed = subject.trim();
  if (REPLY_PREFIX.test(trimmed)) {
    return trimmed;
  }
  return trimmed.length > 0 ? `Re: ${trimmed}` : 'Re:';
}

export function normalizeMessageId(value: string | null | undefined): string | null {
  const trimmed = (value ?? '').trim();
  if (!trimmed || /[\r\n<>\s]/.test(trimmed.replace(/^<|>$/g, ''))) {
    return null;
  }
  return trimmed.startsWith('<') && trimmed.endsWith('>') ? trimmed : `<${trimmed}>`;
}

export function planReply(input: ReplyPlanInput): ReplyPlan {
  const warnings: string[] = [];
  const self = input.selfAddress.toLowerCase();
  const key = (address: ParsedAddress): string => address.address.toLowerCase();

  let to: ParsedAddress[];
  if (input.to !== undefined) {
    to = parseAddressList(input.to, 'to');
    if (to.length === 0) {
      throw new MailMcpError('VALIDATION', 'At least one recipient is required in `to`.');
    }
  } else {
    const sender = input.original.from;
    if (!sender || !sender.address) {
      throw new MailMcpError('VALIDATION', 'The original message has no usable From address; pass `to` explicitly.');
    }
    to = [{ name: sender.name, address: sender.address }];
  }

  const cc = parseAddressList(input.cc, 'cc');
  const bcc = parseAddressList(input.bcc, 'bcc');

  if (input.replyAll) {
    const seen = new Set([...to, ...cc].map(key));
    const add = (target: ParsedAddress[], address: { name: string; address: string }): void => {
      if (!address.address) {
        return;
      }
      const candidate = { name: address.name, address: address.address };
      if (key(candidate) === self || seen.has(key(candidate))) {
        return;
      }
      seen.add(key(candidate));
      target.push(candidate);
    };
    for (const address of input.original.to) {
      add(to, address);
    }
    for (const address of input.original.cc) {
      add(cc, address);
    }
  }

  const inReplyTo = normalizeMessageId(input.original.message_id);
  let references: string[] = [];
  if (inReplyTo) {
    const previous = input.original.references
      .map((entry) => normalizeMessageId(entry))
      .filter((entry): entry is string => entry !== null)
      .slice(-MAX_REFERENCES);
    references = [...previous.filter((entry) => entry !== inReplyTo), inReplyTo];
  } else {
    warnings.push('The original message has no usable Message-ID header, so In-Reply-To and References were not set.');
  }

  return {
    to,
    cc,
    bcc,
    subject: replySubject(input.original.subject),
    inReplyTo,
    references,
    warnings,
  };
}
