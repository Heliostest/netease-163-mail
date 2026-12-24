import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MailMcpError } from '../src/errors.js';
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_COUNT,
  composeMail,
  extractMimeHeaders,
  formatFromHeader,
  looksLikeSecretFile,
  parseAddressList,
  prepareAttachments,
  renderMime,
} from '../src/mail/compose.js';

const FROM = 'tester@163.com';

describe('parseAddressList', () => {
  it('parses single addresses, display names and lists', () => {
    expect(parseAddressList('a@b.com', 'to')).toEqual([{ name: '', address: 'a@b.com' }]);
    expect(parseAddressList('Alice <alice@example.com>, bob@example.org', 'to')).toEqual([
      { name: 'Alice', address: 'alice@example.com' },
      { name: '', address: 'bob@example.org' },
    ]);
    expect(parseAddressList(['a@b.com', '"Doe, John" <john@example.com>'], 'cc')).toEqual([
      { name: '', address: 'a@b.com' },
      { name: 'Doe, John', address: 'john@example.com' },
    ]);
  });

  it('accepts an unquoted display name in front of an address', () => {
    expect(parseAddressList('a b@c.com', 'to')).toEqual([{ name: 'a', address: 'b@c.com' }]);
  });

  it('flattens groups and removes duplicates', () => {
    expect(parseAddressList('Team: a@x.com, b@x.com;', 'to')).toEqual([
      { name: '', address: 'a@x.com' },
      { name: '', address: 'b@x.com' },
    ]);
    expect(parseAddressList('a@b.com, A@B.com, a@b.com', 'to')).toEqual([{ name: '', address: 'a@b.com' }]);
  });

  it('returns an empty list for undefined', () => {
    expect(parseAddressList(undefined, 'cc')).toEqual([]);
  });

  it('rejects invalid addresses, empty entries and header injection', () => {
    for (const invalid of ['not-an-address', 'a@b', 'a@b.com, bad', '<@>', 'a@@b.com', 'a@b..com']) {
      expect(() => parseAddressList(invalid, 'to')).toThrow(MailMcpError);
      expect(() => parseAddressList(invalid, 'to')).toThrow(/^to contains an invalid email address/);
    }
    expect(() => parseAddressList('', 'to')).toThrow(/empty recipient/);
    expect(() => parseAddressList(['a@b.com', '   '], 'cc')).toThrow(/cc contains an empty recipient/);
    expect(() => parseAddressList('a@b.com\r\nBcc: evil@example.com', 'to')).toThrow(/line breaks/);
    expect(() => parseAddressList('a@b.com\nBcc: evil@example.com', 'to')).toThrow(/line breaks/);
  });
});

describe('looksLikeSecretFile', () => {
  it('flags well-known credential files and directories', () => {
    for (const file of [
      '/home/u/.env',
      '/home/u/project/.env.production',
      '/home/u/.ssh/id_rsa',
      '/home/u/.ssh/config',
      '/home/u/.aws/credentials',
      '/home/u/.config/gcloud/application_default_credentials.json',
      '/home/u/cert.pem',
      '/home/u/keys/server.p12',
      '/home/u/.netrc',
      '/home/u/.npmrc',
    ]) {
      expect(looksLikeSecretFile(file), file).toBe(true);
    }
  });

  it('allows ordinary documents', () => {
    for (const file of ['/home/u/report.pdf', '/home/u/notes.txt', '/home/u/env.txt', '/home/u/keynote.key', '/home/u/ssh-guide.md']) {
      expect(looksLikeSecretFile(file), file).toBe(false);
    }
  });
});

