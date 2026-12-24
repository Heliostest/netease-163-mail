#!/usr/bin/env node
/**
 * Launcher for the generic IMAP/SMTP mail MCP server.
 *
 * It makes a fresh checkout usable without a committed dist/ or node_modules/:
 *   1. installs the production dependencies when they are missing,
 *   2. builds src/ to dist/ when dist/index.js is missing or older than src/,
 *   3. runs dist/index.js in this process.
 *
 * stdout is the MCP channel, so every install/build message and all child process output goes
 * to stderr. When everything is already built the server starts immediately, with no install.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nodeModules = path.join(pluginRoot, 'node_modules');
const distEntry = path.join(pluginRoot, 'dist', 'index.js');
const srcDir = path.join(pluginRoot, 'src');
const tsconfig = path.join(pluginRoot, 'tsconfig.json');
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const RUNTIME_PACKAGES = ['@modelcontextprotocol/sdk', 'html-to-text', 'imapflow', 'mailparser', 'nodemailer', 'zod'];

function log(message) {
  process.stderr.write(`[generic-imap-smtp-mail] ${message}\n`);
}

function exists(target) {
  try {
    return fs.existsSync(target);
  } catch {
    return false;
  }
}

function hasPackage(name) {
  return exists(path.join(nodeModules, ...name.split('/'), 'package.json'));
}

function hasRuntimeDependencies() {
  return exists(nodeModules) && RUNTIME_PACKAGES.every(hasPackage);
}

function newestMtime(directory) {
  let newest = 0;
  let entries;
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch {
    return newest;
  }
  for (const entry of entries) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      newest = Math.max(newest, newestMtime(target));
      continue;
    }
    try {
      newest = Math.max(newest, fs.statSync(target).mtimeMs);
    } catch {
      // Ignore files that disappear while scanning.
    }
  }
  return newest;
}

function needsBuild() {
  if (!exists(distEntry)) {
    return true;
  }
  let built;
  try {
    built = fs.statSync(distEntry).mtimeMs;
  } catch {
    return true;
  }
  const sources = Math.max(newestMtime(srcDir), exists(tsconfig) ? fs.statSync(tsconfig).mtimeMs : 0);
  return sources > built;
}

/** Runs a command with stdin ignored and both output streams redirected to our stderr. */
function run(command, args) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: pluginRoot,
      env: process.env,
      stdio: ['ignore', 2, 2],
    });
    child.on('error', (error) => resolve({ code: 1, error }));
    child.on('close', (code, signal) => resolve({ code: code ?? (signal ? 1 : 0) }));
  });
}

async function installDependencies() {
  log('installing production dependencies with "npm ci --omit=dev"');
  let result = await run(npmCommand, ['ci', '--omit=dev']);
  if (result.code === 0) {
    return;
  }
  log('"npm ci --omit=dev" failed, retrying with "npm install --omit=dev"');
  result = await run(npmCommand, ['install', '--omit=dev']);
  if (result.code !== 0) {
    const reason = result.error instanceof Error ? `: ${result.error.message}` : '';
    throw new Error(`installing dependencies failed${reason}`);
  }
}

async function build() {
  const tsc = path.join(nodeModules, 'typescript', 'bin', 'tsc');
  if (!exists(tsc)) {
    await installDependencies();
  }
  log('building src/ to dist/ with the TypeScript compiler');
  const result = await run(process.execPath, [tsc, '-p', tsconfig]);
  if (result.code !== 0) {
    const reason = result.error instanceof Error ? `: ${result.error.message}` : '';
    throw new Error(`the TypeScript build failed${reason}`);
  }
  if (!exists(distEntry)) {
    throw new Error(`the build did not produce ${distEntry}`);
  }
}

async function main() {
  if (!hasRuntimeDependencies()) {
    await installDependencies();
  }
  if (needsBuild()) {
    await build();
  }
  await import(pathToFileURL(distEntry).href);
}

main().catch((error) => {
  log(`fatal: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
