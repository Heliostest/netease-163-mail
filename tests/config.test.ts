import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ATTACHMENT_DIR,
  DEFAULT_IMAP_HOST,
  DEFAULT_IMAP_PORT,
  DEFAULT_SMTP_HOST,
  DEFAULT_SMTP_PORT,
  ENV_VARS,
  PACKAGE_ROOT,
  loadConfig,
} from '../src/config.js';
import { MailMcpError } from '../src/errors.js';

const base = { [ENV_VARS.email]: 'name@163.com', [ENV_VARS.authCode]: 'abcd1234abcd1234' };

describe('loadConfig', () => {
  it('uses the documented 163 defaults', () => {
    const config = loadConfig({ ...base });
    expect(config.email).toBe('name@163.com');
    expect(config.authCode).toBe('abcd1234abcd1234');
    expect(config.imap).toEqual({ host: DEFAULT_IMAP_HOST, port: DEFAULT_IMAP_PORT, secure: true });
    expect(config.smtp).toEqual({ host: DEFAULT_SMTP_HOST, port: DEFAULT_SMTP_PORT, secure: true });
    expect(config.imap.host).toBe('imap.163.com');
    expect(config.imap.port).toBe(993);
    expect(config.smtp.host).toBe('smtp.163.com');
    expect(config.smtp.port).toBe(465);
    expect(config.attachmentDir).toBe(DEFAULT_ATTACHMENT_DIR);
    expect(config.attachmentDir).toBe(`${PACKAGE_ROOT}/downloads`);
  });

  it('applies host, port and directory overrides', () => {
    const config = loadConfig({
      ...base,
      [ENV_VARS.imapHost]: 'imap.example.test',
      [ENV_VARS.imapPort]: '143',
      [ENV_VARS.smtpHost]: 'smtp.example.test',
      [ENV_VARS.smtpPort]: '587',
      [ENV_VARS.attachmentDir]: '/tmp/mail-attachments',
    });
    expect(config.imap).toEqual({ host: 'imap.example.test', port: 143, secure: false });
    expect(config.smtp).toEqual({ host: 'smtp.example.test', port: 587, secure: false });
    expect(config.attachmentDir).toBe('/tmp/mail-attachments');
  });

  it('keeps implicit TLS on the default ports only', () => {
    expect(loadConfig({ ...base, [ENV_VARS.imapPort]: '993' }).imap.secure).toBe(true);
    expect(loadConfig({ ...base, [ENV_VARS.imapPort]: '3993' }).imap.secure).toBe(false);
    expect(loadConfig({ ...base, [ENV_VARS.smtpPort]: '465' }).smtp.secure).toBe(true);
    expect(loadConfig({ ...base, [ENV_VARS.smtpPort]: '25' }).smtp.secure).toBe(false);
  });

  it('trims whitespace and treats empty overrides as unset', () => {
    const config = loadConfig({
      [ENV_VARS.email]: '  name@163.com\n',
      [ENV_VARS.authCode]: ' abcd1234abcd1234 ',
      [ENV_VARS.imapHost]: '   ',
      [ENV_VARS.imapPort]: '',
      [ENV_VARS.attachmentDir]: '  ',
    });
    expect(config.email).toBe('name@163.com');
    expect(config.authCode).toBe('abcd1234abcd1234');
    expect(config.imap.host).toBe(DEFAULT_IMAP_HOST);
    expect(config.imap.port).toBe(DEFAULT_IMAP_PORT);
    expect(config.attachmentDir).toBe(DEFAULT_ATTACHMENT_DIR);
  });

  it('resolves a relative attachment directory to an absolute path', () => {
    const config = loadConfig({ ...base, [ENV_VARS.attachmentDir]: 'relative/attachments' });
    expect(config.attachmentDir.startsWith('/')).toBe(true);
    expect(config.attachmentDir.endsWith('relative/attachments')).toBe(true);
  });

  it('reads process.env by default', () => {
    const previousEmail = process.env[ENV_VARS.email];
    const previousCode = process.env[ENV_VARS.authCode];
    process.env[ENV_VARS.email] = 'env@163.com';
    process.env[ENV_VARS.authCode] = 'envcode1234';
    try {
      const config = loadConfig();
      expect(config.email).toBe('env@163.com');
      expect(config.authCode).toBe('envcode1234');
    } finally {
      if (previousEmail === undefined) delete process.env[ENV_VARS.email];
      else process.env[ENV_VARS.email] = previousEmail;
      if (previousCode === undefined) delete process.env[ENV_VARS.authCode];
      else process.env[ENV_VARS.authCode] = previousCode;
    }
  });

  it('names the missing variables without echoing any value', () => {
    expect(() => loadConfig({})).toThrow(MailMcpError);
    try {
      loadConfig({});
      expect.unreachable('expected a ConfigError');
    } catch (error) {
      const mailError = error as MailMcpError;
      expect(mailError.code).toBe('CONFIG');
      expect(mailError.message).toContain(ENV_VARS.email);
      expect(mailError.message).toContain(ENV_VARS.authCode);
      expect(mailError.message).toContain('客户端授权码');
    }

    try {
      loadConfig({ [ENV_VARS.email]: 'name@163.com' });
      expect.unreachable('expected a ConfigError');
    } catch (error) {
      const mailError = error as MailMcpError;
      expect(mailError.message).toContain(`Missing required environment variable(s): ${ENV_VARS.authCode}.`);
      expect(mailError.message).not.toContain(`Missing required environment variable(s): ${ENV_VARS.email}`);
    }
  });

  it('rejects a malformed email address', () => {
    for (const email of ['name', 'name@163', 'name@ 163.com', '<name@163.com>', 'a b@163.com']) {
      expect(() => loadConfig({ ...base, [ENV_VARS.email]: email })).toThrow(MailMcpError);
    }
  });

  it('rejects invalid ports', () => {
    for (const port of ['0', '65536', 'abc', '993.5', '-1', '99 3']) {
      expect(() => loadConfig({ ...base, [ENV_VARS.imapPort]: port })).toThrow(/NETEASE_163_IMAP_PORT/);
      expect(() => loadConfig({ ...base, [ENV_VARS.smtpPort]: port })).toThrow(/NETEASE_163_SMTP_PORT/);
    }
  });

  it('rejects a host that is not a plain hostname', () => {
    expect(() => loadConfig({ ...base, [ENV_VARS.imapHost]: 'imap.163.com/path' })).toThrow(/NETEASE_163_IMAP_HOST/);
    expect(() => loadConfig({ ...base, [ENV_VARS.smtpHost]: 'smtp 163.com' })).toThrow(/NETEASE_163_SMTP_HOST/);
  });

  it('rejects an authorization code that contains whitespace', () => {
    expect(() => loadConfig({ ...base, [ENV_VARS.authCode]: 'abcd 1234' })).toThrow(/NETEASE_163_AUTH_CODE/);
  });

  it('never includes the authorization code in an error message', () => {
    const secret = 'supersecretcode';
    try {
      loadConfig({ ...base, [ENV_VARS.authCode]: `${secret} with space` });
      expect.unreachable('expected a ConfigError');
    } catch (error) {
      expect((error as Error).message).not.toContain(secret);
    }
  });
});
