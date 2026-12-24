import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MailMcpError } from './errors.js';

/** Generic environment variables. These are the names to use. */
export const ENV_VARS = {
  provider: 'MAIL_PROVIDER',
  email: 'MAIL_EMAIL',
  username: 'MAIL_USERNAME',
  password: 'MAIL_PASSWORD',
  fromName: 'MAIL_FROM_NAME',
  imapHost: 'MAIL_IMAP_HOST',
  imapPort: 'MAIL_IMAP_PORT',
  imapTls: 'MAIL_IMAP_TLS',
  smtpHost: 'MAIL_SMTP_HOST',
  smtpPort: 'MAIL_SMTP_PORT',
  smtpTls: 'MAIL_SMTP_TLS',
  attachmentDir: 'MAIL_ATTACHMENT_DIR',
} as const;

/**
 * Deprecated fallback aliases of the first 163-only release. They are consulted only when the
 * matching MAIL_* variable is unset, so earlier setups keep working.
 */
export const DEPRECATED_ENV_VARS = {
  email: 'NETEASE_163_EMAIL',
  password: 'NETEASE_163_AUTH_CODE',
  imapHost: 'NETEASE_163_IMAP_HOST',
  imapPort: 'NETEASE_163_IMAP_PORT',
  smtpHost: 'NETEASE_163_SMTP_HOST',
  smtpPort: 'NETEASE_163_SMTP_PORT',
  attachmentDir: 'NETEASE_163_ATTACHMENT_DIR',
} as const;

export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_ATTACHMENT_DIR = path.join(PACKAGE_ROOT, 'downloads');
export const IMAP_IMPLICIT_TLS_PORT = 993;
export const SMTP_IMPLICIT_TLS_PORT = 465;

export type TlsMode = 'implicit' | 'starttls';

export interface ProviderPreset {
  /** Canonical preset name, as used in MAIL_PROVIDER. */
  name: string;
  label: string;
  /** Email domains that select this preset when MAIL_PROVIDER is unset. */
  domains: readonly string[];
  imap: { host: string; port: number; tls: TlsMode };
  smtp: { host: string; port: number; tls: TlsMode };
  /** What the provider expects in MAIL_PASSWORD. */
  passwordHint: string;
}

const NETEASE_163_PRESET: ProviderPreset = {
  name: '163',
  label: 'NetEase 163',
  domains: ['163.com'],
  imap: { host: 'imap.163.com', port: 993, tls: 'implicit' },
  smtp: { host: 'smtp.163.com', port: 465, tls: 'implicit' },
  passwordHint: 'the 163 client authorization code (客户端授权码), not the webmail password',
};

