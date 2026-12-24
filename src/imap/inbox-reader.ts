import { ImapFlow, type FetchMessageObject, type ImapFlowOptions, type SearchObject } from 'imapflow';
import { ENV_VARS, type EndpointConfig, type MailConfig } from '../config.js';
import { MailMcpError } from '../errors.js';
import { toImapflowQuery, type SearchCriterion } from '../mail/search.js';
import type { InboxReader, ListPage, RawSummary } from '../mail/types.js';
import { withTimeout } from '../util/timeout.js';
import { SERVER_NAME, SERVER_VERSION } from '../version.js';

export const INBOX_PATH = 'INBOX';
export const MAX_MESSAGE_BYTES = 64 * 1024 * 1024;
export const SUMMARY_HEADERS = ['from', 'to', 'cc', 'subject', 'date', 'message-id'];
export const LOGOUT_TIMEOUT_MS = 5_000;

export const IMAP_ID_FIELDS = {
  name: SERVER_NAME,
  version: SERVER_VERSION,
  vendor: SERVER_NAME,
  contact: `${SERVER_NAME}@localhost`,
  'support-url': false,
  os: false,
  'os-version': false,
} as const;

const UNSAFE_LOGIN = /unsafe\s*login|不安全登录/i;
const AUTH_FAILURE = /authentication\s*failed|invalid credentials|login failed|登录失败|密码错误|授权码/i;
const TLS_FAILURE = /certificate|self[- ]signed|unable to verify/i;
const STARTTLS_FAILURE = /starttls/i;
const NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'ETIMEDOUT',
]);
const TIMEOUT_CODES = new Set(['CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT', 'ETIMEOUT']);

type ImapErrorShape = {
  name?: string;
  message?: string;
  code?: string;
  responseText?: string;
  response?: unknown;
  authenticationFailed?: boolean;
  tlsFailed?: boolean;
};

type InternalRunner = {
  run?: (command: string, ...args: unknown[]) => Promise<unknown>;
};

export function buildImapClientOptions(
  endpoint: EndpointConfig,
  user: string,
  password: string,
  overrides: Partial<ImapFlowOptions> = {},
): ImapFlowOptions {
  return {
    host: endpoint.host,
    port: endpoint.port,
    secure: endpoint.secure,
    auth: { user, pass: password },
    clientInfo: { ...IMAP_ID_FIELDS },
    logger: false,
    disableCompression: true,
    disableAutoEnable: true,
    disableAutoIdle: true,
    // Never send credentials over an unencrypted connection: without implicit TLS the session
    // must be upgraded with STARTTLS or the connection fails.
    doSTARTTLS: !endpoint.secure,
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
    ...overrides,
  };
}

