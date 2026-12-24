import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MailMcpError } from '../src/errors.js';
import type { ListPage, RawSummary } from '../src/mail/types.js';
import { downloadAttachment } from '../src/tools/download-attachment.js';
import { guard } from '../src/tools/guard.js';
import { listInboxMessages } from '../src/tools/list-inbox.js';
import { readMessage } from '../src/tools/read-message.js';
import { replyEmail } from '../src/tools/reply-email.js';
import { searchInbox } from '../src/tools/search-inbox.js';
import { sendEmail } from '../src/tools/send-email.js';
import { ALTERNATIVE_MESSAGE, ATTACHMENT_MESSAGE, PDF_BYTES, PLAIN_MESSAGE, TRAVERSAL_MESSAGE } from './helpers/fixtures.js';
import {
  MockReader,
  MockSender,
  TEST_PASSWORD,
  TEST_EMAIL,
  makeConfig,
  makeDeps,
  rawSummary,
  resultJson,
  resultText,
} from './helpers/mocks.js';

function headerBlock(message: string): Buffer {
  const separator = message.indexOf('\r\n\r\n');
  return Buffer.from(message.slice(0, separator + 2), 'utf8');
}

function fullMessage(message: string, uid: number): RawSummary {
  return rawSummary({
    uid,
    flags: [],
    size: Buffer.byteLength(message),
    headers: headerBlock(message),
    source: Buffer.from(message, 'utf8'),
  });
}

describe('list_inbox_messages', () => {
  it('passes paging and date filters to the reader and returns summaries', async () => {
    const reader = new MockReader({
      list: {
        total: 57,
        messages: [
          rawSummary({ uid: 9, flags: ['\\Seen'], headers: headerBlock(PLAIN_MESSAGE), size: 120 }),
          rawSummary({ uid: 8, flags: [], headers: headerBlock(PLAIN_MESSAGE), size: 110 }),
        ],
      },
    });
    const deps = makeDeps({ reader });

    const result = await listInboxMessages({ limit: 5, offset: 10, since: '2024-01-01' }, deps);
    const body = resultJson<{ messages: { uid: number; seen: boolean }[]; total: number; since: string }>(result);

    expect(reader.listCalls).toHaveLength(1);
    expect(reader.listCalls[0]!.limit).toBe(5);
    expect(reader.listCalls[0]!.offset).toBe(10);
    expect(reader.listCalls[0]!.since?.toISOString()).toBe('2024-01-01T00:00:00.000Z');
    expect(reader.closeCalls).toBe(1);

    expect(body.total).toBe(57);
    expect(body.since).toBe('01-Jan-2024');
    expect(body.messages.map((message) => message.uid)).toEqual([9, 8]);
    expect(body.messages[0]!.seen).toBe(true);
    expect(body.messages[1]!.seen).toBe(false);
  });

  it('lists without a date filter', async () => {
    const reader = new MockReader({ list: { total: 0, messages: [] } });
    const deps = makeDeps({ reader });
    const body = resultJson<{ total: number; count: number; since: string | null; messages: unknown[] }>(
      await listInboxMessages({ limit: 20, offset: 0 }, deps),
    );
    expect(reader.listCalls[0]!.since).toBeUndefined();
    expect(body).toMatchObject({ total: 0, count: 0, since: null, messages: [] });
  });

  it('rejects an invalid date before connecting', async () => {
    const deps = makeDeps();
    await expect(listInboxMessages({ limit: 20, offset: 0, since: 'last week' }, deps)).rejects.toThrow(MailMcpError);
    expect(deps.connectCalls).toBe(0);
  });

  it('closes the reader when listing fails', async () => {
    const reader = new MockReader();
    reader.list = async (): Promise<ListPage> => {
      throw new MailMcpError('IMAP_COMMAND', 'boom');
    };
    const deps = makeDeps({ reader });
    await expect(listInboxMessages({ limit: 20, offset: 0 }, deps)).rejects.toThrow('boom');
    expect(reader.closeCalls).toBe(1);
  });
});

