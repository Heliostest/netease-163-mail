import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { IMAP_ID_FIELDS, ImapInboxReader, buildImapClientOptions, mapImapError } from '../src/imap/inbox-reader.js';
import { parseHeaderBlock } from '../src/mail/headers.js';
import { parseMessage } from '../src/mail/message.js';
import { buildSearchCriteria } from '../src/mail/search.js';
import { parseSummary } from '../src/mail/summary.js';
import { FakeImapServer, type FakeImapOptions, type FakeMessage } from './helpers/fake-imap-server.js';
import {
  ALTERNATIVE_BODY_STRUCTURE,
  ALTERNATIVE_MESSAGE,
  ATTACHMENT_BODY_STRUCTURE,
  ATTACHMENT_MESSAGE,
  CHINESE_MESSAGE,
  PLAIN_MESSAGE,
} from './helpers/fixtures.js';
import { TEST_EMAIL, TEST_PASSWORD, makeConfig } from './helpers/mocks.js';

const MESSAGES: FakeMessage[] = [
  { uid: 101, flags: ['\\Seen'], internalDate: '15-Jan-2024 09:30:00 +0800', raw: PLAIN_MESSAGE },
  { uid: 102, flags: [], internalDate: '16-Jan-2024 14:05:00 +0800', raw: CHINESE_MESSAGE },
  {
    uid: 103,
    flags: [],
    internalDate: '18-Jan-2024 18:45:00 +0800',
    raw: ALTERNATIVE_MESSAGE,
    bodyStructure: ALTERNATIVE_BODY_STRUCTURE,
  },
  {
    uid: 104,
    flags: ['\\Flagged'],
    internalDate: '19-Jan-2024 11:20:00 +0800',
    raw: ATTACHMENT_MESSAGE,
    bodyStructure: ATTACHMENT_BODY_STRUCTURE,
  },
];

const servers: FakeImapServer[] = [];
const readers: ImapInboxReader[] = [];

/** The fake server uses a self-signed certificate, so the test client accepts it explicitly. */
const TEST_TLS_OVERRIDES = { tls: { rejectUnauthorized: false } } as const;

async function startServer(options: FakeImapOptions = {}): Promise<FakeImapServer> {
  const server = await FakeImapServer.start({ messages: MESSAGES, ...options });
  servers.push(server);
  return server;
}

async function connect(server: FakeImapServer): Promise<ImapInboxReader> {
  const reader = await ImapInboxReader.connect(makeConfig({ imap: { host: '127.0.0.1', port: server.port, secure: false } }), {
    ...TEST_TLS_OVERRIDES,
  });
  readers.push(reader);
  return reader;
}

function uidCommands(server: FakeImapServer, name: string): string[][] {
  return server.commands.filter((command) => command.name === 'UID' && command.args[0] === name).map((command) => command.args);
}

async function closedPort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as net.AddressInfo).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

afterEach(async () => {
  while (readers.length > 0) {
    await readers.pop()!.close();
  }
  while (servers.length > 0) {
    await servers.pop()!.stop();
  }
});