export function mapImapError(error: unknown, endpoint: EndpointConfig): MailMcpError {
  if (error instanceof MailMcpError) {
    return error;
  }
  const err = error as ImapErrorShape;
  const responseText = typeof err.response === 'string' ? err.response : '';
  const text = [err.message, err.responseText, responseText].filter((part): part is string => Boolean(part)).join(' ');
  const where = `${endpoint.host}:${endpoint.port}`;
  const code = err.code ?? '';

  if (UNSAFE_LOGIN.test(text)) {
    return new MailMcpError(
      'UNSAFE_LOGIN',
      `The IMAP server ${where} rejected the session with "Unsafe Login". Some providers (for example NetEase 163) ` +
        'require the IMAP ID command after login; this client sends ID whenever the server advertises the ID capability. ' +
        `Check that IMAP is enabled for the account and that ${ENV_VARS.password} is the client authorization code or ` +
        'app password (163: 客户端授权码), not the webmail password.',
      { cause: error },
    );
  }
  if (err.authenticationFailed || err.name === 'AuthenticationFailure' || AUTH_FAILURE.test(text)) {
    return new MailMcpError(
      'IMAP_AUTH',
      `IMAP login was rejected by ${where}. Check ${ENV_VARS.email} and ${ENV_VARS.password}: use the mailbox password, ` +
        'client authorization code or app password (163: 客户端授权码) instead of the webmail password where the provider ' +
        'requires it, and make sure IMAP is enabled for the account.',
      { cause: error },
    );
  }
  if (TIMEOUT_CODES.has(code)) {
    return new MailMcpError('IMAP_TIMEOUT', `The IMAP connection to ${where} timed out (${code}).`, { cause: error });
  }
  if (err.tlsFailed === true || STARTTLS_FAILURE.test(text)) {
    return new MailMcpError(
      'IMAP_CONNECTION',
      `The IMAP connection to ${where} could not be protected with TLS (STARTTLS). Credentials are never sent over an ` +
        `unencrypted connection; check ${ENV_VARS.imapHost} / ${ENV_VARS.imapPort} / ${ENV_VARS.imapTls}.`,
      { cause: error },
    );
  }
  if (TLS_FAILURE.test(text)) {
    return new MailMcpError('IMAP_CONNECTION', `TLS certificate verification failed for ${where}.`, { cause: error });
  }
  if (NETWORK_CODES.has(code) || code.startsWith('ERR_TLS')) {
    return new MailMcpError(
      'IMAP_CONNECTION',
      `Cannot connect to the IMAP server ${where} (${code}). Check ${ENV_VARS.imapHost} / ${ENV_VARS.imapPort} and the network.`,
      { cause: error },
    );
  }
  if (code === 'NoConnection' || code === 'EConnectionClosed') {
    return new MailMcpError('IMAP_CONNECTION', `The IMAP connection to ${where} was closed before the command completed.`, {
      cause: error,
    });
  }
  return new MailMcpError('IMAP_COMMAND', `IMAP command failed on ${where}: ${err.responseText || err.message || String(error)}`, {
    cause: error,
  });
}

function closeQuietly(client: ImapFlow): void {
  try {
    client.close();
  } catch {
    return;
  }
}

function toRawSummary(message: FetchMessageObject): RawSummary {
  const summary: RawSummary = {
    uid: message.uid ?? 0,
    flags: message.flags ? [...message.flags] : [],
  };
  if (message.internalDate !== undefined) {
    summary.internalDate = message.internalDate;
  }
  if (typeof message.size === 'number') {
    summary.size = message.size;
  }
  if (message.headers) {
    summary.headers = message.headers;
  }
  if (message.bodyStructure !== undefined) {
    summary.bodyStructure = message.bodyStructure;
  }
  if (message.source) {
    summary.source = message.source;
  }
  return summary;
}

function sortNewestFirst(messages: RawSummary[]): RawSummary[] {
  return messages.filter((message) => message.uid > 0).sort((a, b) => b.uid - a.uid);
}

async function sendIdAfterLogin(client: ImapFlow): Promise<void> {
  if (!client.capabilities.has('ID')) {
    return;
  }
  const runner = client as unknown as InternalRunner;
  if (typeof runner.run !== 'function') {
    return;
  }
  try {
    await runner.run('ID', { ...IMAP_ID_FIELDS });
  } catch {
    return;
  }
}

export class ImapInboxReader implements InboxReader {
  private closed = false;

  private constructor(
    private readonly client: ImapFlow,
    private readonly endpoint: EndpointConfig,
  ) {}

  static async connect(config: MailConfig, overrides: Partial<ImapFlowOptions> = {}): Promise<ImapInboxReader> {
    const client = new ImapFlow(buildImapClientOptions(config.imap, config.email, config.password, overrides));
    try {
      await client.connect();
      await sendIdAfterLogin(client);
    } catch (error) {
      closeQuietly(client);
      throw mapImapError(error, config.imap);
    }
    return new ImapInboxReader(client, config.imap);
  }

