import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { environmentWithoutCredentials } from '../scripts/verify-stdio.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const launcher = path.join(projectRoot, 'bin', 'start.mjs');
const distEntry = path.join(projectRoot, 'dist', 'index.js');

interface RawExchange {
  responses: Record<string, unknown>[];
  stdoutLines: string[];
  stderr: string;
}

function rawExchange(): Promise<RawExchange> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [launcher], {
      env: environmentWithoutCredentials(),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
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
      reject(new Error(`launcher exchange timed out; stderr: ${stderr}`));
    }, 30_000);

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
        clientInfo: { name: 'launcher-test', version: '0.1.0' },
      },
    });
  });
}

describe('bin/start.mjs', () => {
  it('exists next to a built dist entry point', () => {
    expect(fs.existsSync(launcher)).toBe(true);
    expect(fs.existsSync(distEntry), 'run "npm run build" before the tests').toBe(true);
  });

  it('starts the server over stdio without installing anything when dist already exists', async () => {
    const { responses, stdoutLines, stderr } = await rawExchange();

    expect(responses).toHaveLength(2);
    expect(stdoutLines.every((line) => line.startsWith('{'))).toBe(true);

    const initialize = responses[0] as { id: number; result: { serverInfo: { name: string; version: string } } };
    expect(initialize.id).toBe(1);
    expect(initialize.result.serverInfo).toEqual({ name: 'generic-imap-smtp-mail', version: '0.2.0' });

    const tools = responses[1] as { id: number; result: { tools: { name: string }[] } };
    expect(tools.id).toBe(2);
    expect(tools.result.tools.map((tool) => tool.name)).toEqual([
      'list_inbox_messages',
      'search_inbox',
      'read_message',
      'download_attachment',
      'send_email',
      'reply_email',
    ]);

    expect(stderr).toContain('ready on stdio');
    expect(stderr).not.toMatch(/npm (ci|install)/i);
    expect(stderr).not.toContain('installing production dependencies');
  });

  it('keeps every install and build message on stderr', () => {
    const source = fs.readFileSync(launcher, 'utf8');
    expect(source).toContain("['ci', '--omit=dev']");
    expect(source).toContain("['install', '--omit=dev']");
    expect(source).toContain("stdio: ['ignore', 2, 2]");
    expect(source).not.toMatch(/process\.stdout\.write/);
  });
});