describe('search_inbox', () => {
  it('builds the criteria and reports the query', async () => {
    const reader = new MockReader({
      search: { total: 3, messages: [rawSummary({ uid: 4, headers: headerBlock(PLAIN_MESSAGE) })] },
    });
    const deps = makeDeps({ reader });

    const result = await searchInbox(
      { from: 'alice@example.com', subject: 'Hello', keyword: 'body', since: '2024-01-01', before: '2024-02-01', limit: 10, offset: 0 },
      deps,
    );
    const body = resultJson<{ matched: number; count: number; query: { imap_search: string } }>(result);

    expect(reader.searchCalls).toHaveLength(1);
    expect(reader.searchCalls[0]!.criteria.map((criterion) => criterion.key)).toEqual(['FROM', 'SUBJECT', 'TEXT', 'SINCE', 'BEFORE']);
    expect(reader.searchCalls[0]!.limit).toBe(10);
    expect(body.matched).toBe(3);
    expect(body.count).toBe(1);
    expect(body.query.imap_search).toBe(
      'FROM "alice@example.com" SUBJECT "Hello" TEXT "body" SINCE 01-Jan-2024 BEFORE 01-Feb-2024',
    );
  });

  it('requires at least one criterion and a valid range', async () => {
    const deps = makeDeps();
    await expect(searchInbox({ limit: 20, offset: 0 }, deps)).rejects.toThrow(/at least one search criterion/);
    await expect(searchInbox({ since: '2024-02-01', before: '2024-01-01', limit: 20, offset: 0 }, deps)).rejects.toThrow(
      /since must be earlier/,
    );
    expect(deps.connectCalls).toBe(0);
  });
});

describe('read_message', () => {
  it('returns headers, text and attachments without marking the message read', async () => {
    const reader = new MockReader({}, new Map([[42, fullMessage(ATTACHMENT_MESSAGE, 42)]]));
    const deps = makeDeps({ reader });

    const result = await readMessage({ uid: 42, include_html: false, max_body_chars: 50_000 }, deps);
    const body = resultJson<{
      uid: number;
      headers: { from: string; subject: string; references: string[] };
      text: string;
      html: string | null;
      html_available: boolean;
      attachments: { index: number; filename: string }[];
      seen: boolean;
      flags: string[];
    }>(result);

    expect(reader.fetchMessageCalls).toEqual([42]);
    expect(reader.fetchHeadersCalls).toEqual([]);
    expect(body.uid).toBe(42);
    expect(body.headers.from).toBe('Carol <carol@example.com>');
    expect(body.headers.subject).toBe('Quarterly report');
    expect(body.headers.references).toEqual(['<root-000@example.com>', '<parent-001@example.com>']);
    expect(body.text).toContain('Please find the report attached.');
    expect(body.html).toBeNull();
    expect(body.html_available).toBe(false);
    expect(body.attachments.map((attachment) => attachment.filename)).toEqual(['report.pdf', 'logo.png']);
    expect(body.seen).toBe(false);
    expect(body.flags).toEqual([]);
    expect(resultText(result)).toContain('not marked as read');
  });

  it('returns the HTML body on request and truncates long bodies', async () => {
    const reader = new MockReader({}, new Map([[7, fullMessage(ALTERNATIVE_MESSAGE, 7)]]));
    const deps = makeDeps({ reader });
    const body = resultJson<{ html: string | null; html_available: boolean; text_truncated: boolean }>(
      await readMessage({ uid: 7, include_html: true, max_body_chars: 20 }, deps),
    );
    expect(body.html_available).toBe(true);
    expect(body.html).toContain('truncated');
    expect(body.text_truncated).toBe(true);
  });

  it('reports a missing message', async () => {
    const deps = makeDeps({ reader: new MockReader() });
    await expect(readMessage({ uid: 999, include_html: false, max_body_chars: 50_000 }, deps)).rejects.toMatchObject({
      code: 'MESSAGE_NOT_FOUND',
    });
  });
});