  private async execute<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      throw mapImapError(error, this.endpoint);
    }
  }

  private async searchUids(query: SearchObject): Promise<number[]> {
    const result = await this.client.search(query, { uid: true });
    if (!Array.isArray(result)) {
      throw new MailMcpError(
        'IMAP_COMMAND',
        'The IMAP server refused the SEARCH command. A search key or charset may be unsupported; try fewer or simpler criteria.',
      );
    }
    return result as number[];
  }

  private async fetchSummaries(range: string, uid: boolean): Promise<RawSummary[]> {
    const messages = await this.client.fetchAll(
      range,
      {
        uid: true,
        flags: true,
        internalDate: true,
        size: true,
        headers: SUMMARY_HEADERS,
        bodyStructure: true,
      },
      { uid },
    );
    return messages.map(toRawSummary);
  }

  private async pageFromUids(uids: number[], limit: number, offset: number): Promise<ListPage> {
    const total = uids.length;
    const end = total - offset;
    if (end <= 0) {
      return { total, messages: [] };
    }
    const start = Math.max(0, end - limit);
    const page = uids.slice(start, end);
    if (page.length === 0) {
      return { total, messages: [] };
    }
    const messages = await this.fetchSummaries(page.join(','), true);
    return { total, messages: sortNewestFirst(messages) };
  }

  async list(params: { limit: number; offset: number; since?: Date }): Promise<ListPage> {
    return this.execute(async () => {
      const mailbox = await this.client.mailboxOpen(INBOX_PATH, { readOnly: true });
      if (params.since) {
        const uids = await this.searchUids({ since: params.since });
        return this.pageFromUids(uids, params.limit, params.offset);
      }
      const exists = mailbox.exists;
      const end = exists - params.offset;
      if (end <= 0) {
        return { total: exists, messages: [] };
      }
      const start = Math.max(1, end - params.limit + 1);
      const messages = await this.fetchSummaries(`${start}:${end}`, false);
      return { total: exists, messages: sortNewestFirst(messages) };
    });
  }

  async search(criteria: readonly SearchCriterion[], params: { limit: number; offset: number }): Promise<ListPage> {
    return this.execute(async () => {
      await this.client.mailboxOpen(INBOX_PATH, { readOnly: true });
      const uids = await this.searchUids(toImapflowQuery(criteria));
      return this.pageFromUids(uids, params.limit, params.offset);
    });
  }

  async fetchMessage(uid: number): Promise<RawSummary | null> {
    return this.execute(async () => {
      await this.client.mailboxOpen(INBOX_PATH, { readOnly: true });
      const meta = await this.client.fetchOne(String(uid), { uid: true, size: true }, { uid: true });
      if (!meta) {
        return null;
      }
      if (typeof meta.size === 'number' && meta.size > MAX_MESSAGE_BYTES) {
        throw new MailMcpError(
          'MESSAGE_TOO_LARGE',
          `Message uid ${uid} is ${meta.size} bytes, over the ${MAX_MESSAGE_BYTES} byte limit for full message downloads.`,
        );
      }
      const message = await this.client.fetchOne(
        String(uid),
        { uid: true, flags: true, internalDate: true, size: true, source: true },
        { uid: true },
      );
      if (!message || !message.source) {
        return null;
      }
      return toRawSummary(message);
    });
  }

  async fetchHeaders(uid: number): Promise<RawSummary | null> {
    return this.execute(async () => {
      await this.client.mailboxOpen(INBOX_PATH, { readOnly: true });
      const message = await this.client.fetchOne(
        String(uid),
        { uid: true, flags: true, internalDate: true, size: true, headers: true },
        { uid: true },
      );
      if (!message || !message.headers) {
        return null;
      }
      return toRawSummary(message);
    });
  }

  async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    try {
      await withTimeout(this.client.logout(), LOGOUT_TIMEOUT_MS, 'IMAP LOGOUT');
    } catch {
      closeQuietly(this.client);
    }
  }
}