describe('composeMail', () => {
  it('composes a plain text email', async () => {
    const composed = await composeMail({
      from: FROM,
      to: 'Alice <alice@example.com>',
      subject: 'Hello',
      text: 'Body text',
    });

    expect(composed.mail.from).toBe(FROM);
    expect(composed.mail.to).toEqual([{ name: 'Alice', address: 'alice@example.com' }]);
    expect(composed.mail.subject).toBe('Hello');
    expect(composed.mail.text).toBe('Body text');
    expect(composed.mail.html).toBeUndefined();
    expect(composed.mail.cc).toBeUndefined();
    expect(composed.mail.bcc).toBeUndefined();
    expect(composed.mail.attachments).toBeUndefined();
    expect(composed.mail.headers).toBeUndefined();
    expect(composed.messageId).toMatch(/^<[0-9a-f-]{36}@163\.com>$/);
    expect(composed.draft).toEqual({
      from: FROM,
      to: ['Alice <alice@example.com>'],
      cc: [],
      bcc: [],
      subject: 'Hello',
      text: 'Body text',
      html: null,
      attachments: [],
      in_reply_to: null,
      references: [],
    });
  });

  it('uses the display name in the From header when one is given', async () => {
    const composed = await composeMail({
      from: FROM,
      fromName: 'Test User',
      to: 'alice@example.com',
      subject: 'Hello',
      text: 'Body text',
    });

    expect(composed.mail.from).toEqual({ name: 'Test User', address: FROM });
    expect(composed.draft.from).toBe(`Test User <${FROM}>`);
    expect(extractMimeHeaders(await renderMime(composed.mail))).toContain(`From: Test User <${FROM}>`);
  });

  it('quotes a display name that contains specials and rejects line breaks', async () => {
    expect(formatFromHeader(FROM, 'Doe, John')).toBe(`"Doe, John" <${FROM}>`);
    expect(formatFromHeader(FROM, '  ')).toBe(FROM);
    expect(formatFromHeader(FROM)).toBe(FROM);

    await expect(
      composeMail({ from: FROM, fromName: 'Me\r\nBcc: evil@example.com', to: 'a@b.com', subject: 's', text: 't' }),
    ).rejects.toThrow(/fromName must not contain line breaks/);
  });

  it('carries cc, bcc and html', async () => {
    const composed = await composeMail({
      from: FROM,
      to: ['a@example.com'],
      cc: 'c@example.com',
      bcc: ['d@example.com', 'e@example.com'],
      subject: 'With copies',
      text: 'plain',
      html: '<p>rich</p>',
    });

    expect(composed.mail.cc).toEqual([{ name: '', address: 'c@example.com' }]);
    expect(composed.mail.bcc).toEqual([
      { name: '', address: 'd@example.com' },
      { name: '', address: 'e@example.com' },
    ]);
    expect(composed.mail.html).toBe('<p>rich</p>');
    expect(composed.draft.cc).toEqual(['c@example.com']);
    expect(composed.draft.bcc).toEqual(['d@example.com', 'e@example.com']);
    expect(composed.draft.html).toBe('<p>rich</p>');
  });

  it('sets reply headers only when replying', async () => {
    const composed = await composeMail({
      from: FROM,
      to: 'alice@example.com',
      subject: 'Re: Hello',
      text: 'reply body',
      inReplyTo: '<orig@example.com>',
      references: ['<root@example.com>', '<orig@example.com>'],
    });

    expect(composed.mail.headers).toEqual({
      'In-Reply-To': '<orig@example.com>',
      References: '<root@example.com> <orig@example.com>',
    });
    expect(composed.draft.in_reply_to).toBe('<orig@example.com>');
    expect(composed.draft.references).toEqual(['<root@example.com>', '<orig@example.com>']);
  });

  it('validates recipients, subject and reply headers', async () => {
    await expect(composeMail({ from: FROM, to: [], subject: 's', text: 't' })).rejects.toThrow(/At least one recipient/);
    await expect(composeMail({ from: FROM, to: 'bad', subject: 's', text: 't' })).rejects.toThrow(/invalid email address/);
    await expect(composeMail({ from: FROM, to: 'a@b.com', subject: 'a\r\nBcc: x@y.com', text: 't' })).rejects.toThrow(
      /subject must not contain line breaks/,
    );
    await expect(
      composeMail({ from: FROM, to: 'a@b.com', subject: 's', text: 't', inReplyTo: '<a>\r\nX: y' }),
    ).rejects.toThrow(/inReplyTo/);
    await expect(
      composeMail({ from: FROM, to: 'a@b.com', subject: 's', text: 't', inReplyTo: '<a>', references: ['<b>\nX: y'] }),
    ).rejects.toThrow(/references/);
  });
});

