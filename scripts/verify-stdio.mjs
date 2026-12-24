#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultEntry = path.join(projectRoot, 'dist', 'index.js');

const EXPECTED_SERVER_NAME = 'generic-imap-smtp-mail';
const EXPECTED_TOOLS = [
  'list_inbox_messages',
  'search_inbox',
  'read_message',
  'download_attachment',
  'send_email',
  'reply_email',
];

/** Environment without any mail configuration, so a probe can never use real credentials. */
export function environmentWithoutCredentials(extra = {}) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith('MAIL_') || key.startsWith('NETEASE_163_')) {
      delete env[key];
    }
  }
  return { ...env, ...extra };
}

export async function probeStdioServer({ entry = defaultEntry, env = {}, command, args } = {}) {
  const transport = new StdioClientTransport({
    command: command ?? process.execPath,
    args: args ?? [entry],
    env: environmentWithoutCredentials(env),
    stderr: 'pipe',
  });

  const stderrChunks = [];
  transport.stderr?.on('data', (chunk) => stderrChunks.push(chunk));

  const client = new Client({ name: 'generic-imap-smtp-mail-verify', version: '0.1.0' });
  await client.connect(transport);
  try {
    const serverInfo = client.getServerVersion();
    const capabilities = client.getServerCapabilities();
    const listed = await client.listTools();
    const withoutCredentials = await client.callTool({ name: 'list_inbox_messages', arguments: {} });
    const dryRun = await client.callTool({
      name: 'send_email',
      arguments: { to: 'nobody@example.com', subject: 'probe', text: 'probe', dry_run: true },
    });
    return {
      serverInfo,
      capabilities,
      tools: listed.tools,
      withoutCredentials,
      dryRun,
      stderr: Buffer.concat(stderrChunks).toString('utf8'),
    };
  } finally {
    await client.close();
  }
}

async function main() {
  const result = await probeStdioServer();
  const names = result.tools.map((tool) => tool.name);
  const noCredentialsText = result.withoutCredentials.content?.map((part) => part.text).join('\n') ?? '';

  console.log(`server: ${result.serverInfo?.name} ${result.serverInfo?.version}`);
  console.log(`capabilities: ${JSON.stringify(result.capabilities)}`);
  console.log(`tools (${names.length}): ${names.join(', ')}`);
  console.log(`list_inbox_messages without credentials -> isError=${result.withoutCredentials.isError === true}`);
  console.log(`  ${noCredentialsText}`);
  console.log(`send_email dry_run without credentials -> isError=${result.dryRun.isError === true}`);
  console.log(`stderr: ${result.stderr.trim()}`);

  const failures = [];
  if (result.serverInfo?.name !== EXPECTED_SERVER_NAME) {
    failures.push('unexpected server name');
  }
  for (const expected of EXPECTED_TOOLS) {
    if (!names.includes(expected)) {
      failures.push(`missing tool ${expected}`);
    }
  }
  if (result.withoutCredentials.isError !== true || !noCredentialsText.includes('MAIL_EMAIL')) {
    failures.push('a tool call without credentials did not fail with a clear message');
  }
  if (result.dryRun.isError !== true) {
    failures.push('dry_run without credentials should report the missing credentials');
  }
  if (failures.length > 0) {
    console.error(`FAILED: ${failures.join('; ')}`);
    process.exitCode = 1;
    return;
  }
  console.log('OK: stdio initialize + tools/list succeeded without credentials');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`FAILED: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
