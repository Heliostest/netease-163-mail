import nodemailer, { type SendMailOptions } from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport';
import { ENV_VARS, type EndpointConfig, type MailConfig } from '../config.js';
import { MailMcpError } from '../errors.js';

export interface SendResult {
  messageId: string;
  accepted: string[];
  rejected: string[];
  response: string;
}

export interface MailSender {
  send(mail: SendMailOptions): Promise<SendResult>;
}

const CONNECTION_CODES = new Set([
  'ECONNECTION',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ECONNRESET',
  'EPIPE',
  'ESOCKET',
  'EDNS',
]);

function toAddressStrings(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map((entry) => {
    if (typeof entry === 'string') {
      return entry;
    }
    if (entry && typeof entry === 'object' && typeof (entry as { address?: unknown }).address === 'string') {
      return (entry as { address: string }).address;
    }
    return String(entry);
  });
}

export function buildSmtpTransportOptions(config: MailConfig): SMTPTransport.Options {
  return {
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.secure,
    auth: { user: config.email, pass: config.password },
    // Without implicit TLS the session must be upgraded with STARTTLS: credentials are never
    // sent over an unencrypted connection.
    requireTLS: !config.smtp.secure,
    connectionTimeout: 20_000,
    greetingTimeout: 20_000,
    socketTimeout: 60_000,
    tls: { minVersion: 'TLSv1.2' },
  };
}

export function mapSmtpError(error: unknown, endpoint: EndpointConfig): MailMcpError {
  if (error instanceof MailMcpError) {
    return error;
  }
  const err = error as { code?: string; message?: string; responseCode?: number; response?: string };
  const text = `${err.message ?? ''} ${err.response ?? ''}`;
  const where = `${endpoint.host}:${endpoint.port}`;

  if (err.code === 'EAUTH' || err.responseCode === 535 || err.responseCode === 534 || /auth\w*\s+(failed|rejected|denied)/i.test(text)) {
    return new MailMcpError(
      'SMTP_AUTH',
      `SMTP login was rejected by ${where}. Check ${ENV_VARS.email} and ${ENV_VARS.password}: use the mailbox password, ` +
        'client authorization code or app password (163: 客户端授权码) instead of the webmail password where the provider ' +
        'requires it, and make sure SMTP is enabled for the account.',
      { cause: error },
    );
  }
  if (err.code && CONNECTION_CODES.has(err.code)) {
    return new MailMcpError(
      'SMTP_CONNECTION',
      `Cannot connect to the SMTP server ${where} (${err.code}). Check ${ENV_VARS.smtpHost} / ${ENV_VARS.smtpPort} and the network.`,
      { cause: error },
    );
  }
  if (/starttls/i.test(text)) {
    return new MailMcpError(
      'SMTP_CONNECTION',
      `The SMTP connection to ${where} could not be protected with TLS (STARTTLS). Credentials are never sent over an ` +
        `unencrypted connection; check ${ENV_VARS.smtpHost} / ${ENV_VARS.smtpPort} / ${ENV_VARS.smtpTls}.`,
      { cause: error },
    );
  }
  if (/certificate|self[- ]signed|unable to verify/i.test(text)) {
    return new MailMcpError('SMTP_CONNECTION', `TLS certificate verification failed for ${where}.`, { cause: error });
  }
  return new MailMcpError('SMTP_SEND', `SMTP send failed on ${where}: ${err.message ?? String(error)}`, { cause: error });
}

export class SmtpMailSender implements MailSender {
  constructor(
    private readonly endpoint: EndpointConfig,
    private readonly options: SMTPTransport.Options,
  ) {}

  static fromConfig(config: MailConfig, overrides: Partial<SMTPTransport.Options> = {}): SmtpMailSender {
    return new SmtpMailSender(config.smtp, { ...buildSmtpTransportOptions(config), ...overrides });
  }

  async send(mail: SendMailOptions): Promise<SendResult> {
    const transporter = nodemailer.createTransport(this.options);
    try {
      const info = await transporter.sendMail(mail);
      return {
        messageId: info.messageId ?? '',
        accepted: toAddressStrings(info.accepted),
        rejected: toAddressStrings(info.rejected),
        response: info.response ?? '',
      };
    } catch (error) {
      throw mapSmtpError(error, this.endpoint);
    } finally {
      transporter.close();
    }
  }
}
