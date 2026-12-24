import { describe, expect, it } from 'vitest';
import { EMPTY_HEADERS, decodeHeaderBytes, formatAddress, parseHeaderBlock } from '../src/mail/headers.js';
import { htmlToPlainText, parseMessage, truncateText } from '../src/mail/message.js';
import { bodyStructureHasAttachment, parseSummary } from '../src/mail/summary.js';
import {
  ALTERNATIVE_MESSAGE,
  ATTACHMENT_MESSAGE,
  CHINESE_MESSAGE,
  HTML_ONLY_MESSAGE,
  PDF_BYTES,
  PLAIN_MESSAGE,
  PNG_BYTES,
  RFC2231_ATTACHMENT_MESSAGE,
  TRAVERSAL_MESSAGE,
  gbkHeaderBlock,
} from './helpers/fixtures.js';
import { rawSummary } from './helpers/mocks.js';

function headerBlock(message: string): Buffer {
  const separator = message.indexOf('\r\n\r\n');
  return Buffer.from(message.slice(0, separator + 2), 'utf8');
}

describe('decodeHeaderBytes', () => {
  it('decodes UTF-8 headers', () => {
    expect(decodeHeaderBytes(Buffer.from('Subject: 主题\r\n', 'utf8'))).toBe('Subject: 主题\r\n');
  });

  it('falls back to GB18030 for raw 8-bit Chinese headers', () => {
    expect(decodeHeaderBytes(gbkHeaderBlock())).toContain('测试邮件');
  });
});

describe('parseHeaderBlock', () => {
  it('parses a plain header block', async () => {
    const headers = await parseHeaderBlock(headerBlock(PLAIN_MESSAGE));
    expect(headers.from).toEqual({ name: 'Alice Example', address: 'alice@example.com' });
    expect(headers.to).toEqual([{ name: '', address: 'tester@163.com' }]);
    expect(headers.cc).toEqual([]);
    expect(headers.subject).toBe('Hello from Alice');
    expect(headers.date).toBe('2024-01-15T01:30:00.000Z');
    expect(headers.message_id).toBe('<plain-001@example.com>');
    expect(headers.in_reply_to).toBeNull();
    expect(headers.references).toEqual([]);
  });

  it('decodes MIME encoded words and display names with commas', async () => {
    const headers = await parseHeaderBlock(headerBlock(CHINESE_MESSAGE));
    expect(headers.from).toEqual({ name: '张三', address: 'zhangsan@example.cn' });
    expect(headers.subject).toBe('测试邮件：季度报告');
    expect(headers.cc).toEqual([
      { name: '', address: 'li@example.cn' },
      { name: 'Wang, Li', address: 'wang@example.cn' },
    ]);
  });

  it('decodes raw GBK headers that are not MIME encoded', async () => {
    const headers = await parseHeaderBlock(gbkHeaderBlock());
    expect(headers.from).toEqual({ name: '张三', address: 'zhangsan@example.cn' });
    expect(headers.subject).toBe('测试邮件');
  });

  it('returns empty headers for an empty block', async () => {
    expect(await parseHeaderBlock(Buffer.alloc(0))).toEqual(EMPTY_HEADERS);
    expect(await parseHeaderBlock(Buffer.from('\r\n'))).toEqual(EMPTY_HEADERS);
  });

  it('keeps references as a list', async () => {
    const headers = await parseHeaderBlock(headerBlock(ATTACHMENT_MESSAGE));
    expect(headers.references).toEqual(['<root-000@example.com>', '<parent-001@example.com>']);
  });
});

describe('formatAddress', () => {
  it('formats name and address', () => {
    expect(formatAddress({ name: 'Alice', address: 'a@example.com' })).toBe('Alice <a@example.com>');
    expect(formatAddress({ name: '', address: 'a@example.com' })).toBe('a@example.com');
    expect(formatAddress({ name: 'Only Name', address: '' })).toBe('Only Name');
  });
});

