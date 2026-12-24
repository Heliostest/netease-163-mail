import type { SearchObject } from 'imapflow';
import { MailMcpError } from '../errors.js';

export type SearchCriterion =
  | { key: 'FROM' | 'SUBJECT' | 'TEXT'; value: string }
  | { key: 'SINCE' | 'BEFORE'; date: Date; imapDate: string };

export interface InboxSearchQuery {
  from?: string;
  subject?: string;
  keyword?: string;
  since?: string;
  before?: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const CST_OFFSET_MS = 8 * 60 * 60 * 1000;
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

function isRealDate(year: number, month: number, day: number): boolean {
  const value = new Date(Date.UTC(year, month - 1, day));
  return value.getUTCFullYear() === year && value.getUTCMonth() === month - 1 && value.getUTCDate() === day;
}

function parseZoneOffset(zone: string): number {
  const match = /^([+-])(\d{2}):?(\d{2})$/.exec(zone);
  if (!match) {
    throw new MailMcpError('VALIDATION', `Unsupported time zone offset "${zone}".`);
  }
  const hours = Number(match[2]);
  const minutes = Number(match[3]);
  if (hours > 23 || minutes > 59) {
    throw new MailMcpError('VALIDATION', `Unsupported time zone offset "${zone}".`);
  }
  const magnitude = (hours * 60 + minutes) * 60 * 1000;
  return match[1] === '-' ? -magnitude : magnitude;
}

export function formatImapDate(date: Date): string {
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${day}-${MONTHS[date.getUTCMonth()]}-${date.getUTCFullYear()}`;
}

export function parseSearchDate(input: string, label: string): { date: Date; imapDate: string } {
  const raw = input.trim();
  let year: number;
  let month: number;
  let day: number;

  const dateOnly = DATE_ONLY.exec(raw);
  if (dateOnly) {
    year = Number(dateOnly[1]);
    month = Number(dateOnly[2]);
    day = Number(dateOnly[3]);
    if (!isRealDate(year, month, day)) {
      throw new MailMcpError('VALIDATION', `${label} is not a valid calendar date: "${raw}".`);
    }
  } else {
    const dateTime = DATE_TIME.exec(raw);
    if (!dateTime) {
      throw new MailMcpError(
        'VALIDATION',
        `${label} must be a date (YYYY-MM-DD) or an ISO 8601 date-time such as 2024-05-01T09:30:00+08:00; got "${raw}".`,
      );
    }
    year = Number(dateTime[1]);
    month = Number(dateTime[2]);
    day = Number(dateTime[3]);
    const hour = Number(dateTime[4]);
    const minute = Number(dateTime[5]);
    const second = dateTime[6] ? Number(dateTime[6]) : 0;
    if (!isRealDate(year, month, day) || hour > 23 || minute > 59 || second > 59) {
      throw new MailMcpError('VALIDATION', `${label} is not a valid date-time: "${raw}".`);
    }
    const zone = dateTime[7];
    const offsetMs = !zone ? CST_OFFSET_MS : zone.toUpperCase() === 'Z' ? 0 : parseZoneOffset(zone);
    const instant = Date.UTC(year, month - 1, day, hour, minute, second) - offsetMs;
    const shifted = new Date(instant + CST_OFFSET_MS);
    year = shifted.getUTCFullYear();
    month = shifted.getUTCMonth() + 1;
    day = shifted.getUTCDate();
  }

  const date = new Date(Date.UTC(year, month - 1, day));
  return { date, imapDate: formatImapDate(date) };
}

function requireUsableText(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new MailMcpError('VALIDATION', `${label} must not be empty.`);
  }
  if (CONTROL_CHARS.test(trimmed)) {
    throw new MailMcpError('VALIDATION', `${label} must not contain control characters.`);
  }
  return trimmed;
}

export function buildSearchCriteria(query: InboxSearchQuery): SearchCriterion[] {
  const criteria: SearchCriterion[] = [];

  if (query.from !== undefined) {
    criteria.push({ key: 'FROM', value: requireUsableText(query.from, 'from') });
  }
  if (query.subject !== undefined) {
    criteria.push({ key: 'SUBJECT', value: requireUsableText(query.subject, 'subject') });
  }
  if (query.keyword !== undefined) {
    criteria.push({ key: 'TEXT', value: requireUsableText(query.keyword, 'keyword') });
  }
  if (query.since !== undefined) {
    criteria.push({ key: 'SINCE', ...parseSearchDate(query.since, 'since') });
  }
  if (query.before !== undefined) {
    criteria.push({ key: 'BEFORE', ...parseSearchDate(query.before, 'before') });
  }

  const since = criteria.find((criterion) => criterion.key === 'SINCE');
  const before = criteria.find((criterion) => criterion.key === 'BEFORE');
  if (since?.key === 'SINCE' && before?.key === 'BEFORE' && since.date.getTime() >= before.date.getTime()) {
    throw new MailMcpError('VALIDATION', 'since must be earlier than before.');
  }

  return criteria;
}

export function toImapflowQuery(criteria: readonly SearchCriterion[]): SearchObject {
  const query: SearchObject = {};
  for (const criterion of criteria) {
    switch (criterion.key) {
      case 'FROM':
        query.from = criterion.value;
        break;
      case 'SUBJECT':
        query.subject = criterion.value;
        break;
      case 'TEXT':
        query.text = criterion.value;
        break;
      case 'SINCE':
        query.since = criterion.date;
        break;
      case 'BEFORE':
        query.before = criterion.date;
        break;
    }
  }
  return query;
}

function quoteImapString(value: string): string {
  return `"${value.replace(/[\\"]/g, '\\$&')}"`;
}

type TextCriterion = Extract<SearchCriterion, { value: string }>;
type DateCriterion = Extract<SearchCriterion, { imapDate: string }>;

function isTextCriterion(criterion: SearchCriterion): criterion is TextCriterion {
  return criterion.key !== 'SINCE' && criterion.key !== 'BEFORE';
}

function isDateCriterion(criterion: SearchCriterion): criterion is DateCriterion {
  return criterion.key === 'SINCE' || criterion.key === 'BEFORE';
}

export function toImapSearchString(criteria: readonly SearchCriterion[]): string {
  if (criteria.length === 0) {
    return 'ALL';
  }
  const parts: string[] = [];
  if (criteria.some((criterion) => isTextCriterion(criterion) && /[^\x00-\x7f]/.test(criterion.value))) {
    parts.push('CHARSET UTF-8');
  }
  for (const criterion of criteria) {
    parts.push(criterion.key);
    parts.push(isDateCriterion(criterion) ? criterion.imapDate : quoteImapString((criterion as TextCriterion).value));
  }
  return parts.join(' ');
}
