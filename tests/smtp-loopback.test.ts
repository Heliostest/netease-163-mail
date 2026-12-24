import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SmtpMailSender, buildSmtpTransportOptions, mapSmtpError } from '../src/smtp/sender.js';
import type { ToolDeps } from '../src/tools/common.js';
import { replyEmail } from '../src/tools/reply-email.js';
import { sendEmail } from '../src/tools/send-email.js';
import { FakeSmtpServer } from './helpers/fake-smtp-server.js';
import { PLAIN_MESSAGE } from './helpers/fixtures.js';
import { MockReader, TEST_PASSWORD, TEST_EMAIL, makeConfig, makeDeps, rawSummary, resultJson } from './helpers/mocks.js';

const sinks: FakeSmtpServer[] = [];
const tempDirs: string[] = [];

async function startSink(pass: string = TEST_PASSWORD): Promise<FakeSmtpServer> {
  const sink = await FakeSmtpServer.start({ user: TEST_EMAIL, pass });
  sinks.push(sink);
  return sink;
}

function loopbackConfig(sink: FakeSmtpServer) {
  const config = makeConfig({ smtp: { host: '127.0.0.1', port: sink.port, secure: true } });
  if (config.smtp.host !== '127.0.0.1') {
    throw new Error('The SMTP tests must only ever talk to the loopback sink');
  }
  return config;
}

function loopbackDeps(sink: FakeSmtpServer, reader = new MockReader()): ToolDeps {
  const base = makeDeps({ reader, config: loopbackConfig(sink) });
  return {
    ...base,
    createSender: (config) => SmtpMailSender.fromConfig(config, { tls: { rejectUnauthorized: false } }),
  };
}

async function closedPort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as net.AddressInfo).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

afterEach(async () => {
  while (sinks.length > 0) {
    await sinks.pop()!.stop();
  }
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('SMTP delivery against a loopback sink', () => {
  it('delivers a confirmed email with envelope recipients and no Bcc header', async () => {
    const sink = await startSink();
    const deps = loopbackDeps(sink);

    const body = resultJson<{ sent: boolean; accepted: string[]; rejected: string[]; message_id: string }>(
      await sendEmail(
        {
          to: 'Alice <alice@example.com>',
          cc: 'c@example.com',
          bcc: 'hidden@example.com',
          subject: 'Hello from the loopback sink',
          text: 'Plain body line.',
          html: '<p>HTML body line.</p>',
          dry_run: false,
          confirm: true,
          include_raw_mime: false,
        },
        deps,
      ),
    );

    expect(body.sent).toBe(true);
    expect(body.accepted).toEqual(['alice@example.com', 'c@example.com', 'hidden@example.com']);
    expect(body.rejected).toEqual([]);
    expect(body.message_id).toMatch(/@163\.com>$/);

    expect(sink.connectionCount).toBe(1);
    expect(sink.authAttempts).toEqual([{ mechanism: 'PLAIN', user: TEST_EMAIL, pass: TEST_PASSWORD }]);
    expect(sink.messages).toHaveLength(1);

    const captured = sink.messages[0]!;
    expect(captured.mailFrom).toBe(TEST_EMAIL);
    expect(captured.rcptTo).toEqual(['alice@example.com', 'c@example.com', 'hidden@example.com']);
    expect(captured.data).toContain(`From: ${TEST_EMAIL}`);
    expect(captured.data).toContain('To: Alice <alice@example.com>');
    expect(captured.data).toContain('Cc: c@example.com');
    expect(captured.data).not.toMatch(/^Bcc:/im);
    expect(captured.data).not.toContain('hidden@example.com');
    expect(captured.data).toContain('Subject: Hello from the loopback sink');
    expect(captured.data).toContain(`Message-ID: ${body.message_id}`);
    expect(captured.data).toContain('Plain body line.');
    expect(captured.data).toContain('<p>HTML body line.</p>');
  });

  it('sends the configured display name in the From header', async () => {
    const sink = await startSink();
    const deps = loopbackDeps(sink);
    deps.getConfig = () => ({ ...loopbackConfig(sink), fromName: 'Test User' });

    const body = resultJson<{ sent: boolean; draft: { from: string } }>(
      await sendEmail(
        { to: 'alice@example.com', subject: 'Named sender', text: 'Body', dry_run: false, confirm: true, include_raw_mime: false },
        deps,
      ),
    );

    expect(body.sent).toBe(true);
    expect(body.draft.from).toBe(`Test User <${TEST_EMAIL}>`);
    expect(sink.messages[0]!.data).toContain(`From: Test User <${TEST_EMAIL}>`);
  });

  it('delivers attachments', async () => {
    const sink = await startSink();
    const deps = loopbackDeps(sink);
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'generic-mail-smtp-'));
    tempDirs.push(dir);
    const file = path.join(dir, 'notes.txt');
    await fs.writeFile(file, 'attached file content');

    const body = resultJson<{ sent: boolean }>(
      await sendEmail(
        {
          to: 'alice@example.com',
          subject: 'With attachment',
          text: 'See attached.',
          attachments: [file],
          dry_run: false,
          confirm: true,
          include_raw_mime: false,
        },
        deps,
      ),
    );

    expect(body.sent).toBe(true);
    const captured = sink.messages[0]!;
    expect(captured.data).toContain('filename=notes.txt');
    expect(captured.data).toContain('Content-Type: text/plain; name=notes.txt');
    expect(captured.data).toContain(Buffer.from('attached file content').toString('base64'));
  });

  it('delivers a reply with In-Reply-To, References and a Re: subject', async () => {
    const sink = await startSink();
    const original = rawSummary({
      uid: 3,
      headers: Buffer.from(PLAIN_MESSAGE.split('\r\n\r\n')[0]!, 'utf8'),
    });
    const deps = loopbackDeps(sink, new MockReader({}, new Map([[3, original]])));

    const body = resultJson<{ sent: boolean }>(
      await replyEmail({ uid: 3, text: 'Thanks!', reply_all: false, dry_run: false, confirm: true, include_raw_mime: false }, deps),
    );

    expect(body.sent).toBe(true);
    const captured = sink.messages[0]!;
    expect(captured.rcptTo).toEqual(['alice@example.com']);
    expect(captured.data).toContain('Subject: Re: Hello from Alice');
    expect(captured.data).toContain('In-Reply-To: <plain-001@example.com>');
    expect(captured.data).toContain('References: <plain-001@example.com>');
    expect(captured.data).toContain('Thanks!');
  });

  it('never opens a connection for dry_run or for an unconfirmed send', async () => {
    const sink = await startSink();
    const deps = loopbackDeps(sink);
    const draft = { to: 'alice@example.com', subject: 'Hello', text: 'Body' };

    const dry = resultJson<{ sent: boolean; dry_run: boolean }>(
      await sendEmail({ ...draft, dry_run: true, confirm: true, include_raw_mime: false }, deps),
    );
    expect(dry).toMatchObject({ sent: false, dry_run: true });

    await expect(sendEmail({ ...draft, dry_run: false, confirm: false, include_raw_mime: false }, deps)).rejects.toMatchObject({
      code: 'CONFIRMATION_REQUIRED',
    });

    expect(sink.connectionCount).toBe(0);
    expect(sink.messages).toEqual([]);
  });

  it('reports rejected credentials clearly', async () => {
    const sink = await startSink('a-different-code');
    const deps = loopbackDeps(sink);

    await expect(
      sendEmail({ to: 'alice@example.com', subject: 'Hello', text: 'Body', dry_run: false, confirm: true, include_raw_mime: false }, deps),
    ).rejects.toMatchObject({ code: 'SMTP_AUTH' });

    expect(sink.authAttempts).toHaveLength(1);
    expect(sink.messages).toEqual([]);
  });

  it('reports a refused connection clearly', async () => {
    const port = await closedPort();
    const config = makeConfig({ smtp: { host: '127.0.0.1', port, secure: false } });
    const sender = SmtpMailSender.fromConfig(config, { tls: { rejectUnauthorized: false } });
    await expect(sender.send({ from: TEST_EMAIL, to: 'a@example.com', subject: 's', text: 't' })).rejects.toMatchObject({
      code: 'SMTP_CONNECTION',
    });
  });
});