describe('bodyStructureHasAttachment', () => {
  it('returns false for single text parts and empty input', () => {
    expect(bodyStructureHasAttachment(undefined)).toBe(false);
    expect(bodyStructureHasAttachment(null)).toBe(false);
    expect(bodyStructureHasAttachment({ type: 'text/plain', parameters: { charset: 'utf-8' }, size: 12 })).toBe(false);
  });

  it('detects attachments inside multipart trees', () => {
    const withAttachment = {
      type: 'multipart/mixed',
      childNodes: [
        { type: 'text/plain', parameters: { charset: 'utf-8' }, size: 10 },
        {
          type: 'application/pdf',
          parameters: { name: 'report.pdf' },
          disposition: 'attachment',
          dispositionParameters: { filename: 'report.pdf' },
          size: 100,
        },
      ],
    };
    expect(bodyStructureHasAttachment(withAttachment)).toBe(true);
  });

  it('treats inline parts as attachments only when they are named', () => {
    expect(bodyStructureHasAttachment({ type: 'image/png', disposition: 'inline', dispositionParameters: { filename: 'logo.png' } })).toBe(true);
    expect(bodyStructureHasAttachment({ type: 'image/png', disposition: 'inline', id: '<logo@x>' })).toBe(false);
    expect(
      bodyStructureHasAttachment({
        type: 'multipart/related',
        childNodes: [{ type: 'text/html' }, { type: 'image/png', disposition: 'inline' }],
      }),
    ).toBe(false);
  });

  it('treats unnamed non-text leaves as attachments', () => {
    expect(bodyStructureHasAttachment({ type: 'application/octet-stream' })).toBe(true);
    expect(bodyStructureHasAttachment({ type: 'application/pdf', parameters: { name: 'a.pdf' } })).toBe(true);
  });

  it('does not treat alternative text parts or embedded messages as attachments', () => {
    expect(
      bodyStructureHasAttachment({
        type: 'multipart/alternative',
        childNodes: [{ type: 'text/plain' }, { type: 'text/html' }],
      }),
    ).toBe(false);
    expect(bodyStructureHasAttachment({ type: 'message/rfc822', childNodes: [{ type: 'text/plain' }] })).toBe(false);
    expect(bodyStructureHasAttachment({ type: 'message/rfc822', disposition: 'attachment' })).toBe(true);
  });
});

describe('parseSummary', () => {
  it('builds a summary from fetched headers, flags and body structure', async () => {
    const summary = await parseSummary(
      rawSummary({
        uid: 42,
        flags: ['\\Seen', '\\Flagged'],
        internalDate: new Date('2024-01-15T02:00:00.000Z'),
        size: 1234,
        headers: headerBlock(PLAIN_MESSAGE),
        bodyStructure: { type: 'text/plain', parameters: { charset: 'utf-8' }, size: 40 },
      }),
    );

    expect(summary).toEqual({
      uid: 42,
      from: 'Alice Example <alice@example.com>',
      from_address: 'alice@example.com',
      to: ['tester@163.com'],
      cc: [],
      subject: 'Hello from Alice',
      date: '2024-01-15T01:30:00.000Z',
      internal_date: '2024-01-15T02:00:00.000Z',
      flags: ['\\Seen', '\\Flagged'],
      seen: true,
      has_attachments: false,
      size: 1234,
      message_id: '<plain-001@example.com>',
    });
  });

  it('reports unseen messages and attachments', async () => {
    const summary = await parseSummary(
      rawSummary({
        uid: 7,
        flags: [],
        internalDate: '19-Jan-2024 11:20:00 +0800',
        headers: headerBlock(ATTACHMENT_MESSAGE),
        bodyStructure: {
          type: 'multipart/mixed',
          childNodes: [
            { type: 'text/plain' },
            { type: 'application/pdf', disposition: 'attachment', dispositionParameters: { filename: 'report.pdf' } },
          ],
        },
      }),
    );

    expect(summary.seen).toBe(false);
    expect(summary.has_attachments).toBe(true);
    expect(summary.internal_date).toBe('2024-01-19T03:20:00.000Z');
    expect(summary.size).toBeNull();
    expect(summary.subject).toBe('Quarterly report');
  });

  it('tolerates a fetch result without headers', async () => {
    const summary = await parseSummary(rawSummary({ uid: 3 }));
    expect(summary).toMatchObject({ uid: 3, from: null, from_address: null, to: [], subject: '', date: null, seen: false });
  });
});

