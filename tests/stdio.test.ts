import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { environmentWithoutCredentials, probeStdioServer } from '../scripts/verify-stdio.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entry = path.join(projectRoot, 'dist', 'index.js');

interface RawExchange {
  responses: Record<string, unknown>[];
  stdoutLines: string[];
  stderr: string;
}

function rawExchange(env: Record<string, string | undefined>): Promise<RawExchange> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [entry], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    const responses: Record<string, unknown>[] = [];
    const stdoutLines: string[] = [];
    let stderr = '';
    let buffer = '';
    let finished = false;

    const send = (message: unknown): void => {
      child.stdin.write(`${JSON.stringify(message)}\n`);
    };

    const finish = (): void => {
      if (finished) {
        return;
      }
      finished = true;
      clearTimeout(timer);
      child.kill('SIGTERM');
      resolve({ responses, stdoutLines, stderr });
    };

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`stdio exchange timed out; stderr: ${stderr}`));
    }, 20_000);

    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      let index = buffer.indexOf('\n');
      while (index >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        index = buffer.indexOf('\n');
        if (!line.trim()) {
          continue;
        }
        stdoutLines.push(line);
        const message = JSON.parse(line) as Record<string, unknown>;
        responses.push(message);
        if (message.id === 1) {
          send({ jsonrpc: '2.0', method: 'notifications/initialized' });
          send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
        } else if (message.id === 2) {
          finish();
        }
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', () => finish());

    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'raw-stdio-test', version: '0.1.0' },
      },
    });
  });
}

describe('stdio server', () => {
  it('has a built entry point', () => {
    expect(fs.existsSync(entry), 'run "npm run build" before the tests').toBe(true);
  });

  it('answers a raw initialize + tools/list exchange without credentials', async () => {
    const { responses, stdoutLines, stderr } = await rawExchange(environmentWithoutCredentials());

    expect(responses).toHaveLength(2);
    for (const line of stdoutLines) {
      const parsed = JSON.parse(line) as { jsonrpc?: string };
      expect(parsed.jsonrpc).toBe('2.0');
    }

    const initialize = responses[0] as { id: number; result: { protocolVersion: string; serverInfo: { name: string }; capabilities: { tools?: unknown } } };
    expect(initialize.id).toBe(1);
    expect(typeof initialize.result.protocolVersion).toBe('string');
    expect(initialize.result.serverInfo.name).toBe('generic-imap-smtp-mail');
    expect(initialize.result.capabilities.tools).toBeDefined();

    const tools = responses[1] as { id: number; result: { tools: { name: string; description: string }[] } };
    expect(tools.id).toBe(2);
    expect(tools.result.tools.map((tool) => tool.name)).toEqual([
      'list_inbox_messages',
      'search_inbox',
      'read_message',
      'download_attachment',
      'send_email',
      'reply_email',
    ]);
    for (const tool of tools.result.tools) {
      expect(tool.description.length).toBeGreaterThan(40);
    }

    expect(stderr).toContain('ready on stdio');
    expect(stdoutLines.every((line) => line.startsWith('{'))).toBe(true);
  });

  it('works with the official MCP client and fails tool calls clearly without credentials', async () => {
    const result = await probeStdioServer({ entry });

    expect(result.serverInfo).toEqual({ name: 'generic-imap-smtp-mail', version: '0.2.0' });
    expect(result.tools.map((tool) => tool.name)).toEqual([
      'list_inbox_messages',
      'search_inbox',
      'read_message',
      'download_attachment',
      'send_email',
      'reply_email',
    ]);
    expect(result.withoutCredentials.isError).toBe(true);
    expect(result.withoutCredentials.content[0]).toMatchObject({ type: 'text' });
    expect((result.withoutCredentials.content[0] as { text: string }).text).toContain('MAIL_EMAIL');
    expect(result.dryRun.isError).toBe(true);
  });

  it('starts with credentials present, keeps them out of stderr and never prints them', async () => {
    const password = 'stdio-test-code-9876';
    const result = await probeStdioServer({
      entry,
      env: {
        MAIL_EMAIL: 'tester@163.com',
        MAIL_PASSWORD: password,
        MAIL_IMAP_HOST: '127.0.0.1',
        MAIL_IMAP_PORT: '1',
      },
    });

    expect(result.tools).toHaveLength(6);
    expect(result.withoutCredentials.isError).toBe(true);
    const text = (result.withoutCredentials.content[0] as { text: string }).text;
    expect(text).toContain('127.0.0.1:1');
    expect(text).not.toContain(password);
    expect(result.stderr).not.toContain(password);
    expect(result.stderr).toContain('ready on stdio');
  });

  it('still accepts the deprecated NETEASE_163_* names', async () => {
    const password = 'stdio-legacy-code-4321';
    const result = await probeStdioServer({
      entry,
      env: {
        NETEASE_163_EMAIL: 'tester@163.com',
        NETEASE_163_AUTH_CODE: password,
        NETEASE_163_IMAP_HOST: '127.0.0.1',
        NETEASE_163_IMAP_PORT: '1',
      },
    });

    expect(result.tools).toHaveLength(6);
    const text = (result.withoutCredentials.content[0] as { text: string }).text;
    expect(text).toContain('127.0.0.1:1');
    expect(text).not.toContain(password);
    expect(result.stderr).not.toContain(password);
  });

  it('treats unsubstituted ${VAR} placeholders as unset', async () => {
    const result = await probeStdioServer({
      entry,
      env: {
        MAIL_EMAIL: '${MAIL_EMAIL}',
        MAIL_PASSWORD: '${MAIL_PASSWORD}',
        MAIL_PROVIDER: '${MAIL_PROVIDER}',
        MAIL_IMAP_HOST: '${MAIL_IMAP_HOST}',
      },
    });

    expect(result.serverInfo).toEqual({ name: 'generic-imap-smtp-mail', version: '0.2.0' });
    expect(result.withoutCredentials.isError).toBe(true);
    const text = (result.withoutCredentials.content[0] as { text: string }).text;
    expect(text).toContain('MAIL_EMAIL');
    expect(text).toContain('MAIL_PASSWORD');
    expect(text).not.toContain('${MAIL_EMAIL}');
  });
});