export const PROVIDER_PRESETS: Readonly<Record<string, ProviderPreset>> = {
  '163': NETEASE_163_PRESET,
  '126': {
    name: '126',
    label: 'NetEase 126',
    domains: ['126.com'],
    imap: { host: 'imap.126.com', port: 993, tls: 'implicit' },
    smtp: { host: 'smtp.126.com', port: 465, tls: 'implicit' },
    passwordHint: 'the 126 client authorization code (客户端授权码), not the webmail password',
  },
  yeah: {
    name: 'yeah',
    label: 'NetEase yeah.net',
    domains: ['yeah.net'],
    imap: { host: 'imap.yeah.net', port: 993, tls: 'implicit' },
    smtp: { host: 'smtp.yeah.net', port: 465, tls: 'implicit' },
    passwordHint: 'the yeah.net client authorization code (客户端授权码), not the webmail password',
  },
  qq: {
    name: 'qq',
    label: 'Tencent QQ Mail',
    domains: ['qq.com', 'foxmail.com', 'vip.qq.com'],
    imap: { host: 'imap.qq.com', port: 993, tls: 'implicit' },
    smtp: { host: 'smtp.qq.com', port: 465, tls: 'implicit' },
    passwordHint: 'the QQ authorization code (授权码) generated in 设置 → 账户, not the QQ password',
  },
  gmail: {
    name: 'gmail',
    label: 'Gmail / Google Workspace',
    domains: ['gmail.com', 'googlemail.com'],
    imap: { host: 'imap.gmail.com', port: 993, tls: 'implicit' },
    smtp: { host: 'smtp.gmail.com', port: 465, tls: 'implicit' },
    passwordHint: 'a Google app password (2-Step Verification must be enabled)',
  },
  outlook: {
    name: 'outlook',
    label: 'Outlook / Microsoft 365',
    domains: ['outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'office365.com'],
    imap: { host: 'outlook.office365.com', port: 993, tls: 'implicit' },
    smtp: { host: 'smtp.office365.com', port: 587, tls: 'starttls' },
    passwordHint: 'the account password or a Microsoft app password',
  },
  icloud: {
    name: 'icloud',
    label: 'iCloud Mail',
    domains: ['icloud.com', 'me.com', 'mac.com'],
    imap: { host: 'imap.mail.me.com', port: 993, tls: 'implicit' },
    smtp: { host: 'smtp.mail.me.com', port: 587, tls: 'starttls' },
    passwordHint: 'an Apple app-specific password',
  },
  yahoo: {
    name: 'yahoo',
    label: 'Yahoo Mail',
    domains: ['yahoo.com', 'ymail.com', 'rocketmail.com'],
    imap: { host: 'imap.mail.yahoo.com', port: 993, tls: 'implicit' },
    smtp: { host: 'smtp.mail.yahoo.com', port: 465, tls: 'implicit' },
    passwordHint: 'a Yahoo app password',
  },
};

/** Alternative spellings accepted in MAIL_PROVIDER. */
export const PROVIDER_ALIASES: Readonly<Record<string, string>> = {
  '163.com': '163',
  '126.com': '126',
  'yeah.net': 'yeah',
  'qq.com': 'qq',
  'gmail.com': 'gmail',
  'google': 'gmail',
  office365: 'outlook',
  'office-365': 'outlook',
  microsoft: 'outlook',
  hotmail: 'outlook',
  live: 'outlook',
  apple: 'icloud',
  'icloud.com': 'icloud',
  'yahoo.com': 'yahoo',
};

export const PROVIDER_NAMES: readonly string[] = Object.keys(PROVIDER_PRESETS);

export interface EndpointConfig {
  host: string;
  port: number;
  /** true = implicit TLS on connect, false = STARTTLS (which is required, never cleartext). */
  secure: boolean;
}

export interface MailConfig {
  /** Login username, normally the full email address. */
  email: string;
  /** Address used in the From header, or null when the login is a plain username. */
  fromAddress: string | null;
  fromName: string | null;
  password: string;
  /** Resolved preset name, or null when the endpoints were configured explicitly. */
  provider: string | null;
  imap: EndpointConfig;
  smtp: EndpointConfig;
  attachmentDir: string;
}

const EMAIL_PATTERN = /^[^\s@<>,"']+@[^\s@<>,"']+\.[^\s@<>,"']+$/;
const USERNAME_FORBIDDEN = /[\s<>,;"'()[\]\\]/;
/** An unsubstituted `${VAR}` placeholder, for example from a plugin manifest. */
const PLACEHOLDER_PATTERN = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/;
const TRUE_VALUES = new Set(['true', '1', 'yes', 'on']);
const FALSE_VALUES = new Set(['false', '0', 'no', 'off']);

/**
 * Reads one environment variable. Empty strings, whitespace-only values and unsubstituted
 * `${VAR}` placeholders are treated as unset so that a plugin manifest can list optional
 * variables without breaking the configuration.
 */
export function readEnvValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const raw = env[name];
  if (typeof raw !== 'string') {
    return undefined;
  }
  const trimmed = raw.trim();
  if (!trimmed || PLACEHOLDER_PATTERN.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

/** Values that must never appear in an error message or a log line. */
export function secretValues(env: NodeJS.ProcessEnv = process.env): string[] {
  const password = readEnvValue(env, ENV_VARS.password) ?? readEnvValue(env, DEPRECATED_ENV_VARS.password);
  return password ? [password] : [];
}

export function resolveProvider(name: string): ProviderPreset {
  const key = name.trim().toLowerCase();
  const canonical = PROVIDER_PRESETS[key] ? key : PROVIDER_ALIASES[key];
  const preset = canonical ? PROVIDER_PRESETS[canonical] : undefined;
  if (!preset) {
    throw new MailMcpError(
      'CONFIG',
      `${ENV_VARS.provider} must be one of: ${PROVIDER_NAMES.join(', ')}. ` +
        `Leave it unset to infer the provider from the email domain, or set ${ENV_VARS.imapHost} and ${ENV_VARS.smtpHost} explicitly.`,
    );
  }
  return preset;
}

export function inferProvider(email: string): ProviderPreset | undefined {
  const at = email.lastIndexOf('@');
  if (at === -1) {
    return undefined;
  }
  const domain = email.slice(at + 1).trim().toLowerCase();
  if (!domain) {
    return undefined;
  }
  return Object.values(PROVIDER_PRESETS).find((preset) => preset.domains.includes(domain));
}

function readHost(value: string, name: string): string {
  if (/[\s/\\]/.test(value)) {
    throw new MailMcpError('CONFIG', `${name} must be a plain hostname without spaces or path separators.`);
  }
  return value;
}

function readPort(value: string, name: string): number {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new MailMcpError('CONFIG', `${name} must be an integer between 1 and 65535.`);
  }
  return port;
}

function resolveHost(value: string | undefined, presetHost: string | undefined, name: string): string {
  if (value !== undefined) {
    return readHost(value, name);
  }
  if (presetHost !== undefined) {
    return presetHost;
  }
  throw new MailMcpError('CONFIG', `${name} is required when no provider preset applies.`);
}

function resolvePort(value: string | undefined, presetPort: number | undefined, fallback: number, name: string): number {
  return value !== undefined ? readPort(value, name) : (presetPort ?? fallback);
}

export function parseTlsValue(value: string, name: string): boolean {
  const raw = value.trim().toLowerCase();
  if (TRUE_VALUES.has(raw)) {
    return true;
  }
  if (FALSE_VALUES.has(raw)) {
    return false;
  }
  throw new MailMcpError('CONFIG', `${name} must be a boolean: true/false, 1/0, yes/no (on/off are accepted too).`);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): MailConfig {
  const providerValue = readEnvValue(env, ENV_VARS.provider);

  const emailValue = readEnvValue(env, ENV_VARS.email);
  const usernameValue = readEnvValue(env, ENV_VARS.username);
  const legacyEmail = readEnvValue(env, DEPRECATED_ENV_VARS.email);
  const email = emailValue ?? usernameValue ?? legacyEmail;
  const emailVar = emailValue !== undefined ? ENV_VARS.email : usernameValue !== undefined ? ENV_VARS.username : DEPRECATED_ENV_VARS.email;

  const passwordValue = readEnvValue(env, ENV_VARS.password);
  const legacyPassword = readEnvValue(env, DEPRECATED_ENV_VARS.password);
  const password = passwordValue ?? legacyPassword;
  const passwordVar = passwordValue !== undefined ? ENV_VARS.password : DEPRECATED_ENV_VARS.password;

  const missing: string[] = [];
  if (!email) {
    missing.push(ENV_VARS.email);
  }
  if (!password) {
    missing.push(ENV_VARS.password);
  }
  if (!email || !password) {
    throw new MailMcpError(
      'CONFIG',
      `Missing required environment variable(s): ${missing.join(', ')}. ` +
        `${ENV_VARS.email} is the full mailbox address (${ENV_VARS.username} is accepted as an alias) and ` +
        `${ENV_VARS.password} is the mailbox password, client authorization code (客户端授权码) or app password, ` +
        'not necessarily the webmail login password. Set them in the MCP connector configuration. ' +
        `The deprecated ${DEPRECATED_ENV_VARS.email} / ${DEPRECATED_ENV_VARS.password} names are still accepted as a fallback.`,
    );
  }

  const isAddress = email.includes('@');
  if (isAddress) {
    if (!EMAIL_PATTERN.test(email)) {
      throw new MailMcpError('CONFIG', `${emailVar} must be a full email address such as name@example.com, or a plain login username.`);
    }
  } else if (USERNAME_FORBIDDEN.test(email)) {
    throw new MailMcpError('CONFIG', `${emailVar} must be a full email address such as name@example.com, or a plain login username.`);
  }

  if (/\s/.test(password)) {
    throw new MailMcpError(
      'CONFIG',
      `${passwordVar} must not contain whitespace. Copy the password or authorization code exactly as the provider shows it.`,
    );
  }

  const fromName = readEnvValue(env, ENV_VARS.fromName) ?? null;
  if (fromName !== null && /[\r\n]/.test(fromName)) {
    throw new MailMcpError('CONFIG', `${ENV_VARS.fromName} must not contain line breaks.`);
  }

  const legacyHostOrPort =
    readEnvValue(env, DEPRECATED_ENV_VARS.imapHost) !== undefined ||
    readEnvValue(env, DEPRECATED_ENV_VARS.imapPort) !== undefined ||
    readEnvValue(env, DEPRECATED_ENV_VARS.smtpHost) !== undefined ||
    readEnvValue(env, DEPRECATED_ENV_VARS.smtpPort) !== undefined;
  const legacyUsed = legacyEmail !== undefined || legacyPassword !== undefined || legacyHostOrPort;

  let preset: ProviderPreset | undefined;
  let provider: string | null = null;
  if (providerValue !== undefined) {
    preset = resolveProvider(providerValue);
    provider = preset.name;
  } else {
    preset = inferProvider(email);
    if (preset) {
      provider = preset.name;
    } else if (legacyUsed) {
      // The deprecated variables only existed for 163, so keep those setups working.
      preset = NETEASE_163_PRESET;
      provider = preset.name;
    }
  }

  const imapHostValue = readEnvValue(env, ENV_VARS.imapHost) ?? readEnvValue(env, DEPRECATED_ENV_VARS.imapHost);
  const smtpHostValue = readEnvValue(env, ENV_VARS.smtpHost) ?? readEnvValue(env, DEPRECATED_ENV_VARS.smtpHost);
  const imapPortValue = readEnvValue(env, ENV_VARS.imapPort) ?? readEnvValue(env, DEPRECATED_ENV_VARS.imapPort);
  const smtpPortValue = readEnvValue(env, ENV_VARS.smtpPort) ?? readEnvValue(env, DEPRECATED_ENV_VARS.smtpPort);
  const imapTlsValue = readEnvValue(env, ENV_VARS.imapTls);
  const smtpTlsValue = readEnvValue(env, ENV_VARS.smtpTls);

  const missingHosts: string[] = [];
  if (imapHostValue === undefined && !preset) {
    missingHosts.push(ENV_VARS.imapHost);
  }
  if (smtpHostValue === undefined && !preset) {
    missingHosts.push(ENV_VARS.smtpHost);
  }
  if (missingHosts.length > 0) {
    throw new MailMcpError(
      'CONFIG',
      `Cannot determine the mail servers for "${email}": set ${ENV_VARS.provider} (one of: ${PROVIDER_NAMES.join(', ')}) ` +
        `or set ${missingHosts.join(' and ')} explicitly.`,
    );
  }

  const imapHost = resolveHost(imapHostValue, preset?.imap.host, ENV_VARS.imapHost);
  const smtpHost = resolveHost(smtpHostValue, preset?.smtp.host, ENV_VARS.smtpHost);
  const imapPort = resolvePort(imapPortValue, preset?.imap.port, IMAP_IMPLICIT_TLS_PORT, ENV_VARS.imapPort);
  const smtpPort = resolvePort(smtpPortValue, preset?.smtp.port, SMTP_IMPLICIT_TLS_PORT, ENV_VARS.smtpPort);

  // Explicit TLS wins; otherwise the preset decides while its port is used, and any other port
  // falls back to implicit TLS on 993 (IMAP) / 465 (SMTP) and STARTTLS everywhere else.
  const imapSecure =
    imapTlsValue !== undefined
      ? parseTlsValue(imapTlsValue, ENV_VARS.imapTls)
      : imapPortValue === undefined && preset !== undefined
        ? preset.imap.tls === 'implicit'
        : imapPort === IMAP_IMPLICIT_TLS_PORT;
  const smtpSecure =
    smtpTlsValue !== undefined
      ? parseTlsValue(smtpTlsValue, ENV_VARS.smtpTls)
      : smtpPortValue === undefined && preset !== undefined
        ? preset.smtp.tls === 'implicit'
        : smtpPort === SMTP_IMPLICIT_TLS_PORT;

  const attachmentDirValue = readEnvValue(env, ENV_VARS.attachmentDir) ?? readEnvValue(env, DEPRECATED_ENV_VARS.attachmentDir);

  return {
    email,
    fromAddress: isAddress ? email : null,
    fromName,
    password,
    provider,
    imap: { host: imapHost, port: imapPort, secure: imapSecure },
    smtp: { host: smtpHost, port: smtpPort, secure: smtpSecure },
    attachmentDir: attachmentDirValue ? path.resolve(attachmentDirValue) : DEFAULT_ATTACHMENT_DIR,
  };
}