describe('parseMessage', () => {
  it('parses a plain text message', async () => {
    const parsed = await parseMessage(Buffer.from(PLAIN_MESSAGE, 'utf8'));
    expect(parsed.text).toContain('This is the plain text body.');
    expect(parsed.text).toContain('Second line.');
    expect(parsed.html).toBeNull();
    expect(parsed.attachments).toEqual([]);
    expect(parsed.headers.subject).toBe('Hello from Alice');
    expect(parsed.text_truncated).toBe(false);
  });

  it('decodes a base64 UTF-8 Chinese body', async () => {
    const parsed = await parseMessage(Buffer.from(CHINESE_MESSAGE, 'utf8'));
    expect(parsed.text).toContain('这是一封中文邮件。');
    expect(parsed.text).toContain('第二行内容。');
    expect(parsed.headers.subject).toBe('测试邮件：季度报告');
  });

  it('converts an HTML-only message to text and keeps the HTML', async () => {
    const parsed = await parseMessage(Buffer.from(HTML_ONLY_MESSAGE, 'utf8'));
    expect(parsed.text).toContain('Weekly digest');
    expect(parsed.text).toContain('Hello world.');
    expect(parsed.text).toContain('Read the story');
    expect(parsed.text).toContain('https://example.org/story');
    expect(parsed.html).toContain('<h1>Weekly digest</h1>');
    expect(parsed.attachments).toEqual([]);
  });

  it('prefers the plain part of a multipart/alternative message', async () => {
    const parsed = await parseMessage(Buffer.from(ALTERNATIVE_MESSAGE, 'utf8'));
    expect(parsed.text.trim()).toBe('Plain version of the body.');
    expect(parsed.html).toContain('<p>HTML version of the <i>body</i>.</p>');
  });

  it('lists attachments with index, filename, content type and size', async () => {
    const parsed = await parseMessage(Buffer.from(ATTACHMENT_MESSAGE, 'utf8'));
    expect(parsed.text).toContain('Please find the report attached.');
    expect(parsed.attachments).toEqual([
      {
        index: 0,
        filename: 'report.pdf',
        content_type: 'application/pdf',
        size: PDF_BYTES.length,
        disposition: 'attachment',
        content_id: null,
      },
      {
        index: 1,
        filename: 'logo.png',
        content_type: 'image/png',
        size: PNG_BYTES.length,
        disposition: 'inline',
        content_id: '<logo@example.com>',
      },
    ]);
    expect(parsed.contents[0]!.equals(PDF_BYTES)).toBe(true);
    expect(parsed.contents[1]!.equals(PNG_BYTES)).toBe(true);
  });

  it('decodes RFC 2231 attachment filenames', async () => {
    const parsed = await parseMessage(Buffer.from(RFC2231_ATTACHMENT_MESSAGE, 'utf8'));
    expect(parsed.attachments).toHaveLength(1);
    expect(parsed.attachments[0]).toMatchObject({ index: 0, filename: '季度报告.pdf', content_type: 'application/pdf' });
    expect(parsed.contents[0]!.equals(PDF_BYTES)).toBe(true);
  });

  it('reports hostile attachment names unchanged so that the caller sees them', async () => {
    const parsed = await parseMessage(Buffer.from(TRAVERSAL_MESSAGE, 'utf8'));
    expect(parsed.attachments.map((attachment) => attachment.filename)).toEqual([
      '../../../../etc/passwd',
      '..\\..\\Windows\\System32\\evil.exe',
    ]);
  });

  it('truncates long bodies and flags the truncation', async () => {
    const parsed = await parseMessage(Buffer.from(HTML_ONLY_MESSAGE, 'utf8'), { maxBodyChars: 20 });
    expect(parsed.text_truncated).toBe(true);
    expect(parsed.text.length).toBeLessThan(HTML_ONLY_MESSAGE.length);
    expect(parsed.text).toContain('truncated');
    expect(parsed.html_truncated).toBe(true);
    expect(parsed.html).toContain('truncated');
  });
});

describe('text helpers', () => {
  it('converts HTML to plain text', () => {
    expect(htmlToPlainText('<p>Hello <b>world</b></p>')).toBe('Hello world');
    expect(htmlToPlainText('<a href="https://x.test">https://x.test</a>')).toBe('https://x.test');
  });

  it('truncates text with a note', () => {
    expect(truncateText('short', 10)).toEqual({ value: 'short', truncated: false });
    const result = truncateText('abcdefghij', 4);
    expect(result.truncated).toBe(true);
    expect(result.value.startsWith('abcd')).toBe(true);
    expect(result.value).toContain('6 more characters');
  });
});
