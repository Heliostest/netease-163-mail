import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { ENV_VARS } from '../src/config.js';
import { MailMcpError } from '../src/errors.js';
import { createServer, TOOL_NAMES } from '../src/server.js';
import type { ToolDeps } from '../src/tools/common.js';
import { PLAIN_MESSAGE } from './helpers/fixtures.js';
import { MockReader, MockSender, makeDeps, rawSummary, resultJson, resultText } from './helpers/mocks.js';

const clients: Client[] = [];

async function connect(deps: ToolDeps): Promise<Client> {
  const server = createServer(deps);
  const client = new Client({ name: 'test-client', version: '0.1.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  clients.push(client);
  return client;
}

afterEach(async () => {
  while (clients.length > 0) {
    await clients.pop()!.close();
  }
});

describe('MCP server over an in-memory transport', () => {
  it('advertises exactly the documented tools', async () => {
    const client = await connect(makeDeps());
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);

    expect(names).toEqual([...TOOL_NAMES]);
    expect(names).toEqual([
      'list_inbox_messages',
      'search_inbox',
      'read_message',
      'download_attachment',
      'send_email',
      'reply_email',
    ]);

    for (const tool of tools) {
      expect(tool.description && tool.description.length > 40).toBe(true);
      expect(tool.inputSchema.type).toBe('object');
    }

    expect(client.getServerVersion()).toEqual({ name: 'generic-imap-smtp-mail', version: '0.2.0' });
  });

  it('marks read-only tools and describes the confirmation rule on the send tools', async () => {
    const client = await connect(makeDeps());
    const { tools } = await client.listTools();
    const byName = new Map(tools.map((tool) => [tool.name, tool]));

    expect(byName.get('list_inbox_messages')!.annotations).toMatchObject({ readOnlyHint: true });
    expect(byName.get('search_inbox')!.annotations).toMatchObject({ readOnlyHint: true });
    expect(byName.get('read_message')!.annotations).toMatchObject({ readOnlyHint: true });
    expect(byName.get('read_message')!.description).toContain('BODY.PEEK');
    expect(byName.get('download_attachment')!.annotations).toMatchObject({ readOnlyHint: false });

    for (const name of ['send_email', 'reply_email']) {
      const tool = byName.get(name)!;
      expect(tool.annotations).toMatchObject({ readOnlyHint: false, idempotentHint: false });
      expect(tool.description).toContain('dry_run=true');
      expect(tool.description).toContain('explicit confirmation');
      expect(tool.description).toContain('confirm=true');
      const properties = tool.inputSchema.properties as Record<string, { description?: string }>;
      expect(properties.dry_run!.description).toContain('nothing is sent');
      expect(properties.confirm!.description).toContain('explicitly confirmed');
    }
  });

  it('serves tool calls through the protocol', async () => {
    const reader = new MockReader({
      list: { total: 1, messages: [rawSummary({ uid: 11, headers: Buffer.from(PLAIN_MESSAGE.split('\r\n\r\n')[0]!) })] },
    });
    const client = await connect(makeDeps({ reader }));

    const result = await client.callTool({ name: 'list_inbox_messages', arguments: { limit: 5 } });
    const body = resultJson<{ total: number; messages: { uid: number; subject: string }[] }>(result as never);

    expect(result.isError).toBeFalsy();
    expect(body.total).toBe(1);
    expect(body.messages[0]).toMatchObject({ uid: 11, subject: 'Hello from Alice' });
    expect(reader.listCalls[0]!.limit).toBe(5);
  });

  it('rejects arguments that do not match the schema', async () => {
    const client = await connect(makeDeps());
    for (const call of [
      { name: 'list_inbox_messages', arguments: { limit: 0 } },
      { name: 'read_message', arguments: {} },
      { name: 'read_message', arguments: { uid: 'abc' } },
      { name: 'send_email', arguments: { to: 'a@b.com', subject: 's' } },
    ]) {
      const result = await client.callTool(call);
      expect(result.isError).toBe(true);
      expect(resultText(result as never)).toContain('Invalid arguments');
    }
  });

  it('returns a clear error result when credentials are missing', async () => {
    const configError = new MailMcpError(
      'CONFIG',
      `Missing required environment variable(s): ${ENV_VARS.email}, ${ENV_VARS.password}.`,
    );
    const client = await connect(makeDeps({ configError }));

    const result = await client.callTool({ name: 'list_inbox_messages', arguments: {} });
    expect(result.isError).toBe(true);
    expect(resultText(result as never)).toContain(ENV_VARS.email);
    expect(resultText(result as never)).toContain(ENV_VARS.password);
  });

  it('refuses to send without confirmation through the protocol', async () => {
    const sender = new MockSender();
    const client = await connect(makeDeps({ sender }));

    const result = await client.callTool({
      name: 'send_email',
      arguments: { to: 'alice@example.com', subject: 'Hello', text: 'Body' },
    });

    expect(result.isError).toBe(true);
    expect(resultText(result as never)).toContain('confirm=true is required');
    expect(sender.sent).toEqual([]);
  });
});
