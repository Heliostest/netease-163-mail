import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MailMcpError } from './errors.js';

export const ENV_VARS = {
  email: 'NETEASE_163_EMAIL',
  authCode: 'NETEASE_163_AUTH_CODE',
  imapHost: 'NETEASE_163_IMAP_HOST',
  imapPort: 'NETEASE_163_IMAP_PORT',
  smtpHost: 'NETEASE_163_SMTP_HOST',
  smtpPort: 'NETEASE_163_SMTP_PORT',
  attachmentDir: 'NETEASE_163_ATTACHMENT_DIR',
} as const;

export const DEFAULT_IMAP_HOST = 'imap.163.com';
export const DEFAULT_IMAP_PORT = 993;
export const DEFAULT_SMTP_HOST = 'smtp.163.com';
export const DEFAULT_SMTP_PORT = 465;

export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_ATTACHMENT_DIR = path.join(PACKAGE_ROOT, 'downloads');

export interface EndpointConfig {
  host: string;
  port: number;
  secure: boolean;
}

export interface MailConfig {
  email: string;
  authCode: string;
  imap: EndpointConfig;
  smtp: EndpointConfig;
  attachmentDir: string;
}

const EMAIL_PATTERN = /^[^\s@<>,"']+@[^\s@<>,"']+\.[^\s@<>,"']+$/;

function readHost(value: string | undefined, fallback: string, name: string): string {
  const host = (value ?? '').trim();
  if (!host) {
    return fallback;
  }
  if (/[\s/\\]/.test(host)) {
    throw new MailMcpError('CONFIG', `${name} must be a plain hostname without spaces or path separators.`);
  }
  return host;
}

function readPort(value: string | undefined, fallback: number, name: string): number {
  const raw = (value ?? '').trim();
  if (!raw) {
    return fallback;
  }
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new MailMcpError('CONFIG', `${name} must be an integer between 1 and 65535.`);
  }
  return port;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): MailConfig {
  const email = (env[ENV_VARS.email] ?? '').trim();
  const authCode = (env[ENV_VARS.authCode] ?? '').trim();

  const missing: string[] = [];
  if (!email) {
    missing.push(ENV_VARS.email);
  }
  if (!authCode) {
    missing.push(ENV_VARS.authCode);
  }
  if (missing.length > 0) {
    throw new MailMcpError(
      'CONFIG',
      `Missing required environment variable(s): ${missing.join(', ')}. ` +
        `${ENV_VARS.email} is the full 163 address and ${ENV_VARS.authCode} is the client authorization code ` +
        '(客户端授权码), not the webmail password. Set both in the MCP connector configuration.',
    );
  }
  if (!EMAIL_PATTERN.test(email)) {
    throw new MailMcpError('CONFIG', `${ENV_VARS.email} must be a full email address such as name@163.com.`);
  }
  if (/\s/.test(authCode)) {
    throw new MailMcpError(
      'CONFIG',
      `${ENV_VARS.authCode} must not contain whitespace. Copy the authorization code exactly as shown in webmail.`,
    );
  }

  const imapPort = readPort(env[ENV_VARS.imapPort], DEFAULT_IMAP_PORT, ENV_VARS.imapPort);
  const smtpPort = readPort(env[ENV_VARS.smtpPort], DEFAULT_SMTP_PORT, ENV_VARS.smtpPort);
  const attachmentDir = (env[ENV_VARS.attachmentDir] ?? '').trim();

  return {
    email,
    authCode,
    imap: {
      host: readHost(env[ENV_VARS.imapHost], DEFAULT_IMAP_HOST, ENV_VARS.imapHost),
      port: imapPort,
      secure: imapPort === DEFAULT_IMAP_PORT,
    },
    smtp: {
      host: readHost(env[ENV_VARS.smtpHost], DEFAULT_SMTP_HOST, ENV_VARS.smtpHost),
      port: smtpPort,
      secure: smtpPort === DEFAULT_SMTP_PORT,
    },
    attachmentDir: attachmentDir ? path.resolve(attachmentDir) : DEFAULT_ATTACHMENT_DIR,
  };
}