describe('prepareAttachments', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'generic-mail-compose-'));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('describes existing files', async () => {
    const file = path.join(dir, 'notes.txt');
    await fs.writeFile(file, 'hello');
    const [attachment] = await prepareAttachments([file]);
    expect(attachment).toEqual({ filename: 'notes.txt', path: file, size: 5, content_type: 'text/plain' });
  });

  it('returns an empty list when nothing is attached', async () => {
    expect(await prepareAttachments(undefined)).toEqual([]);
    expect(await prepareAttachments([])).toEqual([]);
  });

  it('rejects missing files and directories', async () => {
    await expect(prepareAttachments([path.join(dir, 'missing.pdf')])).rejects.toThrow(/not found/);
    await expect(prepareAttachments([dir])).rejects.toThrow(/not a regular file/);
    await expect(prepareAttachments(['   '])).rejects.toThrow(/empty file path/);
  });

  it('refuses credential and key files', async () => {
    const secret = path.join(dir, '.env');
    await fs.writeFile(secret, 'TOKEN=abc');
    await expect(prepareAttachments([secret])).rejects.toThrow(/credential or key file/);
    await expect(prepareAttachments([secret])).rejects.toThrow(MailMcpError);
  });

  it('enforces the attachment count limit', async () => {
    const paths = Array.from({ length: MAX_ATTACHMENT_COUNT + 1 }, (_value, index) => path.join(dir, `f${index}.txt`));
    await expect(prepareAttachments(paths)).rejects.toThrow(/At most 20 attachments/);
  });

  it('enforces per-file and total size limits', async () => {
    const sparse = async (name: string, size: number): Promise<string> => {
      const file = path.join(dir, name);
      const handle = await fs.open(file, 'w');
      await handle.truncate(size);
      await handle.close();
      return file;
    };

    const tooBig = await sparse('big.bin', MAX_ATTACHMENT_BYTES + 1);
    await expect(prepareAttachments([tooBig])).rejects.toThrow(/limit per file/);

    const twentyMb = 20 * 1024 * 1024;
    const parts = [await sparse('a.bin', twentyMb), await sparse('b.bin', twentyMb), await sparse('c.bin', twentyMb)];
    await expect(prepareAttachments(parts)).rejects.toThrow(/total limit/);
  });
});

describe('renderMime', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'generic-mail-mime-'));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('renders headers and body without connecting to SMTP', async () => {
    const composed = await composeMail({
      from: FROM,
      to: 'Alice <alice@example.com>',
      cc: 'c@example.com',
      bcc: 'hidden@example.com',
      subject: 'Quarterly report',
      text: 'See the attachment.',
      html: '<p>See the attachment.</p>',
    });
    const raw = await renderMime(composed.mail);
    const text = raw.toString('utf8');
    const headers = extractMimeHeaders(raw);

    expect(headers).toContain(`From: ${FROM}`);
    expect(headers).toContain('To: Alice <alice@example.com>');
    expect(headers).toContain('Cc: c@example.com');
    expect(headers).not.toMatch(/^Bcc:/im);
    expect(headers).toContain('Subject: Quarterly report');
    expect(headers).toContain(`Message-ID: ${composed.messageId}`);
    expect(headers).toContain('Content-Type: multipart/alternative');
    expect(text).toContain('See the attachment.');
    expect(text).toContain('<p>See the attachment.</p>');
    expect(text).not.toContain('hidden@example.com');
  });

  it('MIME-encodes a non-ASCII subject and display name', async () => {
    const composed = await composeMail({
      from: FROM,
      to: '张三 <zhangsan@example.cn>',
      subject: '季度报告',
      text: '请查收。',
    });
    const headers = extractMimeHeaders(await renderMime(composed.mail));
    expect(headers).toMatch(/Subject: =\?UTF-8\?B\?/);
    expect(headers).not.toMatch(/^Subject: 季度报告$/m);
    expect(headers).toContain('zhangsan@example.cn');
  });

  it('renders attachments and reply headers', async () => {
    const file = path.join(dir, 'report.pdf');
    await fs.writeFile(file, Buffer.from('%PDF-1.4 test payload'));

    const composed = await composeMail({
      from: FROM,
      to: 'alice@example.com',
      subject: 'Re: Quarterly report',
      text: 'reply',
      attachments: [file],
      inReplyTo: '<orig@example.com>',
      references: ['<root@example.com>', '<orig@example.com>'],
    });
    const raw = await renderMime(composed.mail);
    const text = raw.toString('utf8');
    const headers = extractMimeHeaders(raw);

    expect(headers).toContain('In-Reply-To: <orig@example.com>');
    expect(headers).toContain('References: <root@example.com> <orig@example.com>');
    expect(text).toContain('filename=report.pdf');
    expect(text).toContain('Content-Type: application/pdf');
    expect(text).toContain(Buffer.from('%PDF-1.4 test payload').toString('base64'));
    expect(composed.draft.attachments).toEqual([
      { filename: 'report.pdf', path: file, size: 21, content_type: 'application/pdf' },
    ]);
  });
});