describe('download_attachment', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'generic-mail-download-'));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  function depsWith(message: string, uid: number) {
    const reader = new MockReader({}, new Map([[uid, fullMessage(message, uid)]]));
    return makeDeps({ reader, config: makeConfig({ attachmentDir: dir }) });
  }

  it('saves an attachment by index', async () => {
    const deps = depsWith(ATTACHMENT_MESSAGE, 5);
    const body = resultJson<{ saved_path: string; size: number; filename: string; attachment_index: number }>(
      await downloadAttachment({ uid: 5, attachment_index: 0, overwrite: false }, deps),
    );

    expect(body.attachment_index).toBe(0);
    expect(body.filename).toBe('report.pdf');
    expect(body.size).toBe(PDF_BYTES.length);
    expect(body.saved_path).toBe(path.join(dir, 'report.pdf'));
    expect((await fs.readFile(body.saved_path)).equals(PDF_BYTES)).toBe(true);
  });

  it('saves an attachment by filename, case-insensitively', async () => {
    const deps = depsWith(ATTACHMENT_MESSAGE, 5);
    const body = resultJson<{ saved_path: string; attachment_index: number }>(
      await downloadAttachment({ uid: 5, filename: 'REPORT.PDF', overwrite: false }, deps),
    );
    expect(body.attachment_index).toBe(0);
    expect(body.saved_path).toBe(path.join(dir, 'report.pdf'));
  });

  it('keeps hostile filenames inside the attachment directory', async () => {
    const deps = depsWith(TRAVERSAL_MESSAGE, 6);

    const first = resultJson<{ saved_path: string; filename: string; original_filename: string }>(
      await downloadAttachment({ uid: 6, attachment_index: 0, overwrite: false }, deps),
    );
    const second = resultJson<{ saved_path: string; filename: string }>(
      await downloadAttachment({ uid: 6, attachment_index: 1, overwrite: false }, deps),
    );

    expect(first.original_filename).toBe('../../../../etc/passwd');
    expect(first.filename).toBe('passwd');
    expect(first.saved_path).toBe(path.join(dir, 'passwd'));
    expect(second.filename).toBe('evil.exe');
    expect(second.saved_path).toBe(path.join(dir, 'evil.exe'));

    const entries = (await fs.readdir(dir)).sort();
    expect(entries).toEqual(['evil.exe', 'passwd']);
  });

  it('never overwrites an existing file unless asked', async () => {
    const deps = depsWith(ATTACHMENT_MESSAGE, 5);
    await downloadAttachment({ uid: 5, attachment_index: 0, overwrite: false }, deps);
    const second = resultJson<{ saved_path: string; overwritten: boolean }>(
      await downloadAttachment({ uid: 5, attachment_index: 0, overwrite: false }, deps),
    );
    expect(second.saved_path).toBe(path.join(dir, 'report (1).pdf'));
    expect(second.overwritten).toBe(false);

    const third = resultJson<{ saved_path: string; overwritten: boolean }>(
      await downloadAttachment({ uid: 5, attachment_index: 0, overwrite: true }, deps),
    );
    expect(third.saved_path).toBe(path.join(dir, 'report.pdf'));
    expect(third.overwritten).toBe(true);
  });

  it('reports unknown attachments and missing identifiers', async () => {
    const deps = depsWith(ATTACHMENT_MESSAGE, 5);
    await expect(downloadAttachment({ uid: 5, attachment_index: 9, overwrite: false }, deps)).rejects.toMatchObject({
      code: 'ATTACHMENT_NOT_FOUND',
    });
    await expect(downloadAttachment({ uid: 5, filename: 'nope.zip', overwrite: false }, deps)).rejects.toThrow(/report\.pdf/);
    await expect(downloadAttachment({ uid: 5, overwrite: false }, deps)).rejects.toThrow(/attachment_index or filename/);
    await expect(downloadAttachment({ uid: 77, attachment_index: 0, overwrite: false }, deps)).rejects.toMatchObject({
      code: 'MESSAGE_NOT_FOUND',
    });
  });
});

