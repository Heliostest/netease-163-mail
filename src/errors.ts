export type MailMcpErrorCode =
  | 'CONFIG'
  | 'VALIDATION'
  | 'UNSAFE_LOGIN'
  | 'IMAP_AUTH'
  | 'IMAP_CONNECTION'
  | 'IMAP_TIMEOUT'
  | 'IMAP_COMMAND'
  | 'MESSAGE_NOT_FOUND'
  | 'MESSAGE_TOO_LARGE'
  | 'ATTACHMENT_NOT_FOUND'
  | 'SMTP_AUTH'
  | 'SMTP_CONNECTION'
  | 'SMTP_SEND'
  | 'CONFIRMATION_REQUIRED'
  | 'FILESYSTEM'
  | 'INTERNAL';

export class MailMcpError extends Error {
  readonly code: MailMcpErrorCode;

  constructor(code: MailMcpErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'MailMcpError';
    this.code = code;
  }
}

export function redactSecrets(text: string, secrets: readonly string[]): string {
  let result = text;
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 4) {
      result = result.split(secret).join('[REDACTED]');
    }
  }
  return result;
}

export function describeError(error: unknown, secrets: readonly string[] = []): string {
  let message: string;
  if (error instanceof MailMcpError) {
    message = error.message;
  } else if (error instanceof Error) {
    message = error.message ? `${error.name}: ${error.message}` : error.name;
  } else {
    message = String(error);
  }
  return redactSecrets(message, secrets);
}
