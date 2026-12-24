#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createDefaultDeps } from './deps.js';
import { createServer, TOOL_NAMES } from './server.js';
import { SERVER_NAME, SERVER_VERSION } from './version.js';

function redirectConsoleToStderr(): void {
  const write = (...args: unknown[]): void => {
    const text = args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' ');
    process.stderr.write(`${text}\n`);
  };
  console.log = write;
  console.info = write;
  console.debug = write;
  console.dir = write;
}

async function main(): Promise<void> {
  redirectConsoleToStderr();

  const log = (message: string): void => {
    process.stderr.write(`[${SERVER_NAME}] ${message}\n`);
  };

  process.on('unhandledRejection', (reason: unknown) => {
    log(`unhandled rejection: ${reason instanceof Error ? reason.message : String(reason)}`);
  });
  process.on('uncaughtException', (error: Error) => {
    log(`uncaught exception: ${error.message}`);
    process.exit(1);
  });

  const server = createServer(createDefaultDeps(log));
  const transport = new StdioServerTransport();
  await server.connect(transport);
  log(`v${SERVER_VERSION} ready on stdio, tools: ${TOOL_NAMES.join(', ')}`);

  const shutdown = (signal: NodeJS.Signals): void => {
    log(`received ${signal}, shutting down`);
    void server.close().finally(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`[${SERVER_NAME}] fatal: ${message}\n`);
  process.exit(1);
});