describe('buildSmtpTransportOptions', () => {
  it('uses implicit TLS on port 465 and STARTTLS elsewhere', () => {
    const secure = buildSmtpTransportOptions(makeConfig({ smtp: { host: 'smtp.163.com', port: 465, secure: true } }));
    expect(secure).toMatchObject({
      host: 'smtp.163.com',
      port: 465,
      secure: true,
      requireTLS: false,
      auth: { user: TEST_EMAIL, pass: TEST_PASSWORD },
    });

    const starttls = buildSmtpTransportOptions(makeConfig({ smtp: { host: 'smtp.163.com', port: 587, secure: false } }));
    expect(starttls).toMatchObject({ port: 587, secure: false, requireTLS: true });
  });
});

describe('mapSmtpError', () => {
  const endpoint = { host: 'smtp.163.com', port: 465, secure: true };

  it('maps authentication, connection and generic failures', () => {
    expect(mapSmtpError({ code: 'EAUTH', responseCode: 535, message: 'Invalid login' }, endpoint).code).toBe('SMTP_AUTH');
    expect(mapSmtpError({ code: 'ECONNECTION', message: 'Connection timeout' }, endpoint).code).toBe('SMTP_CONNECTION');
    expect(mapSmtpError({ message: 'self-signed certificate' }, endpoint).code).toBe('SMTP_CONNECTION');
    expect(mapSmtpError({ message: 'Message failed: 552 too large' }, endpoint).code).toBe('SMTP_SEND');
  });

  it('never includes the password in a mapped message', () => {
    const mapped = mapSmtpError({ code: 'EAUTH', responseCode: 535, message: `Invalid login for ${TEST_PASSWORD}` }, endpoint);
    expect(mapped.message).not.toContain(TEST_PASSWORD);
    expect(mapped.message).toContain('客户端授权码');
  });
});