describe('send_email', () => {
  const draft = { to: 'alice@example.com', subject: 'Hello', text: 'Body' };

  it('refuses to send without confirm=true and never touches SMTP', async () => {
    const sender = new MockSender();
    const deps = makeDeps({ sender });
    await expect(sendEmail({ ...draft, dry_run: false, confirm: false, include_raw_mime: false }, deps)).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED',
    });
    expect(sender.sent).toEqual([]);
    expect(deps.senderCalls).toBe(0);
    expect(deps.connectCalls).toBe(0);
  });

  it('returns the composed draft for dry_run without sending', async () => {
    const sender = new MockSender();
    const deps = makeDeps({ sender });

    const result = await sendEmail(
      {
        to: 'Alice <alice@example.com>',
        cc: 'c@example.com',
        bcc: 'hidden@example.com',
        subject: 'Hello',
        text: 'Body',
        dry_run: true,
        confirm: false,
        include_raw_mime: false,
      },
      deps,
    );
    const body = resultJson<{
      dry_run: boolean;
      sent: boolean;
      message_id: string;
      draft: { to: string[]; cc: string[]; bcc: string[]; subject: string; text: string };
      mime_headers: string;
      raw_mime_size: number;
      raw_mime?: string;
      note: string;
    }>(result);

    expect(sender.sent).toEqual([]);
    expect(deps.senderCalls).toBe(0);
    expect(body.dry_run).toBe(true);
    expect(body.sent).toBe(false);
    expect(body.message_id).toMatch(/@163\.com>$/);
    expect(body.draft).toMatchObject({
      from: TEST_EMAIL,
      to: ['Alice <alice@example.com>'],
      cc: ['c@example.com'],
      bcc: ['hidden@example.com'],
      subject: 'Hello',
      text: 'Body',
    });
    expect(body.mime_headers).toContain('Subject: Hello');
    expect(body.mime_headers).not.toMatch(/^Bcc:/im);
    expect(body.raw_mime_size).toBeGreaterThan(0);
    expect(body.raw_mime).toBeUndefined();
    expect(body.note).toContain('Nothing was sent');
  });

  it('can include the raw MIME in a dry run and still does not send with confirm=true', async () => {
    const sender = new MockSender();
    const deps = makeDeps({ sender });
    const body = resultJson<{ sent: boolean; raw_mime: string }>(
      await sendEmail({ ...draft, dry_run: true, confirm: true, include_raw_mime: true }, deps),
    );
    expect(body.sent).toBe(false);
    expect(body.raw_mime).toContain('Subject: Hello');
    expect(sender.sent).toEqual([]);
  });

  it('sends through the sender only with confirm=true', async () => {
    const sender = new MockSender();
    const deps = makeDeps({ sender });

    const body = resultJson<{ sent: boolean; message_id: string; accepted: string[]; draft: { from: string } }>(
      await sendEmail({ ...draft, dry_run: false, confirm: true, include_raw_mime: false }, deps),
    );

    expect(deps.senderCalls).toBe(1);
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]).toMatchObject({ from: TEST_EMAIL, subject: 'Hello', text: 'Body' });
    expect(body.sent).toBe(true);
    expect(body.accepted).toEqual(['mock@example.com']);
    expect(body.draft.from).toBe(TEST_EMAIL);
  });

  it('shows the configured display name in the draft', async () => {
    const deps = makeDeps({ sender: new MockSender(), config: makeConfig({ fromName: 'Test User' }) });
    const body = resultJson<{ draft: { from: string } }>(
      await sendEmail({ ...draft, dry_run: true, confirm: false, include_raw_mime: false }, deps),
    );
    expect(body.draft.from).toBe(`Test User <${TEST_EMAIL}>`);
  });

  it('refuses to send when the login is not an email address', async () => {
    const sender = new MockSender();
    const deps = makeDeps({ sender, config: makeConfig({ email: 'plainuser', fromAddress: null }) });

    await expect(sendEmail({ ...draft, dry_run: false, confirm: true, include_raw_mime: false }, deps)).rejects.toMatchObject({
      code: 'CONFIG',
    });
    expect(sender.sent).toEqual([]);
    expect(deps.senderCalls).toBe(0);
  });

  it('validates the draft before connecting to SMTP', async () => {
    const sender = new MockSender();
    const deps = makeDeps({ sender });

    await expect(
      sendEmail({ to: 'not-an-address', subject: 's', text: 't', dry_run: false, confirm: true, include_raw_mime: false }, deps),
    ).rejects.toThrow(/invalid email address/);
    await expect(
      sendEmail({ ...draft, attachments: ['/nonexistent/file.txt'], dry_run: false, confirm: true, include_raw_mime: false }, deps),
    ).rejects.toThrow(/not found/);
    expect(sender.sent).toEqual([]);
    expect(deps.senderCalls).toBe(0);
  });

  it('propagates a sender failure', async () => {
    const sender = new MockSender(new MailMcpError('SMTP_AUTH', 'SMTP login was rejected'));
    const deps = makeDeps({ sender });
    await expect(sendEmail({ ...draft, dry_run: false, confirm: true, include_raw_mime: false }, deps)).rejects.toMatchObject({
      code: 'SMTP_AUTH',
    });
  });
});

