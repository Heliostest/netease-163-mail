import os from 'node:os';
import path from 'node:path';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { SendMailOptions } from 'nodemailer';
import type { MailConfig } from '../../src/config.js';
import type { SearchCriterion } from '../../src/mail/search.js';
import type { InboxReader, ListPage, RawSummary } from '../../src/mail/types.js';
import type { MailSender, SendResult } from '../../src/smtp/sender.js';
import type { ToolDeps } from '../../src/tools/common.js';

export const TEST_EMAIL = 'tester@163.com';
export const TEST_PASSWORD = 'test-auth-code-1234';

export function makeConfig(overrides: Partial<MailConfig> = {}): MailConfig {
  return {
    email: TEST_EMAIL,
    fromAddress: TEST_EMAIL,
    fromName: null,
    password: TEST_PASSWORD,
    provider: '163',
    imap: { host: '127.0.0.1', port: 1, secure: false },
    smtp: { host: '127.0.0.1', port: 1, secure: false },
    attachmentDir: path.join(os.tmpdir(), 'generic-imap-smtp-mail-tests'),
    ...overrides,
  };
}

export function rawSummary(overrides: Partial<RawSummary> = {}): RawSummary {
  return { uid: 1, flags: [], ...overrides };
}

export class MockReader implements InboxReader {
  readonly listCalls: { limit: number; offset: number; since?: Date }[] = [];
  readonly searchCalls: { criteria: readonly SearchCriterion[]; limit: number; offset: number }[] = [];
  readonly fetchMessageCalls: number[] = [];
  readonly fetchHeadersCalls: number[] = [];
  closeCalls = 0;

  constructor(
    private readonly pages: { list?: ListPage; search?: ListPage } = {},
    private readonly messages: Map<number, RawSummary> = new Map(),
  ) {}

  async list(params: { limit: number; offset: number; since?: Date }): Promise<ListPage> {
    this.listCalls.push(params);
    return this.pages.list ?? { total: 0, messages: [] };
  }

  async search(criteria: readonly SearchCriterion[], params: { limit: number; offset: number }): Promise<ListPage> {
    this.searchCalls.push({ criteria, ...params });
    return this.pages.search ?? { total: 0, messages: [] };
  }

  async fetchMessage(uid: number): Promise<RawSummary | null> {
    this.fetchMessageCalls.push(uid);
    return this.messages.get(uid) ?? null;
  }

  async fetchHeaders(uid: number): Promise<RawSummary | null> {
    this.fetchHeadersCalls.push(uid);
    return this.messages.get(uid) ?? null;
  }

  async close(): Promise<void> {
    this.closeCalls += 1;
  }
}

export class MockSender implements MailSender {
  readonly sent: SendMailOptions[] = [];

  constructor(private readonly failure?: Error) {}

  async send(mail: SendMailOptions): Promise<SendResult> {
    this.sent.push(mail);
    if (this.failure) {
      throw this.failure;
    }
    return {
      messageId: typeof mail.messageId === 'string' ? mail.messageId : '<mock@localhost>',
      accepted: ['mock@example.com'],
      rejected: [],
      response: '250 2.0.0 Ok: mocked',
    };
  }
}

export interface MockDepsOptions {
  config?: MailConfig;
  reader?: InboxReader;
  sender?: MailSender;
  configError?: Error;
  connectError?: Error;
  secrets?: string[];
}

export interface MockDeps extends ToolDeps {
  logs: string[];
  connectCalls: number;
  senderCalls: number;
}

export function makeDeps(options: MockDepsOptions = {}): MockDeps {
  const logs: string[] = [];
  const deps: MockDeps = {
    logs,
    connectCalls: 0,
    senderCalls: 0,
    getConfig: () => {
      if (options.configError) {
        throw options.configError;
      }
      return options.config ?? makeConfig();
    },
    connectReader: async () => {
      deps.connectCalls += 1;
      if (options.connectError) {
        throw options.connectError;
      }
      return options.reader ?? new MockReader();
    },
    createSender: () => {
      deps.senderCalls += 1;
      return options.sender ?? new MockSender();
    },
    secrets: () => options.secrets ?? [],
    log: (message: string) => {
      logs.push(message);
    },
  };
  return deps;
}

export function resultText(result: CallToolResult): string {
  return result.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
}

export function resultJson<T = Record<string, unknown>>(result: CallToolResult): T {
  return JSON.parse(resultText(result)) as T;
}