describe('ImapInboxReader against a scripted IMAP server', () => {
  it('logs in with the password, sends ID after login and opens INBOX read-only', async () => {
    const server = await startServer();
    const reader = await connect(server);
    await reader.list({ limit: 1, offset: 0 });
    await reader.close();

    const names = server.commandNames();
    expect(server.loginCredentials).toEqual({ user: TEST_EMAIL, pass: TEST_PASSWORD });
    expect(names).toContain('LOGIN');
    expect(names).toContain('ID');
    expect(names).toContain('EXAMINE');
    expect(names).toContain('LOGOUT');
    expect(names).not.toContain('SELECT');
    expect(names).not.toContain('STORE');

    const loginIndex = names.indexOf('LOGIN');
    const lastIdIndex = names.lastIndexOf('ID');
    expect(lastIdIndex).toBeGreaterThan(loginIndex);

    const id = server.idCommands.at(-1)!;
    expect(id).toMatchObject({
      name: IMAP_ID_FIELDS.name,
      version: IMAP_ID_FIELDS.version,
      vendor: IMAP_ID_FIELDS.vendor,
      contact: IMAP_ID_FIELDS.contact,
    });

    const examine = server.findCommands('EXAMINE');
    expect(examine).toHaveLength(1);
    expect(examine[0]!.args[0]).toBe('INBOX');
  });

  it('upgrades a cleartext port with STARTTLS before it logs in', async () => {
    const server = await startServer();
    const reader = await connect(server);
    await reader.close();

    const names = server.commandNames();
    expect(names).toContain('STARTTLS');
    expect(names.indexOf('STARTTLS')).toBeLessThan(names.indexOf('LOGIN'));
    expect(server.startTlsUpgrades).toBe(1);
  });

  it('refuses to send credentials when the server does not offer STARTTLS', async () => {
    const server = await startServer({ startTls: false });

    await expect(connect(server)).rejects.toMatchObject({ code: 'IMAP_CONNECTION' });

    expect(server.commandNames()).not.toContain('LOGIN');
    expect(server.loginCredentials).toBeNull();
    try {
      await connect(server);
      expect.unreachable('expected a TLS error');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain('STARTTLS');
      expect(message).toContain('MAIL_IMAP_TLS');
      expect(message).not.toContain(TEST_PASSWORD);
    }
  });

  it('never marks messages as seen: every fetch uses BODY.PEEK and nothing is stored', async () => {
    const server = await startServer();
    const reader = await connect(server);

    await reader.list({ limit: 2, offset: 0 });
    await reader.fetchMessage(104);
    await reader.fetchHeaders(101);

    const fetches = [...server.findCommands('FETCH').map((command) => command.args), ...uidCommands(server, 'FETCH')];
    expect(fetches.length).toBeGreaterThanOrEqual(4);
    for (const fetch of fetches) {
      expect(fetch.join(' ')).not.toMatch(/\bBODY\[/);
    }
    expect(fetches.some((fetch) => fetch.join(' ').includes('BODY.PEEK[HEADER.FIELDS'))).toBe(true);
    expect(fetches.some((fetch) => fetch.join(' ').includes('BODY.PEEK[]'))).toBe(true);
    expect(fetches.some((fetch) => fetch.join(' ').includes('BODY.PEEK[HEADER]'))).toBe(true);
    expect(server.commandNames()).not.toContain('STORE');
    expect(server.commandNames()).not.toContain('SELECT');
  });

  it('lists the newest messages first and pages by sequence numbers', async () => {
    const server = await startServer();
    const reader = await connect(server);

    const first = await reader.list({ limit: 2, offset: 0 });
    expect(first.total).toBe(4);
    expect(first.messages.map((message) => message.uid)).toEqual([104, 103]);
    expect(server.findCommands('FETCH')[0]!.args[0]).toBe('3:4');

    const second = await reader.list({ limit: 2, offset: 2 });
    expect(second.messages.map((message) => message.uid)).toEqual([102, 101]);
    expect(server.findCommands('FETCH')[1]!.args[0]).toBe('1:2');

    const beyond = await reader.list({ limit: 2, offset: 10 });
    expect(beyond).toEqual({ total: 4, messages: [] });

    const summaries = await Promise.all(first.messages.map(parseSummary));
    expect(summaries[0]).toMatchObject({ uid: 104, subject: 'Quarterly report', has_attachments: true, seen: false });
    expect(summaries[1]).toMatchObject({ uid: 103, subject: 'Alternative parts', has_attachments: false, seen: false });
    expect(summaries[0]!.internal_date).toBe('2024-01-19T03:20:00.000Z');
    expect(summaries[0]!.size).toBe(Buffer.byteLength(ATTACHMENT_MESSAGE));
  });

  it('lists messages since a date with UID SEARCH SINCE', async () => {
    const server = await startServer();
    const reader = await connect(server);

    const page = await reader.list({ limit: 10, offset: 0, since: new Date(Date.UTC(2024, 0, 18)) });

    expect(page.total).toBe(2);
    expect(page.messages.map((message) => message.uid)).toEqual([104, 103]);
    expect(uidCommands(server, 'SEARCH')[0]).toEqual(['SEARCH', 'SINCE', '18-Jan-2024']);
    expect(uidCommands(server, 'FETCH')[0]![1]).toBe('103,104');
  });

  it('searches with combined criteria', async () => {
    const server = await startServer();
    const reader = await connect(server);

    const criteria = buildSearchCriteria({ from: 'alice@example.com', since: '2024-01-01', before: '2024-01-16' });
    const page = await reader.search(criteria, { limit: 10, offset: 0 });

    expect(page.total).toBe(1);
    expect(page.messages.map((message) => message.uid)).toEqual([101]);
    expect(uidCommands(server, 'SEARCH')[0]).toEqual([
      'SEARCH',
      'FROM',
      'alice@example.com',
      'SINCE',
      '01-Jan-2024',
      'BEFORE',
      '16-Jan-2024',
    ]);
    expect(uidCommands(server, 'FETCH')[0]![1]).toBe('101');

    const summary = await parseSummary(page.messages[0]!);
    expect(summary).toMatchObject({ uid: 101, from: 'Alice Example <alice@example.com>', seen: true, has_attachments: false });
  });

  it('searches a Chinese subject with CHARSET UTF-8 and a literal', async () => {
    const server = await startServer();
    const reader = await connect(server);

    const page = await reader.search(buildSearchCriteria({ subject: '季度报告' }), { limit: 10, offset: 0 });

    expect(page.messages.map((message) => message.uid)).toEqual([102]);
    expect(uidCommands(server, 'SEARCH')[0]).toEqual(['SEARCH', 'CHARSET', 'UTF-8', 'SUBJECT', '季度报告']);
  });

  it('pages search results from the newest match', async () => {
    const server = await startServer();
    const reader = await connect(server);
    const criteria = buildSearchCriteria({ keyword: 'tester@163.com' });

    const newest = await reader.search(criteria, { limit: 1, offset: 0 });
    const next = await reader.search(criteria, { limit: 1, offset: 1 });
    const last = await reader.search(criteria, { limit: 1, offset: 3 });
    const beyond = await reader.search(criteria, { limit: 1, offset: 4 });

    expect(newest.total).toBe(4);
    expect(newest.messages.map((message) => message.uid)).toEqual([104]);
    expect(next.messages.map((message) => message.uid)).toEqual([103]);
    expect(last.messages.map((message) => message.uid)).toEqual([101]);
    expect(beyond).toEqual({ total: 4, messages: [] });
  });

  it('reports a refused search instead of pretending nothing matched', async () => {
    const server = await startServer({ searchRefuse: 'SEARCH not supported' });
    const reader = await connect(server);
    await expect(reader.search(buildSearchCriteria({ from: 'a@b.com' }), { limit: 10, offset: 0 })).rejects.toMatchObject({
      code: 'IMAP_COMMAND',
    });
  });

  it('fetches a full message with BODY.PEEK[] and parses it', async () => {
    const server = await startServer();
    const reader = await connect(server);

    const raw = await reader.fetchMessage(104);
    expect(raw).not.toBeNull();
    expect(raw!.source!.toString('utf8')).toBe(ATTACHMENT_MESSAGE);
    expect(raw!.flags).toEqual(['\\Flagged']);
    expect(uidCommands(server, 'FETCH').at(-1)!.join(' ')).toContain('BODY.PEEK[]');

    const parsed = await parseMessage(raw!.source!);
    expect(parsed.headers.subject).toBe('Quarterly report');
    expect(parsed.text).toContain('Please find the report attached.');
    expect(parsed.attachments.map((attachment) => attachment.filename)).toEqual(['report.pdf', 'logo.png']);

    expect(await reader.fetchMessage(999)).toBeNull();
  });

  it('fetches only the header block for replies', async () => {
    const server = await startServer();
    const reader = await connect(server);

    const raw = await reader.fetchHeaders(101);
    expect(raw).not.toBeNull();
    expect(raw!.source).toBeUndefined();
    expect(raw!.headers!.toString('utf8')).toContain('Subject: Hello from Alice');
    expect(raw!.headers!.toString('utf8')).not.toContain('This is the plain text body.');
    expect(uidCommands(server, 'FETCH').at(-1)!.join(' ')).toContain('BODY.PEEK[HEADER]');

    const headers = await parseHeaderBlock(raw!.headers!);
    expect(headers.message_id).toBe('<plain-001@example.com>');
    expect(await reader.fetchHeaders(999)).toBeNull();
  });

  it('omits the ID command when the server does not advertise ID', async () => {
    const server = await startServer({ capabilities: ['IMAP4rev1', 'NAMESPACE', 'STARTTLS'] });
    const reader = await connect(server);
    const page = await reader.list({ limit: 1, offset: 0 });

    expect(page.messages.map((message) => message.uid)).toEqual([104]);
    expect(server.commandNames()).not.toContain('ID');
  });

  it('explains an "Unsafe Login" rejection generically', async () => {
    const server = await startServer({ requireId: true, idResponse: 'refuse' });
    const reader = await connect(server);

    await expect(reader.list({ limit: 1, offset: 0 })).rejects.toMatchObject({ code: 'UNSAFE_LOGIN' });
    await expect(reader.fetchMessage(101)).rejects.toMatchObject({ code: 'UNSAFE_LOGIN' });

    try {
      await reader.list({ limit: 1, offset: 0 });
      expect.unreachable('expected an Unsafe Login error');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain('Unsafe Login');
      expect(message).toContain('IMAP ID');
      expect(message).toContain('客户端授权码');
      expect(message).not.toContain(TEST_PASSWORD);
    }
  });

  it('explains a rejected login', async () => {
    const server = await startServer({ login: { status: 'NO', text: 'AUTHENTICATIONFAILED Invalid credentials' } });
    await expect(connect(server)).rejects.toMatchObject({ code: 'IMAP_AUTH' });

    try {
      await connect(server);
      expect.unreachable('expected an authentication error');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain('客户端授权码');
      expect(message).toContain('MAIL_PASSWORD');
      expect(message).not.toContain(TEST_PASSWORD);
    }
  });

  it('explains a refused connection', async () => {
    const port = await closedPort();
    await expect(
      ImapInboxReader.connect(makeConfig({ imap: { host: '127.0.0.1', port, secure: false } }), { ...TEST_TLS_OVERRIDES }),
    ).rejects.toMatchObject({ code: 'IMAP_CONNECTION' });
  });

  it('closes the connection only once', async () => {
    const server = await startServer();
    const reader = await connect(server);
    await reader.close();
    await reader.close();
    expect(server.findCommands('LOGOUT')).toHaveLength(1);
  });
});

describe('buildImapClientOptions', () => {
  it('disables library logging and keeps the session conservative', () => {
    const options = buildImapClientOptions({ host: 'imap.163.com', port: 993, secure: true }, 'name@163.com', 'code1234');
    expect(options).toMatchObject({
      host: 'imap.163.com',
      port: 993,
      secure: true,
      auth: { user: 'name@163.com', pass: 'code1234' },
      logger: false,
      disableCompression: true,
      disableAutoEnable: true,
      disableAutoIdle: true,
      doSTARTTLS: false,
    });
    expect(options.clientInfo).toMatchObject({ name: IMAP_ID_FIELDS.name, version: IMAP_ID_FIELDS.version });
  });

  it('requires STARTTLS whenever the connection is not implicit TLS', () => {
    const options = buildImapClientOptions({ host: 'imap.example.test', port: 143, secure: false }, 'name@example.test', 'code1234');
    expect(options).toMatchObject({ secure: false, doSTARTTLS: true });
  });

  it('accepts explicit overrides', () => {
    const options = buildImapClientOptions({ host: '127.0.0.1', port: 143, secure: false }, 'name@example.test', 'code1234', {
      tls: { rejectUnauthorized: false },
    });
    expect(options.tls).toEqual({ rejectUnauthorized: false });
  });
});

describe('mapImapError', () => {
  const endpoint = { host: 'imap.163.com', port: 993, secure: true };

  it('maps server and network failures to clear errors', () => {
    expect(mapImapError({ responseText: 'NO Unsafe Login. Please contact kefu@188.com' }, endpoint).code).toBe('UNSAFE_LOGIN');
    expect(mapImapError({ message: '登录失败', authenticationFailed: true }, endpoint).code).toBe('IMAP_AUTH');
    expect(mapImapError({ code: 'ETIMEDOUT' }, endpoint).code).toBe('IMAP_CONNECTION');
    expect(mapImapError({ code: 'GREETING_TIMEOUT' }, endpoint).code).toBe('IMAP_TIMEOUT');
    expect(mapImapError({ message: 'self-signed certificate in chain' }, endpoint).code).toBe('IMAP_CONNECTION');
    expect(mapImapError({ code: 'NoConnection' }, endpoint).code).toBe('IMAP_CONNECTION');
    expect(mapImapError({ message: 'Server does not support STARTTLS', tlsFailed: true }, endpoint).code).toBe('IMAP_CONNECTION');
    expect(mapImapError({ responseText: 'NO [SERVERBUG] something' }, endpoint).code).toBe('IMAP_COMMAND');
  });

  it('passes MailMcpError through and never leaks the command line', () => {
    const original = mapImapError({ responseText: 'x' }, endpoint);
    expect(mapImapError(original, endpoint)).toBe(original);

    const mapped = mapImapError(
      { message: 'Command failed', responseText: 'NO mailbox is locked', executedCommand: 'A1 LOGIN user secret' },
      endpoint,
    );
    expect(mapped.message).toContain('mailbox is locked');
    expect(mapped.message).not.toContain('secret');
  });
});