describe('reply_email', () => {
  const flags = { dry_run: true, confirm: false, include_raw_mime: false };

  it('requires confirmation before connecting to the mailbox', async () => {
    const deps = makeDeps();
    await expect(
      replyEmail({ uid: 1, text: 'reply', reply_all: false, dry_run: false, confirm: false, include_raw_mime: false }, deps),
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
    expect(deps.connectCalls).toBe(0);
  });

  it('composes a reply with Re:, In-Reply-To and References', async () => {
    const reader = new MockReader({}, new Map([[3, fullMessage(PLAIN_MESSAGE, 3)]]));
    const sender = new MockSender();
    const deps = makeDeps({ reader, sender });

    const body = resultJson<{
      sent: boolean;
      draft: { to: string[]; subject: string; in_reply_to: string; references: string[] };
      mime_headers: string;
      original: { uid: number; subject: string; from: string };
      warnings: string[];
    }>(await replyEmail({ uid: 3, text: 'Thanks!', reply_all: false, ...flags }, deps));

    expect(reader.fetchHeadersCalls).toEqual([3]);
    expect(reader.fetchMessageCalls).toEqual([]);
    expect(sender.sent).toEqual([]);
    expect(body.sent).toBe(false);
    expect(body.draft.to).toEqual(['Alice Example <alice@example.com>']);
    expect(body.draft.subject).toBe('Re: Hello from Alice');
    expect(body.draft.in_reply_to).toBe('<plain-001@example.com>');
    expect(body.draft.references).toEqual(['<plain-001@example.com>']);
    expect(body.mime_headers).toContain('In-Reply-To: <plain-001@example.com>');
    expect(body.mime_headers).toContain('References: <plain-001@example.com>');
    expect(body.original).toEqual({ uid: 3, subject: 'Hello from Alice', from: 'Alice Example <alice@example.com>', message_id: '<plain-001@example.com>' });
    expect(body.warnings).toEqual([]);
  });

  it('sends the reply through the sender with confirm=true', async () => {
    const reader = new MockReader({}, new Map([[3, fullMessage(PLAIN_MESSAGE, 3)]]));
    const sender = new MockSender();
    const deps = makeDeps({ reader, sender });

    const body = resultJson<{ sent: boolean }>(
      await replyEmail({ uid: 3, text: 'Thanks!', reply_all: false, dry_run: false, confirm: true, include_raw_mime: false }, deps),
    );

    expect(body.sent).toBe(true);
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]!.subject).toBe('Re: Hello from Alice');
    expect(sender.sent[0]!.headers).toEqual({ 'In-Reply-To': '<plain-001@example.com>', References: '<plain-001@example.com>' });
  });

  it('reports a missing original message', async () => {
    const deps = makeDeps({ reader: new MockReader() });
    await expect(replyEmail({ uid: 404, text: 'x', reply_all: false, ...flags }, deps)).rejects.toMatchObject({
      code: 'MESSAGE_NOT_FOUND',
    });
  });
});

describe('guard', () => {
  it('turns thrown errors into error results and redacts secrets', async () => {
    const deps = makeDeps({ secrets: [TEST_PASSWORD] });
    const guarded = guard(deps, 'demo_tool', async () => {
      throw new Error(`login failed for ${TEST_EMAIL} with code ${TEST_PASSWORD}`);
    });

    const result = await guarded({});
    const text = resultText(result);

    expect(result.isError).toBe(true);
    expect(text).toContain('[REDACTED]');
    expect(text).not.toContain(TEST_PASSWORD);
    expect(deps.logs).toHaveLength(1);
    expect(deps.logs[0]).toContain('demo_tool failed');
    expect(deps.logs[0]).not.toContain(TEST_PASSWORD);
  });

  it('passes successful results through', async () => {
    const deps = makeDeps();
    const guarded = guard(deps, 'demo_tool', async () => ({ content: [{ type: 'text' as const, text: 'ok' }] }));
    expect(resultText(await guarded({}))).toBe('ok');
    expect(deps.logs).toEqual([]);
  });
});
