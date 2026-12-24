import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ATTACHMENT_DIR,
  DEPRECATED_ENV_VARS,
  ENV_VARS,
  IMAP_IMPLICIT_TLS_PORT,
  PACKAGE_ROOT,
  PROVIDER_NAMES,
  PROVIDER_PRESETS,
  SMTP_IMPLICIT_TLS_PORT,
  inferProvider,
  loadConfig,
  parseTlsValue,
  readEnvValue,
  resolveProvider,
  secretValues,
} from '../src/config.js';
import { MailMcpError } from '../src/errors.js';

const base = { [ENV_VARS.email]: 'name@163.com', [ENV_VARS.password]: 'abcd1234abcd1234' };

describe('readEnvValue', () => {
  it('treats empty strings, whitespace and unsubstituted placeholders as unset', () => {
    expect(readEnvValue({ MAIL_PROVIDER: '' }, 'MAIL_PROVIDER')).toBeUndefined();
    expect(readEnvValue({ MAIL_PROVIDER: '   ' }, 'MAIL_PROVIDER')).toBeUndefined();
    expect(readEnvValue({ MAIL_PROVIDER: '${MAIL_PROVIDER}' }, 'MAIL_PROVIDER')).toBeUndefined();
    expect(readEnvValue({ MAIL_IMAP_HOST: '  ${MAIL_IMAP_HOST}  ' }, 'MAIL_IMAP_HOST')).toBeUndefined();
    expect(readEnvValue({}, 'MAIL_PROVIDER')).toBeUndefined();
  });

  it('returns trimmed values and keeps values that merely contain a dollar sign', () => {
    expect(readEnvValue({ MAIL_PROVIDER: ' 163 ' }, 'MAIL_PROVIDER')).toBe('163');
    expect(readEnvValue({ MAIL_PASSWORD: 'a$b${c' }, 'MAIL_PASSWORD')).toBe('a$b${c');
  });
});

describe('provider presets', () => {
  it('ships the documented presets with the documented endpoints', () => {
    expect(PROVIDER_NAMES).toEqual(expect.arrayContaining(['163', '126', 'yeah', 'qq', 'gmail', 'outlook', 'icloud', 'yahoo']));

    expect(PROVIDER_PRESETS['163']).toMatchObject({
      imap: { host: 'imap.163.com', port: 993, tls: 'implicit' },
      smtp: { host: 'smtp.163.com', port: 465, tls: 'implicit' },
    });
    expect(PROVIDER_PRESETS['126']).toMatchObject({
      imap: { host: 'imap.126.com', port: 993, tls: 'implicit' },
      smtp: { host: 'smtp.126.com', port: 465, tls: 'implicit' },
    });
    expect(PROVIDER_PRESETS.yeah).toMatchObject({
      imap: { host: 'imap.yeah.net', port: 993, tls: 'implicit' },
      smtp: { host: 'smtp.yeah.net', port: 465, tls: 'implicit' },
    });
    expect(PROVIDER_PRESETS.qq).toMatchObject({
      imap: { host: 'imap.qq.com', port: 993, tls: 'implicit' },
      smtp: { host: 'smtp.qq.com', port: 465, tls: 'implicit' },
    });
    expect(PROVIDER_PRESETS.gmail).toMatchObject({
      imap: { host: 'imap.gmail.com', port: 993, tls: 'implicit' },
      smtp: { host: 'smtp.gmail.com', port: 465, tls: 'implicit' },
    });
    expect(PROVIDER_PRESETS.outlook).toMatchObject({
      imap: { host: 'outlook.office365.com', port: 993, tls: 'implicit' },
      smtp: { host: 'smtp.office365.com', port: 587, tls: 'starttls' },
    });
    expect(PROVIDER_PRESETS.icloud).toMatchObject({
      imap: { host: 'imap.mail.me.com', port: 993, tls: 'implicit' },
      smtp: { host: 'smtp.mail.me.com', port: 587, tls: 'starttls' },
    });
    expect(PROVIDER_PRESETS.yahoo).toMatchObject({
      imap: { host: 'imap.mail.yahoo.com', port: 993, tls: 'implicit' },
      smtp: { host: 'smtp.mail.yahoo.com', port: 465, tls: 'implicit' },
    });
  });

  it('resolves preset names case-insensitively and accepts aliases', () => {
    expect(resolveProvider('163').name).toBe('163');
    expect(resolveProvider(' GMAIL ').name).toBe('gmail');
    expect(resolveProvider('office365').name).toBe('outlook');
    expect(resolveProvider('yeah.net').name).toBe('yeah');
  });

  it('rejects an unknown preset and names MAIL_PROVIDER', () => {
    expect(() => resolveProvider('example')).toThrow(MailMcpError);
    expect(() => resolveProvider('example')).toThrow(/MAIL_PROVIDER/);
  });

  it('infers the provider from the email domain', () => {
    expect(inferProvider('name@163.com')?.name).toBe('163');
    expect(inferProvider('name@126.com')?.name).toBe('126');
    expect(inferProvider('name@yeah.net')?.name).toBe('yeah');
    expect(inferProvider('name@qq.com')?.name).toBe('qq');
    expect(inferProvider('name@foxmail.com')?.name).toBe('qq');
    expect(inferProvider('name@gmail.com')?.name).toBe('gmail');
    expect(inferProvider('name@outlook.com')?.name).toBe('outlook');
    expect(inferProvider('name@icloud.com')?.name).toBe('icloud');
    expect(inferProvider('name@yahoo.com')?.name).toBe('yahoo');
    expect(inferProvider('name@example.com')).toBeUndefined();
    expect(inferProvider('plainuser')).toBeUndefined();
  });
});

