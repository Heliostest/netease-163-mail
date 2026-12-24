import { describe, expect, it } from 'vitest';
import { MailMcpError } from '../src/errors.js';
import {
  buildSearchCriteria,
  formatImapDate,
  parseSearchDate,
  toImapSearchString,
  toImapflowQuery,
} from '../src/mail/search.js';

describe('parseSearchDate', () => {
  it('accepts a calendar date as that day in China Standard Time', () => {
    const result = parseSearchDate('2024-01-01', 'since');
    expect(result.imapDate).toBe('01-Jan-2024');
    expect(result.date.toISOString()).toBe('2024-01-01T00:00:00.000Z');
  });

  it('accepts leap days and rejects impossible dates', () => {
    expect(parseSearchDate('2024-02-29', 'since').imapDate).toBe('29-Feb-2024');
    for (const invalid of ['2024-02-30', '2023-02-29', '2024-13-01', '2024-00-10', '2024-01-32']) {
      expect(() => parseSearchDate(invalid, 'since')).toThrow(MailMcpError);
    }
  });

  it('converts date-times with an offset to the China Standard Time day', () => {
    expect(parseSearchDate('2024-01-01T00:30:00+09:00', 'since').imapDate).toBe('31-Dec-2023');
    expect(parseSearchDate('2024-01-01T00:30:00Z', 'since').imapDate).toBe('01-Jan-2024');
    expect(parseSearchDate('2023-12-31T16:30:00Z', 'since').imapDate).toBe('01-Jan-2024');
    expect(parseSearchDate('2023-12-31T15:59:59Z', 'since').imapDate).toBe('31-Dec-2023');
    expect(parseSearchDate('2024-01-01T23:30:00+08:00', 'since').imapDate).toBe('01-Jan-2024');
    expect(parseSearchDate('2024-01-01T05:00:00-05:00', 'since').imapDate).toBe('01-Jan-2024');
    expect(parseSearchDate('2024-01-01T05:00:00-0500', 'since').imapDate).toBe('01-Jan-2024');
  });

  it('treats a date-time without a zone as China Standard Time wall time', () => {
    expect(parseSearchDate('2024-01-01T00:30:00', 'since').imapDate).toBe('01-Jan-2024');
    expect(parseSearchDate('2024-01-01 00:30', 'since').imapDate).toBe('01-Jan-2024');
    expect(parseSearchDate('2024-01-01T00:30:00.500', 'since').imapDate).toBe('01-Jan-2024');
  });

  it('rejects unsupported formats and invalid times', () => {
    for (const invalid of ['', '01/02/2024', '2024/01/01', '2024-1-1', 'yesterday', '2024-01-01T25:00:00Z', '2024-01-01T10:61:00Z']) {
      expect(() => parseSearchDate(invalid, 'before')).toThrow(/before/);
    }
  });

  it('formats dates as IMAP dd-Mon-yyyy', () => {
    expect(formatImapDate(new Date(Date.UTC(2024, 0, 5)))).toBe('05-Jan-2024');
    expect(formatImapDate(new Date(Date.UTC(2024, 11, 31)))).toBe('31-Dec-2024');
  });
});

describe('buildSearchCriteria', () => {
  it('builds sender, subject, keyword and date criteria in a stable order', () => {
    const criteria = buildSearchCriteria({
      from: ' alice@example.com ',
      subject: 'Quarterly report',
      keyword: 'revenue',
      since: '2024-01-01',
      before: '2024-02-01',
    });

    expect(criteria.map((criterion) => criterion.key)).toEqual(['FROM', 'SUBJECT', 'TEXT', 'SINCE', 'BEFORE']);
    expect(toImapSearchString(criteria)).toBe(
      'FROM "alice@example.com" SUBJECT "Quarterly report" TEXT "revenue" SINCE 01-Jan-2024 BEFORE 01-Feb-2024',
    );
  });

  it('maps criteria onto the imapflow query object', () => {
    const criteria = buildSearchCriteria({ from: 'a@b.com', keyword: 'x', since: '2024-03-01', before: '2024-04-01' });
    const query = toImapflowQuery(criteria);
    expect(query.from).toBe('a@b.com');
    expect(query.text).toBe('x');
    expect(query.subject).toBeUndefined();
    expect(query.since).toBeInstanceOf(Date);
    expect(query.before).toBeInstanceOf(Date);
    expect((query.since as Date).toISOString()).toBe('2024-03-01T00:00:00.000Z');
    expect((query.before as Date).toISOString()).toBe('2024-04-01T00:00:00.000Z');
  });

  it('keeps midnight dates so that BEFORE stays exclusive', () => {
    const [criterion] = buildSearchCriteria({ before: '2024-04-01T15:30:00+08:00' });
    expect(criterion).toMatchObject({ key: 'BEFORE', imapDate: '01-Apr-2024' });
    expect(criterion && 'date' in criterion && criterion.date.toISOString()).toBe('2024-04-01T00:00:00.000Z');
  });

  it('omits criteria that were not given', () => {
    expect(buildSearchCriteria({})).toEqual([]);
    expect(buildSearchCriteria({ subject: 'only' })).toEqual([{ key: 'SUBJECT', value: 'only' }]);
    expect(toImapSearchString([])).toBe('ALL');
  });

  it('prefixes CHARSET UTF-8 for non-ASCII values', () => {
    expect(toImapSearchString(buildSearchCriteria({ subject: '季度报告' }))).toBe('CHARSET UTF-8 SUBJECT "季度报告"');
    expect(toImapSearchString(buildSearchCriteria({ from: 'a@b.com', since: '2024-01-01' }))).toBe(
      'FROM "a@b.com" SINCE 01-Jan-2024',
    );
  });

  it('escapes quotes and backslashes in the rendered search string', () => {
    expect(toImapSearchString(buildSearchCriteria({ subject: 'say "hi" \\ bye' }))).toBe('SUBJECT "say \\"hi\\" \\\\ bye"');
  });

  it('rejects empty, control-character and inverted date criteria', () => {
    expect(() => buildSearchCriteria({ from: '   ' })).toThrow(/from/);
    expect(() => buildSearchCriteria({ subject: 'a\nb' })).toThrow(/control characters/);
    expect(() => buildSearchCriteria({ keyword: 'a\u0000b' })).toThrow(/control characters/);
    expect(() => buildSearchCriteria({ since: '2024-02-01', before: '2024-01-01' })).toThrow(/since must be earlier/);
    expect(() => buildSearchCriteria({ since: '2024-01-01', before: '2024-01-01' })).toThrow(/since must be earlier/);
  });
});