describe('parseTlsValue', () => {
  it('accepts the documented boolean spellings', () => {
    for (const value of ['true', 'TRUE', '1', 'yes', 'on']) {
      expect(parseTlsValue(value, ENV_VARS.imapTls)).toBe(true);
    }
    for (const value of ['false', 'False', '0', 'no', 'off']) {
      expect(parseTlsValue(value, ENV_VARS.imapTls)).toBe(false);
    }
  });

  it('rejects anything else and names the variable', () => {
    expect(() => parseTlsValue('maybe', ENV_VARS.smtpTls)).toThrow(/MAIL_SMTP_TLS/);
    expect(() => parseTlsValue('2', ENV_VARS.smtpTls)).toThrow(MailMcpError);
  });
});

describe('loadConfig', () => {
  it('infers the 163 preset from a @163.com address', () => {
    const config = loadConfig({ ...base });
    expect(config.email).toBe('name@163.com');
    expect(config.fromAddress).toBe('name@163.com');
    expect(config.fromName).toBeNull();
    expect(config.password).toBe('abcd1234abcd1234');
    expect(config.provider).toBe('163');
    expect(config.imap).toEqual({ host: 'imap.163.com', port: IMAP_IMPLICIT_TLS_PORT, secure: true });
    expect(config.smtp).toEqual({ host: 'smtp.163.com', port: SMTP_IMPLICIT_TLS_PORT, secure: true });
    expect(config.attachmentDir).toBe(DEFAULT_ATTACHMENT_DIR);
    expect(config.attachmentDir).toBe(`${PACKAGE_ROOT}/downloads`);
  });

  it('infers other providers from the email domain', () => {
    const qq = loadConfig({ [ENV_VARS.email]: 'name@qq.com', [ENV_VARS.password]: 'code1234' });
    expect(qq).toMatchObject({
      provider: 'qq',
      imap: { host: 'imap.qq.com', port: 993, secure: true },
      smtp: { host: 'smtp.qq.com', port: 465, secure: true },
    });

    const outlook = loadConfig({ [ENV_VARS.email]: 'name@outlook.com', [ENV_VARS.password]: 'code1234' });
    expect(outlook).toMatchObject({
      provider: 'outlook',
      imap: { host: 'outlook.office365.com', port: 993, secure: true },
      smtp: { host: 'smtp.office365.com', port: 587, secure: false },
    });
  });

  it('uses MAIL_PROVIDER for addresses whose domain is unknown', () => {
    const config = loadConfig({ ...base, [ENV_VARS.email]: 'name@example.com', [ENV_VARS.provider]: 'gmail' });
    expect(config).toMatchObject({
      provider: 'gmail',
      imap: { host: 'imap.gmail.com', port: 993, secure: true },
      smtp: { host: 'smtp.gmail.com', port: 465, secure: true },
    });
  });

  it('requires explicit hosts when neither a preset nor a known domain applies', () => {
    expect(() => loadConfig({ [ENV_VARS.email]: 'name@example.com', [ENV_VARS.password]: 'code1234' })).toThrow(MailMcpError);
    try {
      loadConfig({ [ENV_VARS.email]: 'name@example.com', [ENV_VARS.password]: 'code1234' });
      expect.unreachable('expected a configuration error');
    } catch (error) {
      const message = (error as MailMcpError).message;
      expect(message).toContain(ENV_VARS.provider);
      expect(message).toContain(ENV_VARS.imapHost);
      expect(message).toContain(ENV_VARS.smtpHost);
      expect(message).not.toContain('code1234');
    }
  });

  it('lets explicit hosts and ports win over the preset', () => {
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

  it('derives implicit TLS from the port when TLS is not set', () => {
    expect(loadConfig({ ...base, [ENV_VARS.imapPort]: '993' }).imap.secure).toBe(true);
    expect(loadConfig({ ...base, [ENV_VARS.imapPort]: '3993' }).imap.secure).toBe(false);
    expect(loadConfig({ ...base, [ENV_VARS.smtpPort]: '465' }).smtp.secure).toBe(true);
    expect(loadConfig({ ...base, [ENV_VARS.smtpPort]: '25' }).smtp.secure).toBe(false);
  });

  it('lets an explicit TLS value win over the port default', () => {
    expect(loadConfig({ ...base, [ENV_VARS.imapTls]: 'false' }).imap).toEqual({ host: 'imap.163.com', port: 993, secure: false });
    expect(loadConfig({ ...base, [ENV_VARS.smtpTls]: 'true' }).smtp).toEqual({ host: 'smtp.163.com', port: 465, secure: true });
    expect(loadConfig({ ...base, [ENV_VARS.imapPort]: '143', [ENV_VARS.imapTls]: 'yes' }).imap.secure).toBe(true);
    expect(loadConfig({ ...base, [ENV_VARS.smtpPort]: '465', [ENV_VARS.smtpTls]: '0' }).smtp.secure).toBe(false);
  });

  it('rejects an unparsable TLS value and names the variable', () => {
    expect(() => loadConfig({ ...base, [ENV_VARS.imapTls]: 'sometimes' })).toThrow(/MAIL_IMAP_TLS/);
    expect(() => loadConfig({ ...base, [ENV_VARS.smtpTls]: 'sometimes' })).toThrow(/MAIL_SMTP_TLS/);
  });

  it('treats empty values and unsubstituted placeholders as unset', () => {
    const config = loadConfig({
      [ENV_VARS.email]: 'name@163.com',
      [ENV_VARS.password]: 'abcd1234abcd1234',
      [ENV_VARS.provider]: '${MAIL_PROVIDER}',
      [ENV_VARS.fromName]: '',
      [ENV_VARS.imapHost]: '   ',
      [ENV_VARS.imapPort]: '',
      [ENV_VARS.imapTls]: '${MAIL_IMAP_TLS}',
      [ENV_VARS.smtpHost]: '${MAIL_SMTP_HOST}',
      [ENV_VARS.smtpPort]: '${MAIL_SMTP_PORT}',
      [ENV_VARS.smtpTls]: '${MAIL_SMTP_TLS}',
      [ENV_VARS.attachmentDir]: '  ',
    });
    expect(config.provider).toBe('163');
    expect(config.fromName).toBeNull();
    expect(config.imap).toEqual({ host: 'imap.163.com', port: 993, secure: true });
    expect(config.smtp).toEqual({ host: 'smtp.163.com', port: 465, secure: true });
    expect(config.attachmentDir).toBe(DEFAULT_ATTACHMENT_DIR);
  });

  it('accepts MAIL_USERNAME as an alias for MAIL_EMAIL', () => {
    const config = loadConfig({ [ENV_VARS.username]: 'name@qq.com', [ENV_VARS.password]: 'code1234' });
    expect(config.email).toBe('name@qq.com');
    expect(config.provider).toBe('qq');

    const preferred = loadConfig({
      [ENV_VARS.email]: 'name@163.com',
      [ENV_VARS.username]: 'other@qq.com',
      [ENV_VARS.password]: 'code1234',
    });
    expect(preferred.email).toBe('name@163.com');
  });

  it('keeps the deprecated NETEASE_163_* names working as a fallback', () => {
    const legacy = loadConfig({
      [DEPRECATED_ENV_VARS.email]: 'name@163.com',
      [DEPRECATED_ENV_VARS.password]: 'legacycode1234',
    });
    expect(legacy).toMatchObject({
      email: 'name@163.com',
      password: 'legacycode1234',
      provider: '163',
      imap: { host: 'imap.163.com', port: 993, secure: true },
      smtp: { host: 'smtp.163.com', port: 465, secure: true },
    });

    const legacyOverrides = loadConfig({
      [DEPRECATED_ENV_VARS.email]: 'name@example.com',
      [DEPRECATED_ENV_VARS.password]: 'legacycode1234',
      [DEPRECATED_ENV_VARS.imapHost]: 'imap.example.test',
      [DEPRECATED_ENV_VARS.imapPort]: '143',
      [DEPRECATED_ENV_VARS.smtpHost]: 'smtp.example.test',
      [DEPRECATED_ENV_VARS.smtpPort]: '587',
      [DEPRECATED_ENV_VARS.attachmentDir]: '/tmp/legacy-attachments',
    });
    expect(legacyOverrides.imap).toEqual({ host: 'imap.example.test', port: 143, secure: false });
    expect(legacyOverrides.smtp).toEqual({ host: 'smtp.example.test', port: 587, secure: false });
    expect(legacyOverrides.attachmentDir).toBe('/tmp/legacy-attachments');
  });

  it('prefers MAIL_* over the deprecated names', () => {
    const config = loadConfig({
      [ENV_VARS.email]: 'new@163.com',
      [ENV_VARS.password]: 'newcode1234',
      [ENV_VARS.imapHost]: 'imap.new.test',
      [ENV_VARS.imapPort]: '993',
      [DEPRECATED_ENV_VARS.email]: 'old@163.com',
      [DEPRECATED_ENV_VARS.password]: 'oldcode1234',
      [DEPRECATED_ENV_VARS.imapHost]: 'imap.old.test',
      [DEPRECATED_ENV_VARS.imapPort]: '143',
    });
    expect(config.email).toBe('new@163.com');
    expect(config.password).toBe('newcode1234');
    expect(config.imap).toEqual({ host: 'imap.new.test', port: 993, secure: true });
  });

  it('falls back to a deprecated value only for the variable that is unset', () => {
    const config = loadConfig({
      [ENV_VARS.email]: 'new@163.com',
      [ENV_VARS.password]: 'newcode1234',
      [ENV_VARS.imapHost]: 'imap.new.test',
      [DEPRECATED_ENV_VARS.imapPort]: '143',
    });
    expect(config.imap).toEqual({ host: 'imap.new.test', port: 143, secure: false });
  });

  it('keeps a legacy setup on the 163 servers when the address is not a 163 address', () => {
    const config = loadConfig({
      [DEPRECATED_ENV_VARS.email]: 'name@example.com',
      [DEPRECATED_ENV_VARS.password]: 'legacycode1234',
    });
    expect(config).toMatchObject({
      provider: '163',
      imap: { host: 'imap.163.com', port: 993, secure: true },
      smtp: { host: 'smtp.163.com', port: 465, secure: true },
    });
  });

  it('resolves a relative attachment directory to an absolute path', () => {
    const config = loadConfig({ ...base, [ENV_VARS.attachmentDir]: 'relative/attachments' });
    expect(config.attachmentDir.startsWith('/')).toBe(true);
    expect(config.attachmentDir.endsWith('relative/attachments')).toBe(true);
  });

  it('reads process.env by default', () => {
    const previousEmail = process.env[ENV_VARS.email];
    const previousPassword = process.env[ENV_VARS.password];
    process.env[ENV_VARS.email] = 'env@163.com';
    process.env[ENV_VARS.password] = 'envcode1234';
    try {
      const config = loadConfig();
      expect(config.email).toBe('env@163.com');
      expect(config.password).toBe('envcode1234');
    } finally {
      if (previousEmail === undefined) delete process.env[ENV_VARS.email];
      else process.env[ENV_VARS.email] = previousEmail;
      if (previousPassword === undefined) delete process.env[ENV_VARS.password];
      else process.env[ENV_VARS.password] = previousPassword;
    }
  });

  it('names the missing MAIL_* variables without echoing any value', () => {
    expect(() => loadConfig({})).toThrow(MailMcpError);
    try {
      loadConfig({});
      expect.unreachable('expected a configuration error');
    } catch (error) {
      const mailError = error as MailMcpError;
      expect(mailError.code).toBe('CONFIG');
      expect(mailError.message).toContain(ENV_VARS.email);
      expect(mailError.message).toContain(ENV_VARS.password);
      expect(mailError.message).toContain('客户端授权码');
    }

    try {
      loadConfig({ [ENV_VARS.email]: 'name@163.com' });
      expect.unreachable('expected a configuration error');
    } catch (error) {
      const mailError = error as MailMcpError;
      expect(mailError.message).toContain(`Missing required environment variable(s): ${ENV_VARS.password}.`);
      expect(mailError.message).not.toContain(`Missing required environment variable(s): ${ENV_VARS.email}`);
    }

    try {
      loadConfig({ [ENV_VARS.password]: 'abcd1234abcd1234' });
      expect.unreachable('expected a configuration error');
    } catch (error) {
      const mailError = error as MailMcpError;
      expect(mailError.message).toContain(`Missing required environment variable(s): ${ENV_VARS.email}.`);
      expect(mailError.message).not.toContain('abcd1234abcd1234');
    }
  });

  it('accepts a plain login username and then requires explicit hosts', () => {
    const config = loadConfig({
      [ENV_VARS.username]: 'plainuser',
      [ENV_VARS.password]: 'code1234',
      [ENV_VARS.imapHost]: 'imap.example.test',
      [ENV_VARS.smtpHost]: 'smtp.example.test',
    });
    expect(config.email).toBe('plainuser');
    expect(config.fromAddress).toBeNull();
    expect(config.provider).toBeNull();
    expect(config.imap).toEqual({ host: 'imap.example.test', port: 993, secure: true });
    expect(config.smtp).toEqual({ host: 'smtp.example.test', port: 465, secure: true });

    expect(() => loadConfig({ [ENV_VARS.username]: 'plainuser', [ENV_VARS.password]: 'code1234' })).toThrow(/MAIL_IMAP_HOST/);
  });

  it('rejects a malformed email address or username', () => {
    for (const email of ['name', 'name@163', 'name@ 163.com', '<name@163.com>', 'a b@163.com', 'a"b@163.com']) {
      expect(() => loadConfig({ ...base, [ENV_VARS.email]: email })).toThrow(MailMcpError);
    }
  });

  it('rejects invalid ports and hosts and names the MAIL_* variable', () => {
    for (const port of ['0', '65536', 'abc', '993.5', '-1', '99 3']) {
      expect(() => loadConfig({ ...base, [ENV_VARS.imapPort]: port })).toThrow(/MAIL_IMAP_PORT/);
      expect(() => loadConfig({ ...base, [ENV_VARS.smtpPort]: port })).toThrow(/MAIL_SMTP_PORT/);
    }
    expect(() => loadConfig({ ...base, [ENV_VARS.imapHost]: 'imap.163.com/path' })).toThrow(/MAIL_IMAP_HOST/);
    expect(() => loadConfig({ ...base, [ENV_VARS.smtpHost]: 'smtp 163.com' })).toThrow(/MAIL_SMTP_HOST/);
  });

  it('rejects a password that contains whitespace and never echoes it', () => {
    const secret = 'supersecretcode';
    try {
      loadConfig({ ...base, [ENV_VARS.password]: `${secret} with space` });
      expect.unreachable('expected a configuration error');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain(ENV_VARS.password);
      expect(message).not.toContain(secret);
    }
  });

  it('rejects a display name with line breaks', () => {
    expect(() => loadConfig({ ...base, [ENV_VARS.fromName]: 'Me\r\nBcc: evil@example.com' })).toThrow(/MAIL_FROM_NAME/);
  });

  it('keeps the display name when it is set', () => {
    expect(loadConfig({ ...base, [ENV_VARS.fromName]: '  Test User ' }).fromName).toBe('Test User');
  });
});

describe('secretValues', () => {
  it('returns the configured password from either name and never an unset one', () => {
    expect(secretValues({ [ENV_VARS.password]: 'abcd1234' })).toEqual(['abcd1234']);
    expect(secretValues({ [DEPRECATED_ENV_VARS.password]: 'legacy1234' })).toEqual(['legacy1234']);
    expect(secretValues({ [ENV_VARS.password]: '${MAIL_PASSWORD}' })).toEqual([]);
    expect(secretValues({})).toEqual([]);
  });
});
